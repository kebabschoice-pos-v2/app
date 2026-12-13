/**
 * WIB (Asia/Jakarta, UTC+07:00) date helpers — SINGLE SOURCE OF TRUTH.
 *
 * Every date window in the app MUST be resolved through this module so that
 * transactions paid between 00:00 and 06:59 WIB are never attributed to the
 * previous day (the classic `date.toISOString().split("T")[0]` bug, which uses
 * UTC and shifts the local calendar day back by 7 hours).
 *
 * The implementation deliberately uses fixed millisecond offset arithmetic
 * instead of `Intl`, so the result is identical on every device timezone
 * (a Windows box in UTC+7, a CI runner in UTC, a phone in UTC+8).
 */

/** Offset of WIB from UTC in minutes (UTC+07:00). */
export const WIB_OFFSET_MINUTES = 7 * 60;

/** Offset of WIB from UTC in milliseconds. */
export const WIB_OFFSET_MS = WIB_OFFSET_MINUTES * 60 * 1000;

/** ISO 8601 suffix for WIB timestamps. */
export const WIB_OFFSET_SUFFIX = "+07:00";

/** IANA zone used for any Intl-based formatting of WIB dates. */
export const WIB_TIME_ZONE = "Asia/Jakarta";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function coerceDate(input?: Date | string | number | null): Date | null {
  if (input === null || input === undefined) return new Date();
  const date = input instanceof Date ? input : new Date(input);
  return isNaN(date.getTime()) ? null : date;
}

export interface WibDateParts {
  /** Full year, e.g. 2026 */
  year: number;
  /** Month 1-12 */
  month: number;
  /** Day of month 1-31 */
  day: number;
  /** Hour 0-23 (WIB wall clock) */
  hour: number;
  /** Minute 0-59 */
  minute: number;
  /** Second 0-59 */
  second: number;
  /** Weekday, 0 = Sunday … 6 = Saturday (WIB wall clock) */
  weekday: number;
}

/** Wall-clock components of an instant as seen in WIB. */
export function getWibParts(input?: Date | string | number | null): WibDateParts {
  const date = coerceDate(input) ?? new Date();
  const shifted = new Date(date.getTime() + WIB_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    weekday: shifted.getUTCDay(),
  };
}

/**
 * Formats an instant as the WIB calendar date "YYYY-MM-DD".
 * Example: 2026-12-05T16:30:00Z → "2026-12-05" (23:30 WIB, same day)
 *          2026-12-04T17:30:00Z → "2026-12-05" (00:30 WIB, next day!)
 */
export function toWibDateString(input?: Date | string | number | null): string {
  const { year, month, day } = getWibParts(input);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Alias kept for symmetry with the attendance module (`formatLocalDateWIB`). */
export function formatWibDate(input?: Date | string | number | null): string {
  return toWibDateString(input);
}

/** WIB wall-clock time "HH:mm" of an instant (useful for daily chart slots). */
export function toWibTimeString(input?: Date | string | number | null): string {
  const { hour, minute } = getWibParts(input);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Parses "YYYY-MM-DD" into its numeric parts, or null when malformed. */
export function parseWibDateString(
  ymd: string | null | undefined,
): { year: number; month: number; day: number } | null {
  if (!ymd) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const parsedDate = new Date(Date.UTC(year, month - 1, day));
  if (
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() !== month - 1 ||
    parsedDate.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Instant (UTC epoch ms) of 00:00:00.000 WIB on the calendar day that contains
 * `input` (or the given "YYYY-MM-DD" WIB date string).
 */
export function wibDayStart(input?: Date | string | number | null): Date {
  if (typeof input === "string") {
    const parts = parseWibDateString(input);
    if (parts) {
      return new Date(Date.UTC(parts.year, parts.month - 1, parts.day) - WIB_OFFSET_MS);
    }
  }
  const date = coerceDate(input) ?? new Date();
  const dayIndex = Math.floor((date.getTime() + WIB_OFFSET_MS) / MS_PER_DAY);
  return new Date(dayIndex * MS_PER_DAY - WIB_OFFSET_MS);
}

/**
 * Instant of 23:59:59.999 WIB on the calendar day that contains `input`
 * (or the given "YYYY-MM-DD" WIB date string).
 */
export function wibDayEnd(input?: Date | string | number | null): Date {
  const start = wibDayStart(input);
  return new Date(start.getTime() + MS_PER_DAY - 1);
}

/** Adds (or subtracts) whole WIB calendar days to an instant, keeping the wall clock. */
export function addWibDays(input: Date | string | number, days: number): Date {
  const date = coerceDate(input) ?? new Date();
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/** Start of the WIB calendar month that contains `input`. */
export function wibMonthStart(input?: Date | string | number | null): Date {
  const { year, month } = getWibParts(input);
  return wibDayStart(`${year}-${String(month).padStart(2, "0")}-01`);
}

export type WibRangePreset =
  | "today"
  | "yesterday"
  | "last_7_days"
  | "last_30_days"
  | "this_month"
  | "all"
  | "custom";

export interface WibRangeBounds {
  /** ISO timestamp of the inclusive lower bound, or null for "all". */
  startIso: string | null;
  /** ISO timestamp of the inclusive upper bound, or null for "all". */
  endIso: string | null;
}

export interface ResolveWibRangeOptions {
  /** "YYYY-MM-DD" WIB start for `custom` presets. */
  startDate?: string | null;
  /** "YYYY-MM-DD" WIB end for `custom` presets. */
  endDate?: string | null;
  /** Reference "now" — injectable for deterministic tests. */
  now?: Date | string | number;
  /**
   * Extra days subtracted from the server-side lower bound so rows created just
   * before the window but settled (paid_at) inside it are not missed by the
   * coarse `.gte("created_at", ...)` prefetch. Callers must still refine with
   * `isInstantWithinWibRange`.
   */
  serverLookbackDays?: number;
}

/**
 * Resolves preset / custom date filters into inclusive WIB bounds.
 * Mirrors the shape previously returned by `resolveFilterDateBounds` so existing
 * callers keep working, but every boundary is now anchored to Asia/Jakarta.
 */
export function resolveWibRangeBounds(
  preset?: WibRangePreset | null,
  options: ResolveWibRangeOptions = {},
): WibRangeBounds {
  const { startDate, endDate, now, serverLookbackDays = 0 } = options;
  const range = preset || (startDate || endDate ? "custom" : undefined);

  if (!range || range === "all") {
    return { startIso: null, endIso: null };
  }

  let start: Date | null = null;
  let end: Date | null = null;

  if (range === "today") {
    start = wibDayStart(now);
    end = wibDayEnd(now);
  } else if (range === "yesterday") {
    start = wibDayStart(addWibDays(wibDayStart(now), -1));
    end = wibDayEnd(start);
  } else if (range === "last_7_days") {
    // Rolling 7 WIB days, today included.
    start = wibDayStart(addWibDays(wibDayStart(now), -6));
    end = wibDayEnd(now);
  } else if (range === "last_30_days") {
    // Rolling 30 WIB days, today included.
    start = wibDayStart(addWibDays(wibDayStart(now), -29));
    end = wibDayEnd(now);
  } else if (range === "this_month") {
    start = wibMonthStart(now);
    end = wibDayEnd(now);
  } else if (range === "custom") {
    const startParts = parseWibDateString(startDate || undefined);
    const endParts = parseWibDateString(endDate || undefined);
    if (startParts) start = wibDayStart(startDate!);
    if (endParts) end = wibDayEnd(endDate!);
  }

  if (start && serverLookbackDays > 0) {
    start = addWibDays(start, -serverLookbackDays);
  }

  return {
    startIso: start ? start.toISOString() : null,
    endIso: end ? end.toISOString() : null,
  };
}

/**
 * Client-side refinement of `resolveWibRangeBounds`. Returns true when the
 * instant falls inside the WIB window described by `preset` / custom dates.
 *
 * A `custom` preset with no dates filled in is unbounded (matches everything), mirroring
 * `resolveWibRangeBounds`, which returns `{startIso: null, endIso: null}` for it.
 */
export function isInstantWithinWibRange(
  input: Date | string | number | null | undefined,
  preset?: WibRangePreset | null,
  options: ResolveWibRangeOptions = {},
): boolean {
  const { startDate, endDate, now } = options;
  const hasFilter = Boolean(preset || startDate || endDate);
  if (!hasFilter) return true;
  if (input === null || input === undefined) return true;

  const date = coerceDate(input);
  if (!date) return true;

  const range = preset || (startDate || endDate ? "custom" : undefined);
  if (!range || range === "all") return true;

  if (range === "custom") {
    // A `custom` preset with neither date filled in has NO bounds — `resolveWibRangeBounds`
    // already returns `{startIso: null, endIso: null}` for it, so the server sends every row.
    // Discarding those rows here would make the same query render revenue on one page and
    // Rp 0 / 0 transaksi on another. Treat it as unbounded so client refinement matches the
    // server-side bounds exactly.
    if (!startDate && !endDate) return true;
    if (startDate) {
      const startParts = parseWibDateString(startDate);
      if (startParts && date < wibDayStart(startDate)) return false;
    }
    if (endDate) {
      const endParts = parseWibDateString(endDate);
      if (endParts && date > wibDayEnd(endDate)) return false;
    }
    return true;
  }

  const { startIso, endIso } = resolveWibRangeBounds(range, { now });
  if (startIso && date < new Date(startIso)) return false;
  if (endIso && date > new Date(endIso)) return false;
  return true;
}

/**
 * Deterministic "YYYY-MM-DD" list of the WIB days covered by a preset, oldest
 * first. Used by trend charts so every bar maps to one WIB calendar day.
 */
export function listWibDays(preset: WibRangePreset, now?: Date | string | number): string[] {
  const dayCount = preset === "last_7_days" ? 7 : preset === "last_30_days" ? 30 : 1;
  const todayStart = wibDayStart(now);
  const lastDay = preset === "yesterday" ? addWibDays(todayStart, -1) : todayStart;
  const days: string[] = [];
  for (let i = dayCount - 1; i >= 0; i--) {
    days.push(toWibDateString(addWibDays(lastDay, -i)));
  }
  return days;
}
