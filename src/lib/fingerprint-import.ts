/**
 * Parser universal log absensi mesin fingerprint USB (ZKTeco / Solution / Fingerspot).
 * Format: .dat / .txt (tab/spasi attlog) dan .csv dengan kolom PIN & timestamp.
 */

export const FINGERPRINT_PIN_MAP_SETTINGS_KEY = "fingerprint_pin_map";
export const FINGERPRINT_PIN_MAP_LS_PREFIX = "kebabschoicepos_fingerprint_pin_map_v1:";
export const FINGERPRINT_CLOCK_OUT_MIN_GAP_MINUTES = 30;
export const DEFAULT_SHIFT_START = "08:00";
export const DEFAULT_GRACE_MINUTES = 15;

export type FingerprintMergeStatus = "new" | "update_clock_out" | "exists";

export interface FingerprintRawScan {
  pin: string;
  timestamp: Date;
  lineNo: number;
}

export interface FingerprintDayAttendance {
  pin: string;
  date: string;
  clockIn: Date | null;
  clockOut: Date | null;
  lateMinutes: number;
  scanCount: number;
}

export interface FingerprintImportPreviewRow extends FingerprintDayAttendance {
  staffUserId: string | null;
  staffName: string | null;
  mergeStatus: FingerprintMergeStatus;
  clockInLabel: string;
  clockOutLabel: string;
}

export type FingerprintPinMap = Record<string, string>;

function normalizePin(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/^0+/, "")
    .replace(/\D/g, "") || String(raw || "").trim();
}

function parseFlexibleTimestamp(text: string): Date | null {
  const t = String(text || "").trim();
  if (!t) return null;

  const isoLike = t.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/,
  );
  if (isoLike) {
    const [, y, mo, d, h, mi, s] = isoLike;
    const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || 0));
    return Number.isFinite(dt.getTime()) ? dt : null;
  }

  const dmy = t.match(
    /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/,
  );
  if (dmy) {
    const [, d, mo, yRaw, h, mi, s] = dmy;
    let y = Number(yRaw);
    if (y < 100) y += 2000;
    const dt = new Date(y, Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || 0));
    return Number.isFinite(dt.getTime()) ? dt : null;
  }

  const parsed = new Date(t);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function formatLocalDateYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatTimeHm(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function computeLateMinutesFromClockIn(
  clockIn: Date | null,
  shiftStart = DEFAULT_SHIFT_START,
  graceMinutes = DEFAULT_GRACE_MINUTES,
): number {
  if (!clockIn) return 0;
  const parts = shiftStart.split(":").map((n) => Number(n) || 0);
  const sh = parts[0] ?? 8;
  const sm = parts[1] ?? 0;
  const shiftStartMin = sh * 60 + sm;
  const actualMin = clockIn.getHours() * 60 + clockIn.getMinutes();
  const allowed = shiftStartMin + Math.max(0, graceMinutes);
  return actualMin > allowed ? actualMin - allowed : 0;
}

/** Pair scan terawal = masuk; scan terakhir = pulang jika selisih > gap menit. */
export function pairFingerprintScansForDay(
  scans: Date[],
  minGapMinutes = FINGERPRINT_CLOCK_OUT_MIN_GAP_MINUTES,
): { clockIn: Date | null; clockOut: Date | null } {
  if (!scans.length) return { clockIn: null, clockOut: null };
  const sorted = [...scans].sort((a, b) => a.getTime() - b.getTime());
  const clockIn = sorted[0]!;
  if (sorted.length === 1) return { clockIn, clockOut: null };
  const last = sorted[sorted.length - 1]!;
  const gapMin = (last.getTime() - clockIn.getTime()) / 60000;
  if (gapMin > minGapMinutes) {
    return { clockIn, clockOut: last };
  }
  return { clockIn, clockOut: null };
}

function detectDelimiter(headerLine: string): "\t" | "," | ";" | "whitespace" {
  if (headerLine.includes("\t")) return "\t";
  if (headerLine.includes(";")) return ";";
  if (headerLine.includes(",")) return ",";
  return "whitespace";
}

function splitDelimited(line: string, delimiter: "\t" | "," | ";" | "whitespace"): string[] {
  if (delimiter === "whitespace") return line.trim().split(/\s+/).filter(Boolean);
  return line.split(delimiter).map((c) => c.trim());
}

function findColumnIndex(headers: string[], patterns: RegExp[]): number {
  const norm = headers.map((h) => h.trim().toLowerCase());
  for (let i = 0; i < norm.length; i++) {
    if (patterns.some((p) => p.test(norm[i]!))) return i;
  }
  return -1;
}

export function parseFingerprintLogContent(content: string, fileName?: string): FingerprintRawScan[] {
  const text = String(content || "").replace(/^﻿/, "");
  if (!text.trim()) return [];

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lowerName = String(fileName || "").toLowerCase();
  const isCsv = lowerName.endsWith(".csv") || lines[0]?.includes(",") || lines[0]?.includes(";");

  const out: FingerprintRawScan[] = [];

  if (isCsv && lines.length > 0) {
    const delimiter = detectDelimiter(lines[0]!);
    const headerCells = splitDelimited(lines[0]!, delimiter);
    const pinIdx = findColumnIndex(headerCells, [/^pin$/, /^id$/, /^nik$/, /^userid$/, /^user_id$/]);
    const timeIdx = findColumnIndex(headerCells, [/waktu/, /timestamp/, /tanggal/, /date/, /time/, /datetime/]);

    const hasHeader = pinIdx >= 0 || timeIdx >= 0;
    const startAt = hasHeader ? 1 : 0;

    for (let i = startAt; i < lines.length; i++) {
      const cells = splitDelimited(lines[i]!, delimiter);
      if (!cells.length) continue;
      const pinRaw = pinIdx >= 0 ? cells[pinIdx] : cells[0];
      const timeRaw =
        timeIdx >= 0
          ? cells[timeIdx]
          : cells.find((c) => parseFlexibleTimestamp(c)) || cells[1] || cells[cells.length - 1];
      const pin = normalizePin(String(pinRaw || ""));
      const ts = parseFlexibleTimestamp(String(timeRaw || ""));
      if (!pin || !ts) continue;
      out.push({ pin, timestamp: ts, lineNo: i + 1 });
    }
    return out;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^#/.test(line)) continue;

    const tabParts = line.split("\t").map((p) => p.trim()).filter(Boolean);
    if (tabParts.length >= 2) {
      const pin = normalizePin(tabParts[0]!);
      const ts = parseFlexibleTimestamp(tabParts[1]!);
      if (pin && ts) {
        out.push({ pin, timestamp: ts, lineNo: i + 1 });
        continue;
      }
    }

    const attMatch = line.match(
      /^(\d+)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?)/,
    );
    if (attMatch) {
      const pin = normalizePin(attMatch[1]!);
      const ts = parseFlexibleTimestamp(attMatch[2]!);
      if (pin && ts) {
        out.push({ pin, timestamp: ts, lineNo: i + 1 });
        continue;
      }
    }

    const cells = line.split(/\s+/).filter(Boolean);
    if (cells.length >= 2) {
      const pin = normalizePin(cells[0]!);
      const tsCandidate = cells.slice(1).join(" ");
      const ts = parseFlexibleTimestamp(tsCandidate);
      if (pin && ts) out.push({ pin, timestamp: ts, lineNo: i + 1 });
    }
  }

  return out;
}

export function groupFingerprintScansByPinDate(
  scans: FingerprintRawScan[],
): FingerprintDayAttendance[] {
  const bucket = new Map<string, Date[]>();
  for (const scan of scans) {
    const date = formatLocalDateYmd(scan.timestamp);
    const key = `${scan.pin}::${date}`;
    const arr = bucket.get(key) || [];
    arr.push(scan.timestamp);
    bucket.set(key, arr);
  }

  const rows: FingerprintDayAttendance[] = [];
  for (const [key, times] of bucket.entries()) {
    const [pin, date] = key.split("::");
    const paired = pairFingerprintScansForDay(times);
    const lateMinutes = computeLateMinutesFromClockIn(paired.clockIn);
    rows.push({
      pin: pin!,
      date: date!,
      clockIn: paired.clockIn,
      clockOut: paired.clockOut,
      lateMinutes,
      scanCount: times.length,
    });
  }

  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.pin.localeCompare(b.pin, "id-ID");
  });
  return rows;
}

export interface StaffLookup {
  userId: string;
  fullName: string;
}

export function loadFingerprintPinMapLocal(outletId: string): FingerprintPinMap {
  if (typeof window === "undefined" || !outletId) return {};
  try {
    const raw = localStorage.getItem(`${FINGERPRINT_PIN_MAP_LS_PREFIX}${outletId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as FingerprintPinMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveFingerprintPinMapLocal(outletId: string, map: FingerprintPinMap): void {
  if (typeof window === "undefined" || !outletId) return;
  try {
    localStorage.setItem(`${FINGERPRINT_PIN_MAP_LS_PREFIX}${outletId}`, JSON.stringify(map));
  } catch {}
}

export function resolveFingerprintPinMap(
  outletSettings: Record<string, unknown> | null | undefined,
  outletId: string,
): FingerprintPinMap {
  const fromSettings =
    outletSettings &&
    typeof outletSettings[FINGERPRINT_PIN_MAP_SETTINGS_KEY] === "object" &&
    !Array.isArray(outletSettings[FINGERPRINT_PIN_MAP_SETTINGS_KEY])
      ? (outletSettings[FINGERPRINT_PIN_MAP_SETTINGS_KEY] as FingerprintPinMap)
      : {};
  const local = loadFingerprintPinMapLocal(outletId);
  return { ...local, ...fromSettings };
}

function pickStaffByPin(
  pin: string,
  pinMap: FingerprintPinMap,
  staffById: Map<string, StaffLookup>,
): StaffLookup | null {
  const mappedId = pinMap[pin] || pinMap[`pin:${pin}`];
  if (mappedId && staffById.has(mappedId)) {
    return staffById.get(mappedId)!;
  }
  for (const staff of staffById.values()) {
    if (staff.userId === pin) return staff;
  }
  return null;
}

export interface ExistingAttendanceDay {
  userId: string;
  date: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  device?: string;
}

export function classifyFingerprintMergeStatus(
  row: FingerprintDayAttendance,
  staffUserId: string | null,
  existingDays: ExistingAttendanceDay[],
): FingerprintMergeStatus {
  if (!staffUserId) return "new";
  const found = existingDays.find((e) => e.userId === staffUserId && e.date === row.date);
  if (!found) return "new";

  const hasIn = Boolean(found.checkInTime);
  const hasOut = Boolean(found.checkOutTime);
  const importHasOut = Boolean(row.clockOut);

  if (hasIn && hasOut) return "exists";
  if (hasIn && !hasOut && importHasOut) return "update_clock_out";
  if (!hasIn && row.clockIn) return "new";
  return "exists";
}

export function buildFingerprintImportPreview(
  content: string,
  options: {
    outletId: string;
    outletSettings?: Record<string, unknown> | null;
    staffList: StaffLookup[];
    existingDays: ExistingAttendanceDay[];
    fileName?: string;
  },
): FingerprintImportPreviewRow[] {
  const scans = parseFingerprintLogContent(content, options.fileName);
  const grouped = groupFingerprintScansByPinDate(scans);
  const pinMap = resolveFingerprintPinMap(options.outletSettings, options.outletId);
  const staffById = new Map(options.staffList.map((s) => [s.userId, s]));

  return grouped.map((row) => {
    const staff = pickStaffByPin(row.pin, pinMap, staffById);
    const staffUserId = staff?.userId || null;
    const mergeStatus = classifyFingerprintMergeStatus(row, staffUserId, options.existingDays);
    return {
      ...row,
      staffUserId,
      staffName: staff?.fullName || null,
      mergeStatus,
      clockInLabel: row.clockIn ? formatTimeHm(row.clockIn) : "—",
      clockOutLabel: row.clockOut ? formatTimeHm(row.clockOut) : "—",
    };
  });
}
