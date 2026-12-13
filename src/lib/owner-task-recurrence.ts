export type OwnerTaskRecurrence = "none" | "daily" | "weekly" | "monthly";

/** Offset WIB (UTC+07:00) — sama dengan `AGENDA_WIB_OFFSET_MINUTES` di owner-agenda.ts. */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Jam cadangan WIB untuk tugas rutin yang dibuat tanpa tanggal: besok 09:00.
 * Dipakai juga sebagai jam acuan saat menjadwalkan ulang tugas bertanggal-kosong.
 */
const FALLBACK_HOUR_WIB = 9;

/** Geser instant ke "nilai WIB" (UTC+7) supaya penambahan hari/bulan tidak meleset di zona lain. */
function toWibShifted(base: Date): Date {
  return new Date(base.getTime() + WIB_OFFSET_MS);
}

function fromWibShifted(shifted: Date): Date {
  return new Date(shifted.getTime() - WIB_OFFSET_MS);
}

function isValidDate(date: Date | null): date is Date {
  return date !== null && Number.isFinite(date.getTime());
}

/** Tambah 1 hari / 7 hari / 1 bulan kalender WIB dengan jam yang sama. */
function addWibPeriod(base: Date, recurrence: OwnerTaskRecurrence): Date | null {
  if (recurrence === "none") return null;
  const shifted = toWibShifted(base);
  if (recurrence === "daily") shifted.setUTCDate(shifted.getUTCDate() + 1);
  else if (recurrence === "weekly") shifted.setUTCDate(shifted.getUTCDate() + 7);
  else if (recurrence === "monthly") {
    const dayOfMonth = shifted.getUTCDate();
    shifted.setUTCDate(1);
    shifted.setUTCMonth(shifted.getUTCMonth() + 1);
    const lastDayOfMonth = new Date(
      Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0),
    ).getUTCDate();
    shifted.setUTCDate(Math.min(dayOfMonth, lastDayOfMonth));
  }
  return fromWibShifted(shifted);
}

/** Slot acuan tugas tanpa tanggal: 09:00 WIB hari ini. */
export function todayNineWib(now: Date = new Date()): Date {
  const shifted = toWibShifted(now);
  shifted.setUTCHours(FALLBACK_HOUR_WIB, 0, 0, 0);
  return fromWibShifted(shifted);
}

/**
 * Jadwal berikutnya yang SELALU maju ketat dari `max(from, now)`.
 *
 * Dipakai saat menyelesaikan tugas rutin sehingga tanggal & jam jadwal baru
 * tidak pernah sama dengan tugas yang baru selesai (akar bug tugas dobel).
 */
export function computeNextDueAt(
  from: Date,
  recurrence: OwnerTaskRecurrence,
  options: { now?: Date } = {},
): Date | null {
  if (recurrence === "none") return null;
  const now = options.now ?? new Date();
  const anchor = isValidDate(from)
    ? new Date(Math.max(from.getTime(), now.getTime()))
    : new Date(now);

  let next = addWibPeriod(anchor, recurrence);
  // Jaminan monoton: bila hasil belum benar-benar lewat, majukan satu periode lagi.
  for (let guard = 0; next && next.getTime() <= now.getTime() && guard < 500; guard += 1) {
    next = addWibPeriod(next, recurrence);
  }
  return next;
}

export type OwnerTaskSeed = {
  business_id: string;
  outlet_id?: string | null;
  title: string;
  description?: string | null;
  priority: "low" | "medium" | "high";
  recurrence: OwnerTaskRecurrence;
  category?: string | null;
  created_by?: string | null;
  due_at?: string | null;
};
/**
 * Saat tugas rutin ditandai "Selesai", rakit TEPAT SATU baris jadwal berikutnya.
 *
 * - `due_at` terisi → maju satu periode dari `due_at`, memakai JAM yang sama
 *   (daily +1 hari, weekly +7 hari, monthly +1 bulan). Jika `due_at` sudah lewat,
 *   acuan digeser ke saat "Selesai" sehingga jadwal tetap di masa depan.
 * - `due_at` kosong → besok 09:00 WIB (daily), +7 hari (weekly), +1 bulan
 *   (monthly) dari slot 09:00 WIB tersebut.
 *
 * Hasil tidak pernah ≤ `due_at` lama maupun waktu "Selesai" → tidak ada dobel.
 */
export function buildRolloverOwnerTask(
  completed: OwnerTaskSeed & { due_at: string | null; completed_at: string },
  now: Date = new Date(),
): OwnerTaskSeed | null {
  const recurrence = completed.recurrence;
  if (recurrence === "none") return null;

  const completedDate = new Date(completed.completed_at);
  const completionMoment = isValidDate(completedDate) ? completedDate : now;
  const dueDate = completed.due_at ? new Date(completed.due_at) : null;
  const hasDue = isValidDate(dueDate);

  const anchor = hasDue ? (dueDate as Date) : completionMoment;

  let nextDue = addWibPeriod(anchor, recurrence);
  if (!nextDue) return null;

  // Acuan minimal: jadwal baru harus melewati tugas lama DAN waktu selesai.
  if (!hasDue) {
    // Tanpa tanggal: hitung dari slot 09:00 WIB hari ini, lalu maju satu periode.
    // Hasil harian otomatis menjadi "besok 09:00 WIB".
    const slot = todayNineWib(anchor);
    nextDue = addWibPeriod(slot, recurrence) ?? slot;
  }

  const floorMs = Math.max(hasDue ? (dueDate as Date).getTime() : 0, completionMoment.getTime());
  for (let guard = 0; nextDue.getTime() <= floorMs && guard < 500; guard += 1) {
    nextDue = addWibPeriod(nextDue, recurrence) ?? nextDue;
  }

  return {
    business_id: completed.business_id,
    outlet_id: completed.outlet_id ?? null,
    title: completed.title,
    description: completed.description ?? null,
    priority: completed.priority,
    recurrence: completed.recurrence,
    category: completed.category ?? null,
    created_by: completed.created_by ?? null,
    due_at: nextDue.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Siklus hidup tugas rutin: "terkunci sampai periode berikutnya" + anti-dobel
// ---------------------------------------------------------------------------

/** Hari WIB ("YYYY-MM-DD") dari sebuah instant. */
function wibDayKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (!isValidDate(date)) return "";
  const shifted = toWibShifted(date);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Hari WIB "YYYY-MM-DD" ditambah/selisih sejumlah hari kalender. */
function shiftDayKey(dayKey: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return "";
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + days * 86400000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** Bulan WIB "YYYY-MM" digeser sejumlah bulan. */
function shiftMonthKey(dayKey: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return "";
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Kunci periode sebuah instant menurut irama pengulangan.
 * Harian → tanggal, mingguan → minggu kalender (Senin sebagai awal), bulanan → bulan.
 */
export function routinePeriodKey(
  input: string | Date | null | undefined,
  recurrence: OwnerTaskRecurrence,
): string {
  if (!input) return "";
  const dayKey = wibDayKey(input);
  if (!dayKey) return "";
  if (recurrence === "monthly") return dayKey.slice(0, 7);
  if (recurrence === "weekly") {
    // Senin sebagai awal minggu: 1970-01-01 (Kamis) → offset 3 hari.
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey)!;
    const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const weekdayMondayFirst = (new Date(ms).getUTCDay() + 6) % 7;
    return shiftDayKey(dayKey, -weekdayMondayFirst);
  }
  return dayKey;
}

/** Kunci periode SEBELUM tanggal yang diberikan (induk dari jadwal rutin ini). */
export function previousRoutinePeriodKey(
  input: string | Date,
  recurrence: OwnerTaskRecurrence,
): string {
  const dayKey = wibDayKey(input);
  if (!dayKey) return "";
  if (recurrence === "monthly") return shiftMonthKey(dayKey, -1);
  if (recurrence === "weekly") return routinePeriodKey(shiftDayKey(dayKey, -7), recurrence);
  if (recurrence === "daily") return shiftDayKey(dayKey, -1);
  return "";
}

/** Identitas satu rangkaian tugas rutin (judul + cabang + irama). */
export function routineSeriesKey(row: {
  title?: string | null;
  business_id?: string | null;
  outlet_id?: string | null;
  recurrence?: string | null;
}): string {
  return [
    String(row.business_id ?? "").trim(),
    String(row.outlet_id ?? "pusat").trim() || "pusat",
    String(row.recurrence ?? "none").trim(),
    String(row.title ?? "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " "),
  ].join("|");
}

export type RoutineLockState = "actionable" | "completed-this-period" | "scheduled";

/**
 * Status sebuah tugas rutin terhadap periode berjalan.
 *
 * - `actionable` — periodenya sudah tiba (atau terlewat) dan boleh dicentang.
 * - `completed-this-period` — periode ini sudah diselesaikan; jadwal berikutnya
 *   masih di masa depan sehingga TIDAK boleh dicentang lagi hari ini.
 * - `scheduled` — rutin bertanggal depan yang belum pernah diselesaikan
 *   (dibuat manual dengan tanggal ke depan); tetap menunggu tanggalnya.
 */
export function routineLockState(
  row: {
    id?: string;
    title: string;
    business_id?: string | null;
    outlet_id?: string | null;
    recurrence: OwnerTaskRecurrence;
    status?: string | null;
    due_at?: string | null;
    completed_at?: string | null;
  },
  siblings: Array<{
    id?: string;
    title: string;
    business_id?: string | null;
    outlet_id?: string | null;
    recurrence: OwnerTaskRecurrence;
    status?: string | null;
    due_at?: string | null;
    completed_at?: string | null;
  }>,
  now: Date = new Date(),
): RoutineLockState {
  const recurrence = row.recurrence;
  if (recurrence === "none" || row.status === "done") return "actionable";
  if (!row.due_at) return "actionable";

  const duePeriod = routinePeriodKey(row.due_at, recurrence);
  const currentPeriod = routinePeriodKey(now, recurrence);
  if (!duePeriod || !currentPeriod) return "actionable";
  // Periode yang jatuh tempo hari ini / sudah lewat tetap bisa dicentang.
  if (duePeriod <= currentPeriod) return "actionable";

  const parentPeriod = previousRoutinePeriodKey(row.due_at, recurrence);
  const seriesKey = routineSeriesKey(row);
  const completedParent = siblings.some(
    (other) =>
      other.status === "done" &&
      routineSeriesKey(other) === seriesKey &&
      Boolean(parentPeriod) &&
      routinePeriodKey(other.completed_at ?? other.due_at, other.recurrence) === parentPeriod,
  );
  return completedParent ? "completed-this-period" : "scheduled";
}

/**
 * Hilangkan dari daftar aktif jadwal hasil rollover yang menunggu siklusnya.
 * Tugas selesai tetap dipertahankan agar masuk tab Selesai; ketika periode
 * berikutnya dimulai, `routineLockState` mengembalikannya sebagai aktif.
 */
export function filterCompletedRoutineRollovers<
  T extends {
    id?: string;
    title: string;
    business_id?: string | null;
    outlet_id?: string | null;
    recurrence: OwnerTaskRecurrence;
    status?: string | null;
    due_at?: string | null;
    completed_at?: string | null;
  },
>(rows: T[], now: Date = new Date()): T[] {
  return rows.filter(
    (row) =>
      row.status === "done" || routineLockState(row, rows, now) !== "completed-this-period",
  );
}

/** Tanggal rollover langsung setelah satu tugas rutin selesai (untuk riwayat UI). */
export function nextRoutineDueAtForCompletedTask<
  T extends {
    id?: string;
    title: string;
    business_id?: string | null;
    outlet_id?: string | null;
    recurrence: OwnerTaskRecurrence;
    status?: string | null;
    due_at?: string | null;
    completed_at?: string | null;
  },
>(completed: T, siblings: T[]): string | null {
  if (completed.status !== "done" || completed.recurrence === "none") return null;
  const completedPeriod = routinePeriodKey(
    completed.completed_at ?? completed.due_at,
    completed.recurrence,
  );
  if (!completedPeriod) return null;
  const series = routineSeriesKey(completed);
  const next = siblings
    .filter(
      (row) =>
        row.id !== completed.id &&
        row.recurrence === completed.recurrence &&
        routineSeriesKey(row) === series &&
        Boolean(row.due_at) &&
        previousRoutinePeriodKey(row.due_at!, row.recurrence) === completedPeriod,
    )
    .sort((a, b) => new Date(a.due_at!).getTime() - new Date(b.due_at!).getTime())[0];
  return next?.due_at ?? null;
}

/**
 * Cegah baris rutin dobel: apakah jadwal dengan judul + cabang + irama yang sama
 * sudah ada sebagai tugas AKTIF (status != done) pada periode tanggal tersebut?
 */
export function findActiveRoutineDuplicate<
  T extends {
    id?: string;
    title: string;
    status?: string | null;
    due_at?: string | null;
    recurrence?: string | null;
  },
>(
  existing: T[],
  seed: {
    title: string;
    recurrence: OwnerTaskRecurrence;
    due_at?: string | null;
    outlet_id?: string | null;
    business_id?: string | null;
  },
): T | null {
  if (!seed.due_at || seed.recurrence === "none") return null;
  const seedPeriod = routinePeriodKey(seed.due_at, seed.recurrence);
  if (!seedPeriod) return null;
  const seedSeries = routineSeriesKey({
    title: seed.title,
    business_id: seed.business_id,
    outlet_id: seed.outlet_id,
    recurrence: seed.recurrence,
  });
  for (const row of existing) {
    if (row.status === "done") continue;
    if (!row.due_at) continue;
    if (routineSeriesKey(row) !== seedSeries) continue;
    if (routinePeriodKey(row.due_at, row.recurrence as OwnerTaskRecurrence) === seedPeriod)
      return row;
  }
  return null;
}
