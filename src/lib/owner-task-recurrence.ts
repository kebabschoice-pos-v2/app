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
  else if (recurrence === "monthly") shifted.setUTCMonth(shifted.getUTCMonth() + 1);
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
  const anchor = isValidDate(from) ? new Date(Math.max(from.getTime(), now.getTime())) : new Date(now);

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
