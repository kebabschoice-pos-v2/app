/**
 * Supabase anti-truncation utilities.
 *
 * PostgREST silently caps every response (Supabase's default `max rows` is
 * 1000). Any query without an explicit `.range()` therefore loses rows as soon
 * as the result set grows past that cap — which is exactly what happens to a
 * 7-day (≈2.100 orders) or 30-day (≈9.000 orders) reporting window.
 *
 * Two helpers fix that:
 *  - `supabaseFetchAll` walks the result set page by page with `.range()`.
 *  - `fetchInChunks` splits `.in("order_id", ids)` lookups into small batches so
 *    a multi-thousand-UUID filter never trips HTTP 414 (URI Too Long).
 *
 * Both are dependency-free: any object exposing `.range(from, to)` and being
 * awaitable (i.e. a PostgREST builder) works, which also makes them trivially
 * testable with a fake query builder.
 */

/** Default page size — matches Supabase's per-response row cap. */
export const DEFAULT_PAGE_SIZE = 1000;

/**
 * Hard stop for runaway pagination (default 200 pages = 200.000 rows).
 * Prevents an infinite loop if a server ignores `.range()` and always returns a
 * full page of the same rows.
 */
export const MAX_PAGES = 200;

/** Default `.in(...)` batch size — keeps the encoded URL far below 8 KB. */
export const DEFAULT_CHUNK_SIZE = 150;

export interface SupabasePageResult<T> {
  data: T[] | null;
  error: unknown;
  count?: number | null;
}

/** Awaitable PostgREST builder (`.range()` chain). Typed loosely so Supabase client builders assign cleanly. */
export type PageQueryBuilder<T> = (from: number, to: number) => any;

export interface SupabaseFetchAllOptions<T> {
  /** Rows requested per round trip (default 1000). */
  pageSize?: number;
  /** Safety cap on the number of pages (default {@link MAX_PAGES}). */
  maxPages?: number;
  /** Optional row identity extractor used to drop duplicated rows across pages. */
  dedupeKey?: (row: T) => string | null | undefined;
  /** Called after each page (progress hooks / tests). */
  onPage?: (page: T[], pageIndex: number, totalSoFar: number) => void;
}

export interface SupabaseFetchAllResult<T> {
  data: T[];
  error: { message?: string } | null;
  /** Number of `.range()` round trips performed. */
  pages: number;
  /** True when the safety cap was hit before the data was exhausted. */
  truncated: boolean;
}

export interface FetchInChunksOptions {
  /** IDs per `.in(...)` batch (default 150). */
  chunkSize?: number;
  /** Optional label used in warning messages. */
  label?: string;
}

export interface FetchInChunksResult<T> {
  data: T[];
  error: { message?: string } | null;
  chunks: number;
  /** Chunks that failed but were skipped (partial data is returned). */
  failedChunks: number;
}

function toErrorMessage(error: unknown): { message?: string } | null {
  if (!error) return null;
  if (typeof error === "string") return { message: error };
  if (typeof error === "object") return error as { message?: string };
  return { message: String(error) };
}

/**
 * Fetches ALL rows matching a query by paging with `.range(from, to)` until a
 * short page arrives (or the safety cap is reached).
 *
 * The builder is re-invoked for every page on purpose: PostgREST builders are
 * single-use thenables and must not be re-awaited after `.range()` was applied.
 *
 * ```ts
 * const { data } = await supabaseFetchAll((from, to) =>
 *   supabase.from("sales_orders").select("*").in("business_id", ids)
 *     .gte("created_at", startIso).lte("created_at", endIso)
 *     .order("created_at", { ascending: false })
 *     .order("id", { ascending: true })   // stable tiebreaker → no skipped rows
 *     .range(from, to),
 * );
 * ```
 *
 * Always add a deterministic tiebreaker (`id`) to the `order(...)` chain when
 * paging: with a non-unique sort key, rows can shift between pages.
 */
export async function supabaseFetchAll<T>(
  buildPageQuery: PageQueryBuilder<T>,
  pageSizeOrOptions: number | SupabaseFetchAllOptions<T> = DEFAULT_PAGE_SIZE,
): Promise<SupabaseFetchAllResult<T>> {
  const options =
    typeof pageSizeOrOptions === "number"
      ? { pageSize: pageSizeOrOptions }
      : pageSizeOrOptions;
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? DEFAULT_PAGE_SIZE));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? MAX_PAGES));
  const dedupeKey = options.dedupeKey;

  const rows: T[] = [];
  const seen = dedupeKey ? new Set<string>() : null;
  let pages = 0;
  let truncated = false;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const from = pageIndex * pageSize;
    const to = from + pageSize - 1;

    let result: SupabasePageResult<T>;
    try {
      result = await buildPageQuery(from, to);
    } catch (err) {
      return {
        data: rows,
        error: toErrorMessage(err),
        pages,
        truncated: false,
      };
    }

    pages += 1;

    if (result?.error) {
      return {
        data: rows,
        error: toErrorMessage(result.error),
        pages,
        truncated: false,
      };
    }

    const page = (result?.data ?? []) as T[];
    if (page.length === 0) break;

    for (const row of page) {
      if (seen && dedupeKey) {
        const key = dedupeKey(row);
        if (key) {
          if (seen.has(key)) continue;
          seen.add(key);
        }
      }
      rows.push(row);
    }

    options.onPage?.(page, pageIndex, rows.length);

    // A short page means the table is exhausted.
    if (page.length < pageSize) break;

    if (pageIndex === maxPages - 1) {
      truncated = true;
    }
  }

  return { data: rows, error: null, pages, truncated };
}

/** Splits an array into fixed-size batches. */
export function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  const size = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Runs `fetchChunk` once per batch of `chunkSize` ids and concatenates the
 * results, so `.in("order_id", [...thousands])` never produces HTTP 414.
 *
 * A failing batch is skipped (with a console warning) instead of aborting the
 * whole report — partial data beats no report. Pass `throwOnError: true` via a
 * wrapper if a caller needs strict behaviour.
 */
type FetchChunk<T> = (chunk: string[]) => any;

export function fetchInChunks<T>(
  ids: readonly string[] | null | undefined,
  chunkSize: number,
  fetchChunk: FetchChunk<T>,
  options?: Omit<FetchInChunksOptions, "chunkSize">,
): Promise<FetchInChunksResult<T>>;
export function fetchInChunks<T>(
  ids: readonly string[] | null | undefined,
  fetchChunk: FetchChunk<T>,
  chunkSizeOrOptions?: number | FetchInChunksOptions,
): Promise<FetchInChunksResult<T>>;
export async function fetchInChunks<T>(
  ids: readonly string[] | null | undefined,
  chunkSizeOrFetchChunk: number | FetchChunk<T>,
  fetchChunkOrOptions?: FetchChunk<T> | number | FetchInChunksOptions,
  extraOptions: Omit<FetchInChunksOptions, "chunkSize"> = {},
): Promise<FetchInChunksResult<T>> {
  let fetchChunk: FetchChunk<T>;
  let options: FetchInChunksOptions;
  if (typeof chunkSizeOrFetchChunk === "number") {
    if (typeof fetchChunkOrOptions !== "function") {
      throw new TypeError("fetchInChunks requires a fetchChunk callback");
    }
    fetchChunk = fetchChunkOrOptions;
    options = { ...extraOptions, chunkSize: chunkSizeOrFetchChunk };
  } else {
    fetchChunk = chunkSizeOrFetchChunk;
    if (typeof fetchChunkOrOptions === "number") {
      options = { chunkSize: fetchChunkOrOptions };
    } else if (typeof fetchChunkOrOptions === "function") {
      options = {};
    } else {
      options = fetchChunkOrOptions || {};
    }
  }
  const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? DEFAULT_CHUNK_SIZE));
  const label = options.label || "fetchInChunks";

  const uniqueIds = Array.from(
    new Set((ids ?? []).filter((id): id is string => typeof id === "string" && id.length > 0)),
  );

  if (uniqueIds.length === 0) {
    return { data: [], error: null, chunks: 0, failedChunks: 0 };
  }

  const batches = chunkArray(uniqueIds, chunkSize);
  const rows: T[] = [];
  let failedChunks = 0;
  let lastError: { message?: string } | null = null;

  for (const batch of batches) {
    try {
      const result = await fetchChunk(batch);
      if (result?.error) {
        failedChunks += 1;
        lastError = toErrorMessage(result.error);
        continue;
      }
      if (Array.isArray(result?.data)) {
        rows.push(...(result.data as T[]));
      }
    } catch (err) {
      failedChunks += 1;
      lastError = toErrorMessage(err);
      if (typeof console !== "undefined") {
        console.warn(`[${label}] chunk failed (${batch.length} ids):`, lastError);
      }
    }
  }

  return {
    data: rows,
    error: failedChunks > 0 ? lastError : null,
    chunks: batches.length,
    failedChunks,
  };
}
