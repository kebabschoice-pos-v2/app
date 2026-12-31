/**
 * Helper autentikasi client untuk endpoint `/api/menu` & `/api/upload-logo`.
 *
 * - Selalu memeriksa sesi Supabase terbaru sebelum request dikirim.
 * - Jika `access_token` kosong, kedaluwarsa, atau hampir kedaluwarsa (<= 60 detik),
 *   otomatis memanggil `supabase.auth.refreshSession()` (di-dedupe per auth client
 *   agar request paralel tidak saling membatalkan refresh token rotasi).
 * - Jika server tetap mengembalikan HTTP 401, otomatis me-refresh sesi lalu me-retry
 *   request tepat 1 kali secara transparan dengan header `Authorization: Bearer <token>`.
 */

export const MENU_AUTH_EXPIRY_BUFFER_SECONDS = 60;
export const MENU_AUTH_DEFAULT_TIMEOUT_MS = 5_000;

export interface MenuAuthSessionLike {
  access_token?: string | null;
  expires_at?: number | null;
}

export interface MenuAuthClientLike {
  auth: {
    getSession: () => Promise<{
      data?: { session?: MenuAuthSessionLike | null } | null;
      error?: unknown;
    }>;
    refreshSession?: () => Promise<{
      data?: { session?: MenuAuthSessionLike | null } | null;
      error?: unknown;
    }>;
  };
}

export interface ResolveFreshAccessTokenOptions {
  forceRefresh?: boolean;
  timeoutMs?: number;
  nowMs?: number;
  bufferSeconds?: number;
}

export interface FetchWithMenuAuthRetryOptions {
  url: string;
  init?: RequestInit;
  authClient: MenuAuthClientLike;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
  bufferSeconds?: number;
}

const inFlightRefreshes = new WeakMap<object, Promise<string | null>>();

function withCleanTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  label: string,
): Promise<T> {
  const timeoutMs = Math.max(1_000, ms);
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`${label} timeout setelah ${Math.round(timeoutMs / 1000)} detik`));
      }, timeoutMs);
    }),
  ]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

function normalizeToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isSessionExpiringSoon(
  session: MenuAuthSessionLike | null | undefined,
  nowMs = Date.now(),
  bufferSeconds = MENU_AUTH_EXPIRY_BUFFER_SECONDS,
): boolean {
  if (!normalizeToken(session?.access_token)) return true;
  if (typeof session?.expires_at === "number" && Number.isFinite(session.expires_at)) {
    return session.expires_at * 1000 <= nowMs + bufferSeconds * 1000;
  }
  return false;
}

async function runDeduplicatedRefresh(
  authClient: MenuAuthClientLike,
  timeoutMs: number,
): Promise<string | null> {
  if (typeof authClient?.auth?.refreshSession !== "function") {
    return null;
  }

  const key = authClient as unknown as object;
  const existing = inFlightRefreshes.get(key);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    try {
      const refreshed = await withCleanTimeout(
        authClient.auth.refreshSession!(),
        timeoutMs,
        "Perbarui sesi login",
      );
      if (refreshed?.error) {
        const msg =
          refreshed.error instanceof Error
            ? refreshed.error.message
            : String((refreshed.error as any)?.message || refreshed.error);
        console.warn("[menu-auth-fetch] refreshSession gagal:", msg);
        return null;
      }
      return normalizeToken(refreshed?.data?.session?.access_token);
    } catch (err) {
      console.warn(
        "[menu-auth-fetch] refreshSession error:",
        err instanceof Error ? err.message : err,
      );
      return null;
    } finally {
      inFlightRefreshes.delete(key);
    }
  })();

  inFlightRefreshes.set(key, task);
  return task;
}

/**
 * Mengambil access token terbaru yang siap dikirim di header `Authorization: Bearer`.
 * Bila token kedaluwarsa / hampir kedaluwarsa (atau `forceRefresh = true`), otomatis
 * memanggil `refreshSession()`.
 */
export async function resolveFreshAccessToken(
  authClient: MenuAuthClientLike,
  options: ResolveFreshAccessTokenOptions = {},
): Promise<string | null> {
  const {
    forceRefresh = false,
    timeoutMs = MENU_AUTH_DEFAULT_TIMEOUT_MS,
    nowMs = Date.now(),
    bufferSeconds = MENU_AUTH_EXPIRY_BUFFER_SECONDS,
  } = options;

  if (forceRefresh) {
    return runDeduplicatedRefresh(authClient, timeoutMs);
  }

  let currentToken: string | null = null;
  let shouldRefresh = false;

  try {
    const sessionRes = await withCleanTimeout(
      authClient.auth.getSession(),
      timeoutMs,
      "Sesi login",
    );
    const session = sessionRes?.data?.session ?? null;
    currentToken = normalizeToken(session?.access_token);
    shouldRefresh = !currentToken || isSessionExpiringSoon(session, nowMs, bufferSeconds);
  } catch (err) {
    console.warn(
      "[menu-auth-fetch] getSession error, mencoba refresh:",
      err instanceof Error ? err.message : err,
    );
    shouldRefresh = true;
  }

  if (!shouldRefresh && currentToken) {
    return currentToken;
  }

  const refreshedToken = await runDeduplicatedRefresh(authClient, timeoutMs);
  return refreshedToken || currentToken;
}

function buildHeadersWithBearerToken(
  inputHeaders: HeadersInit | undefined,
  token: string | null,
): Headers {
  const headers = new Headers(inputHeaders);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  } else {
    headers.delete("Authorization");
  }
  return headers;
}

/**
 * Menjalankan `fetch` dengan token Bearer terbaru.
 * Jika server mengembalikan HTTP 401, otomatis panggil `refreshSession()` dan retry 1 kali.
 */
export async function fetchWithMenuAuthRetry(
  options: FetchWithMenuAuthRetryOptions,
): Promise<Response> {
  const {
    url,
    init = {},
    authClient,
    fetchImpl = fetch,
    timeoutMs = MENU_AUTH_DEFAULT_TIMEOUT_MS,
    nowMs = Date.now(),
    bufferSeconds = MENU_AUTH_EXPIRY_BUFFER_SECONDS,
  } = options;

  const initialToken = await resolveFreshAccessToken(authClient, {
    forceRefresh: false,
    timeoutMs,
    nowMs,
    bufferSeconds,
  });

  const firstHeaders = buildHeadersWithBearerToken(init.headers, initialToken);
  const firstResponse = await fetchImpl(url, {
    ...init,
    headers: firstHeaders,
  });

  if (firstResponse.status !== 401 || init.signal?.aborted) {
    return firstResponse;
  }

  const refreshedToken = await resolveFreshAccessToken(authClient, {
    forceRefresh: true,
    timeoutMs,
    nowMs,
    bufferSeconds,
  });

  if (!refreshedToken || refreshedToken === initialToken || init.signal?.aborted) {
    return firstResponse;
  }

  const retryHeaders = buildHeadersWithBearerToken(init.headers, refreshedToken);
  return fetchImpl(url, {
    ...init,
    headers: retryHeaders,
  });
}
