/**
 * Per-branch daily order numbers: short display (#PJ-001) with dated unique DB codes (PJ-20261225-001).
 * Sequence resets each WIB calendar day (Asia/Jakarta, UTC+07:00).
 *
 * Sequence counter lives in localStorage per branch + WIB date. To stay
 * anti-reset after logout / APK update / storage clear / device swap, the POS
 * app syncs the local counter up to the highest sequence stored in Supabase
 * for the same branch & WIB day, and allocates via Math.max(local, server) + 1.
 */

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const STORAGE_PREFIX = "kebabschoicepos_daily_order_seq";

/** Two leading letters from outlet code (PJ01 → PJ) or initials from outlet name. */
export function resolveOrderNumberPrefix(
  outletCode?: string | null,
  outletName?: string | null,
): string {
  const code = String(outletCode || "").trim();
  const lettersOnly = code.replace(/[^A-Za-z]/g, "");
  if (lettersOnly.length >= 2) {
    return lettersOnly.slice(0, 2).toUpperCase();
  }

  const name = String(outletName || "").trim();
  if (!name) return "OR";

  const words = name.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const a = words[0]!.replace(/[^A-Za-z]/g, "").charAt(0);
    const b = words[1]!.replace(/[^A-Za-z]/g, "").charAt(0);
    if (a && b) return `${a}${b}`.toUpperCase();
  }

  const condensed = name.replace(/[^A-Za-z]/g, "");
  if (condensed.length >= 2) return condensed.slice(0, 2).toUpperCase();
  if (condensed.length === 1) return `${condensed}X`.toUpperCase();
  return "OR";
}

/** WIB calendar date key in YYYYMMDD (fixed UTC+7 offset — device timezone independent). */
export function getWibDateKey(now: Date = new Date()): string {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const d = String(wib.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

/** Inclusive WIB day range as ISO instants (00:00:00.000 → 23:59:59.999 WIB). */
export function getWibDayRangeIso(now: Date = new Date()): { startIso: string; endIso: string } {
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const startMs = Date.UTC(y, m, d) - WIB_OFFSET_MS;
  const endMs = startMs + 24 * 60 * 60 * 1000 - 1;
  return { startIso: new Date(startMs).toISOString(), endIso: new Date(endMs).toISOString() };
}

export function sequenceStorageKey(outletId: string, dateKey: string): string {
  return `${STORAGE_PREFIX}:${outletId}:${dateKey}`;
}

/** Current stored counter for outlet/day (0 when missing). */
export function readDailyOrderSequenceCounter(
  outletId: string,
  dateKey: string = getWibDateKey(),
  storage: Pick<Storage, "getItem"> | null = null,
): number {
  if (!outletId) return 0;
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return 0;
  try {
    const current = parseInt(store.getItem(sequenceStorageKey(outletId, dateKey)) || "0", 10);
    return Number.isFinite(current) && current > 0 ? current : 0;
  } catch {
    return 0;
  }
}

/** Persist counter for outlet/day (never lowers an existing higher value). */
export function writeDailyOrderSequenceCounter(
  outletId: string,
  dateKey: string,
  value: number,
  storage: Pick<Storage, "getItem" | "setItem"> | null = null,
): void {
  if (!outletId) return;
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return;
  const next = Math.max(0, Math.floor(Number(value) || 0));
  const existing = readDailyOrderSequenceCounter(outletId, dateKey, store);
  if (next <= existing) return;
  try {
    store.setItem(sequenceStorageKey(outletId, dateKey), String(next));
  } catch {
    // storage penuh / diblokir — alokasi tetap jalan, sync server akan menyusul
  }
}

/** Next sequence number for the outlet/day without incrementing (for tests). */
export function peekDailyOrderSequence(
  outletId: string,
  dateKey: string = getWibDateKey(),
  storage: Pick<Storage, "getItem"> | null = null,
): number {
  if (!outletId) return 1;
  const current = readDailyOrderSequenceCounter(outletId, dateKey, storage);
  return current + 1;
}

/**
 * Allocates and persists the next daily sequence for outlet/day.
 * Optional `serverMaxToday` lifts the counter to the highest sequence already
 * persisted on Supabase so a cleared/shared counter can never repeat #PJ-001.
 */
export function allocateDailyOrderSequence(
  outletId: string,
  dateKey: string = getWibDateKey(),
  storage: Pick<Storage, "getItem" | "setItem"> | null = null,
  serverMaxToday: number = 0,
): number {
  if (!outletId) return 1;
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  const local = readDailyOrderSequenceCounter(outletId, dateKey, store);
  const server = Number.isFinite(Number(serverMaxToday))
    ? Math.max(0, Math.floor(Number(serverMaxToday)))
    : 0;
  const next = Math.max(local, server) + 1;
  if (store) {
    try {
      store.setItem(sequenceStorageKey(outletId, dateKey), String(next));
    } catch {
      // ignore storage quota errors — sequence still returned for this order
    }
  }
  return next;
}

export function formatDatedOrderNumber(
  prefix: string,
  dateKey: string,
  sequence: number,
  offlineSuffix?: string | null,
): string {
  const seq = String(Math.max(1, Math.floor(sequence))).padStart(3, "0");
  const base = `${prefix.toUpperCase()}-${dateKey}-${seq}`;
  const suffix = String(offlineSuffix || "").trim();
  return suffix ? `${base}-${suffix}` : base;
}

// Dated DB code: PJ-20261225-001, with optional -AB12 offline suffix, optional Split 1/2, and legacy display form #PJ-001 / PJ-001.
const DATED_ORDER_RE = /^#?([A-Z]{2})-(\d{8})-(\d{3,})(?:-([A-Z0-9]{2,8}))?(.*)$/i;
const SHORT_NUMBER_RE = /^#?([A-Z]{2})-(\d{3,})$/i;
const SPLIT_SUFFIX_RE = /(\s+Split\s+\d+\/\d+)$/i;

export interface ParsedOrderNumber {
  prefix: string;
  dateKey: string | null;
  sequence: number;
  offlineSuffix: string | null;
  splitSuffix: string;
}

/**
 * Parses a stored or display order number into its sequence parts.
 * Accepts dated codes (`PJ-20261225-017`), optional offline suffix, split suffix,
 * and short display codes (`#PJ-017`, `PJ-017`) for legacy rows.
 */
export function parseOrderNumber(raw: unknown): ParsedOrderNumber | null {
  const text = String(raw || "").trim();
  if (!text) return null;

  const splitMatch = SPLIT_SUFFIX_RE.exec(text);
  const splitSuffix = splitMatch ? splitMatch[0] : "";
  const core = splitMatch ? text.slice(0, -splitMatch[0].length) : text;

  const dated = DATED_ORDER_RE.exec(core);
  if (dated) {
    const seq = parseInt(dated[3]!, 10);
    if (Number.isFinite(seq) && seq > 0) {
      return {
        prefix: dated[1]!.toUpperCase(),
        dateKey: dated[2]!,
        sequence: seq,
        offlineSuffix: dated[4] ? dated[4].toUpperCase() : null,
        splitSuffix,
      };
    }
  }

  const shortMatch = SHORT_NUMBER_RE.exec(core);
  if (shortMatch) {
    const seq = parseInt(shortMatch[2]!, 10);
    if (Number.isFinite(seq) && seq > 0) {
      return {
        prefix: shortMatch[1]!.toUpperCase(),
        dateKey: null,
        sequence: seq,
        offlineSuffix: null,
        splitSuffix,
      };
    }
  }

  return null;
}

/** Sequence number after the branch prefix — accepts codes with or without `#`. */
export function extractOrderSequence(raw: unknown): number {
  const parsed = parseOrderNumber(raw);
  return parsed ? parsed.sequence : 0;
}

/**
 * Highest sequence among Supabase rows for the branch & WIB day.
 * Rows from another date (when the code carries its own YYYYMMDD) or a
 * different prefix are ignored; legacy short codes only count when the row's
 * created_at falls inside the WIB day range supplied by the caller.
 */
export function maxDailyOrderSequenceFromRows(
  rows: Array<{ order_number?: string | null; created_at?: string | null }> | null | undefined,
  options: { dateKey?: string; prefix?: string | null; startIso?: string | null; endIso?: string | null } = {},
): number {
  const dateKey = String(options.dateKey || "").trim();
  const prefix = String(options.prefix || "").trim().toUpperCase();
  const startMs = options.startIso ? Date.parse(options.startIso) : NaN;
  const endMs = options.endIso ? Date.parse(options.endIso) : NaN;
  let max = 0;
  for (const row of rows || []) {
    const parsed = parseOrderNumber(row?.order_number);
    if (!parsed) continue;
    if (prefix && parsed.prefix !== prefix) continue;
    if (parsed.dateKey) {
      if (dateKey && parsed.dateKey !== dateKey) continue;
    } else if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      const createdMs = row?.created_at ? Date.parse(String(row.created_at)) : NaN;
      if (!Number.isFinite(createdMs) || createdMs < startMs || createdMs > endMs) continue;
    }
    if (parsed.sequence > max) max = parsed.sequence;
  }
  return max;
}

/**
 * Pure allocation decision: nextNumber = Math.max(localCounterToday, serverMaxToday) + 1.
 * `localCounterToday` is the last-used counter (not the next number).
 */
export function resolveNextDailyOrderSequence(input: {
  localCounterToday: number;
  serverMaxToday: number;
}): number {
  const local = Math.max(0, Math.floor(Number(input.localCounterToday) || 0));
  const server = Math.max(0, Math.floor(Number(input.serverMaxToday) || 0));
  return Math.max(local, server) + 1;
}

/**
 * Syncs the local counter for branch + WIB day with the server max
 * (raises local counter to server max; never lowers it).
 */
export function syncDailyOrderSequenceCounter(input: {
  outletId: string;
  dateKey?: string;
  serverMaxToday: number;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
}): number {
  const dateKey = input.dateKey || getWibDateKey();
  if (!input.outletId) return 0;
  const merged = Math.max(
    readDailyOrderSequenceCounter(input.outletId, dateKey, input.storage ?? null),
    Math.max(0, Math.floor(Number(input.serverMaxToday) || 0)),
  );
  writeDailyOrderSequenceCounter(input.outletId, dateKey, merged, input.storage ?? null);
  return merged;
}

/**
 * Short display number for receipts/UI. Falls back to legacy codes (KP-…) unchanged.
 */
export function formatDisplayOrderNumber(orderNumber: string): string {
  const raw = String(orderNumber || "").trim();
  if (!raw) return "#";

  const parsed = parseOrderNumber(raw);
  if (parsed) {
    const seq = String(parsed.sequence).padStart(3, "0");
    const offline = parsed.offlineSuffix ? `-${parsed.offlineSuffix}` : "";
    return `#${parsed.prefix}-${seq}${offline}${parsed.splitSuffix}`;
  }

  const body = raw.replace(/^#+/, "");
  return `#${body}`;
}

export interface CreateBranchOrderNumberInput {
  outletId: string;
  outletCode?: string | null;
  outletName?: string | null;
  now?: Date;
  offline?: boolean;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** Highest sequence already persisted in Supabase for this branch & WIB day. */
  serverMaxToday?: number;
  /** Optional custom WIB date key (YYYYMMDD) — defaults to today in WIB. */
  dateKey?: string;
}

/** Generates a new unique order_number for persistence (dated format). */
export function createBranchOrderNumber(input: CreateBranchOrderNumberInput): string {
  const prefix = resolveOrderNumberPrefix(input.outletCode, input.outletName);
  const dateKey = input.dateKey || getWibDateKey(input.now ?? new Date());
  const localCounter = readDailyOrderSequenceCounter(input.outletId, dateKey, input.storage ?? null);
  const sequence = resolveNextDailyOrderSequence({
    localCounterToday: localCounter,
    serverMaxToday: Number(input.serverMaxToday) || 0,
  });
  const store = input.storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (input.outletId && store) {
    try {
      store.setItem(sequenceStorageKey(input.outletId, dateKey), String(sequence));
    } catch {
      // ignore quota errors
    }
  }
  const offlineSuffix =
    input.offline === true
      ? Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "0").slice(0, 4)
      : null;
  return formatDatedOrderNumber(prefix, dateKey, sequence, offlineSuffix);
}
