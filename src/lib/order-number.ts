/**
 * Per-branch daily order numbers: short display (#PJ-001) with dated unique DB codes (PJ-20261225-001).
 * Sequence resets each WIB calendar day; persisted in localStorage per outlet.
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

export function getWibDateKey(now: Date = new Date()): string {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const d = String(wib.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function sequenceStorageKey(outletId: string, dateKey: string): string {
  return `${STORAGE_PREFIX}:${outletId}:${dateKey}`;
}

/** Next sequence number for the outlet/day without incrementing (for tests). */
export function peekDailyOrderSequence(
  outletId: string,
  dateKey: string = getWibDateKey(),
  storage: Pick<Storage, "getItem"> | null = null,
): number {
  if (!outletId) return 1;
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return 1;
  const current = parseInt(store.getItem(sequenceStorageKey(outletId, dateKey)) || "0", 10);
  return Number.isFinite(current) && current > 0 ? current + 1 : 1;
}

/** Allocates and persists the next daily sequence for outlet/day. */
export function allocateDailyOrderSequence(
  outletId: string,
  dateKey: string = getWibDateKey(),
  storage: Pick<Storage, "getItem" | "setItem"> | null = null,
): number {
  if (!outletId) return 1;
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  const key = sequenceStorageKey(outletId, dateKey);
  let current = 0;
  if (store) {
    current = parseInt(store.getItem(key) || "0", 10) || 0;
  }
  const next = current + 1;
  if (store) {
    store.setItem(key, String(next));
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

const DATED_ORDER_RE = /^([A-Z]{2})-(\d{8})-(\d{3})(?:-[A-Z0-9]{2,8})?(.*)$/i;
const SPLIT_SUFFIX_RE = /(\s+Split\s+\d+\/\d+)$/i;

/**
 * Short display number for receipts/UI. Falls back to legacy codes (KP-…) unchanged.
 */
export function formatDisplayOrderNumber(orderNumber: string): string {
  const raw = String(orderNumber || "").trim();
  if (!raw) return "#";

  const body = raw.replace(/^#+/, "");
  const splitMatch = SPLIT_SUFFIX_RE.exec(body);
  const core = splitMatch ? body.slice(0, -splitMatch[0].length) : body;
  const splitSuffix = splitMatch ? splitMatch[0] : "";

  const dated = DATED_ORDER_RE.exec(core);
  if (dated) {
    const prefix = dated[1]!.toUpperCase();
    const seq = dated[3]!;
    const trail = dated[4] || "";
    return `#${prefix}-${seq}${trail}${splitSuffix}`;
  }

  return `#${body}`;
}

export interface CreateBranchOrderNumberInput {
  outletId: string;
  outletCode?: string | null;
  outletName?: string | null;
  now?: Date;
  offline?: boolean;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
}

/** Generates a new unique order_number for persistence (dated format). */
export function createBranchOrderNumber(input: CreateBranchOrderNumberInput): string {
  const prefix = resolveOrderNumberPrefix(input.outletCode, input.outletName);
  const dateKey = getWibDateKey(input.now ?? new Date());
  const sequence = allocateDailyOrderSequence(input.outletId, dateKey, input.storage ?? null);
  const offlineSuffix =
    input.offline === true
      ? Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "0").slice(0, 4)
      : null;
  return formatDatedOrderNumber(prefix, dateKey, sequence, offlineSuffix);
}
