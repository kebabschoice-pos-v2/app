/** Kalender WIB: `YYYY-MM-DD` dari timestamp ISO/Date. */
export function wibDateKeyFromMs(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

export function wibDayStartMs(dateKey: string): number {
  return Date.parse(`${dateKey}T00:00:00+07:00`);
}

export type ShiftHistoryPeriod = "today" | "7days" | "30days" | "custom";

export type ShiftHistoryFilterRow = {
  startTime: string;
  status?: string;
};

/**
 * Filter riwayat shift berdasarkan **start_time** (bukan end_time), anchor 00:00 WIB.
 * Rentang "7 Hari" = hari ini WIB dan 6 hari sebelumnya (inklusif).
 */
export function shiftPassesWibHistoryFilter(
  shift: ShiftHistoryFilterRow,
  options: {
    period: ShiftHistoryPeriod;
    nowMs?: number;
    customStart?: string;
    customEnd?: string;
  },
): boolean {
  const startMs = new Date(shift.startTime).getTime();
  if (!Number.isFinite(startMs)) return false;

  const nowMs = options.nowMs ?? Date.now();
  const todayKey = wibDateKeyFromMs(nowMs);
  const todayStart = wibDayStartMs(todayKey);
  const shiftDayKey = wibDateKeyFromMs(startMs);
  const shiftDayStart = wibDayStartMs(shiftDayKey);

  if (options.period === "today") {
    return shiftDayKey === todayKey;
  }

  if (options.period === "7days") {
    const sevenDayStart = todayStart - 6 * 24 * 60 * 60 * 1000;
    return shiftDayStart >= sevenDayStart && shiftDayStart <= todayStart;
  }

  if (options.period === "30days") {
    const thirtyDayStart = todayStart - 29 * 24 * 60 * 60 * 1000;
    return shiftDayStart >= thirtyDayStart && shiftDayStart <= todayStart;
  }

  const rangeStart = wibDayStartMs(options.customStart || todayKey);
  const rangeEnd = wibDayStartMs(options.customEnd || todayKey) + 24 * 60 * 60 * 1000 - 1;
  return startMs >= rangeStart && startMs <= rangeEnd;
}