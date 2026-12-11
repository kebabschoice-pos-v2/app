/**
 * Owner Command Center — agenda/janji helpers (pure, dependency-free).
 *
 * Modul ini sengaja tidak mengimpor apa pun supaya bisa diuji langsung oleh
 * scripts/test-integration.mjs (transpile per-file tanpa resolver modul).
 * Offset WIB di bawah WAJIB sama dengan `WIB_OFFSET_MINUTES` di
 * src/lib/indonesia-date.ts — ada test regresi yang menyamakannya.
 */

export type OwnerTaskEntryType = "task" | "appointment";

/** Mirrors `WIB_OFFSET_MINUTES` (UTC+07:00) from src/lib/indonesia-date.ts. */
export const AGENDA_WIB_OFFSET_MINUTES = 7 * 60;

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const WIB_OFFSET_MS = AGENDA_WIB_OFFSET_MINUTES * MS_PER_MINUTE;

export const OWNER_ENTRY_TYPE_LABEL: Record<OwnerTaskEntryType, string> = {
  task: "Tugas",
  appointment: "Janji",
};

export const AGENDA_MONTH_LABEL = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

export const AGENDA_MONTH_SHORT_LABEL = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

/** Minggu dimulai Senin (kebiasaan kalender Indonesia). */
export const AGENDA_WEEKDAY_LABEL = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

/** Google Calendar template link (gratis, tanpa API key). */
export const GOOGLE_CALENDAR_TEMPLATE_URL =
  "https://calendar.google.com/calendar/render?action=TEMPLATE";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function toEpochMs(input?: Date | string | number | null): number | null {
  if (input === null || input === undefined || input === "") return null;
  const date = input instanceof Date ? input : new Date(input as string | number);
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Wall-clock WIB components of an instant. */
function wibParts(input?: Date | string | number | null) {
  const ms = toEpochMs(input) ?? Date.now();
  const shifted = new Date(ms + WIB_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay(),
  };
}

/** "YYYY-MM-DD" WIB dari sebuah instant; juga menerima "YYYY-MM-DD" apa adanya. */
export function toWibDayKey(input?: Date | string | number | null): string {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  const p = wibParts(input);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** "HH:mm" WIB. */
export function toWibClockLabel(input?: Date | string | number | null): string {
  const p = wibParts(input);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** "10 Des 2026". */
export function toWibDateLabel(input?: Date | string | number | null): string {
  const p = wibParts(input);
  return `${p.day} ${AGENDA_MONTH_SHORT_LABEL[p.month - 1]} ${p.year}`;
}

/** "10 Des 2026 14:30". */
export function toWibDateTimeLabel(input?: Date | string | number | null): string {
  return `${toWibDateLabel(input)} ${toWibClockLabel(input)}`;
}

/** "baru saja" / "2 jam lalu" / "4 hari lalu" lalu jatuh ke tanggal. */
export function formatRelativeWibTime(
  input?: Date | string | number | null,
  now?: Date | string | number | null,
): string {
  const ms = toEpochMs(input);
  const nowMs = toEpochMs(now) ?? Date.now();
  if (ms === null) return "-";
  const diff = nowMs - ms;
  if (diff < 0) return toWibDateTimeLabel(ms);
  if (diff < MS_PER_MINUTE) return "baru saja";
  if (diff < MS_PER_HOUR) return `${Math.floor(diff / MS_PER_MINUTE)} menit lalu`;
  if (diff < MS_PER_DAY) return `${Math.floor(diff / MS_PER_HOUR)} jam lalu`;
  if (diff < 7 * MS_PER_DAY) return `${Math.floor(diff / MS_PER_DAY)} hari lalu`;
  return toWibDateLabel(ms);
}

/** Normalisasi nilai kolom `entry_type` (null/asing dianggap tugas). */
export function entryTypeOf(row: { entry_type?: string | null }): OwnerTaskEntryType {
  return row.entry_type === "appointment" ? "appointment" : "task";
}

export type AgendaRow = {
  id: string;
  title: string;
  due_at?: string | null;
  recurrence?: string | null;
  status?: string | null;
  entry_type?: string | null;
  location?: string | null;
  outlet_id?: string | null;
};

export type AgendaGroups<T extends AgendaRow> = {
  overdue: T[];
  today: T[];
  upcoming: T[];
  routine: T[];
  done: T[];
};

/** Urutkan agenda: yang bertanggal lebih dulu, lalu judul. */
function sortByDue<T extends AgendaRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const am = toEpochMs(a.due_at);
    const bm = toEpochMs(b.due_at);
    if (am !== null && bm !== null && am !== bm) return am - bm;
    if (am === null && bm !== null) return 1;
    if (am !== null && bm === null) return -1;
    return a.title.localeCompare(b.title, "id");
  });
}

/**
 * Kelompokkan agenda ke Terlambat / Hari Ini / Mendatang / Rutin / Selesai.
 * Tidak ada baris yang muncul dua kali:
 *  - selesai           → done
 *  - rutin tanpa due   → routine
 *  - rutin due > hari ini → routine (jadwal rutin berikutnya)
 *  - due < hari ini    → overdue
 *  - due = hari ini    → today
 *  - due > hari ini    → upcoming (termasuk sekali-jalan tanpa tanggal)
 */
export function groupOwnerAgenda<T extends AgendaRow>(
  rows: T[],
  now?: Date | string | number | null,
): AgendaGroups<T> {
  const todayKey = toWibDayKey(now);
  const groups: AgendaGroups<T> = {
    overdue: [],
    today: [],
    upcoming: [],
    routine: [],
    done: [],
  };

  for (const row of rows) {
    if (row.status === "done") {
      groups.done.push(row);
      continue;
    }
    const dueKey = row.due_at ? toWibDayKey(row.due_at) : null;
    const recurring = Boolean(row.recurrence && row.recurrence !== "none");
    if (recurring && (!dueKey || dueKey > todayKey)) {
      groups.routine.push(row);
      continue;
    }
    if (!dueKey) {
      groups.upcoming.push(row);
      continue;
    }
    if (dueKey < todayKey) groups.overdue.push(row);
    else if (dueKey === todayKey) groups.today.push(row);
    else groups.upcoming.push(row);
  }

  return {
    overdue: sortByDue(groups.overdue),
    today: sortByDue(groups.today),
    upcoming: sortByDue(groups.upcoming),
    routine: sortByDue(groups.routine),
    done: sortByDue(groups.done),
  };
}

/** Jumlah entri bertanggal per hari WIB — sumber titik indikator kalender. */
export function agendaDayCounts(rows: AgendaRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    if (row.status === "done" || !row.due_at) continue;
    const key = toWibDayKey(row.due_at);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export type AgendaGridDay = { key: string; day: number; inMonth: boolean };

/** Grid kalender bulanan (6 baris x 7 kolom, Minggu mulai Senin). */
export function buildMonthGrid(year: number, month: number): AgendaGridDay[][] {
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  const firstWeekday = new Date(Date.UTC(year, safeMonth - 1, 1)).getUTCDay();
  const leading = (firstWeekday + 6) % 7;
  const weeks: AgendaGridDay[][] = [];

  for (let week = 0; week < 6; week++) {
    const days: AgendaGridDay[] = [];
    for (let slot = 0; slot < 7; slot++) {
      const offset = week * 7 + slot - leading;
      const cursor = new Date(Date.UTC(year, safeMonth - 1, 1 + offset));
      days.push({
        key: `${cursor.getUTCFullYear()}-${pad2(cursor.getUTCMonth() + 1)}-${pad2(cursor.getUTCDate())}`,
        day: cursor.getUTCDate(),
        inMonth: cursor.getUTCMonth() === safeMonth - 1,
      });
    }
    weeks.push(days);
  }
  return weeks;
}

/** Rakit ISO instant dari input tanggal ("YYYY-MM-DD") + jam ("HH:mm") WIB. */
export function composeWibInstant(dayKey: string, clock: string): string | null {
  const dayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!dayMatch) return null;
  const clockMatch = /^(\d{1,2}):(\d{2})$/.exec(clock);
  const hour = clockMatch ? Number(clockMatch[1]) : 9;
  const minute = clockMatch ? Number(clockMatch[2]) : 0;
  if (hour > 23 || minute > 59) return null;
  const utc = Date.UTC(
    Number(dayMatch[1]),
    Number(dayMatch[2]) - 1,
    Number(dayMatch[3]),
    hour,
    minute,
  );
  return new Date(utc - WIB_OFFSET_MS).toISOString();
}

/** Tambah menit ke sebuah instant ISO (default 60 menit). */
export function addMinutesIso(input: string, minutes = 60): string | null {
  const ms = toEpochMs(input);
  if (ms === null) return null;
  return new Date(ms + minutes * MS_PER_MINUTE).toISOString();
}

/** Stempel waktu yang diminta Google Calendar: 20261210T070000Z. */
export function toGoogleCalendarStamp(input?: Date | string | number | null): string {
  const ms = toEpochMs(input) ?? Date.now();
  const d = new Date(ms);
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

export type GoogleCalendarInput = {
  title: string;
  startIso: string;
  endIso?: string | null;
  details?: string | null;
  location?: string | null;
  durationMinutes?: number;
};

/**
 * Link "Simpan ke Google Calendar" — template gratis, tanpa OAuth.
 * Event dibuat di zona Asia/Jakarta (ctz) supaya jam yang tampil = jam WIB.
 */
export function buildGoogleCalendarUrl(input: GoogleCalendarInput): string {
  const start = input.startIso;
  const end =
    input.endIso || addMinutesIso(start, input.durationMinutes ?? 60) || addMinutesIso(start, 60);
  const stamp = `${toGoogleCalendarStamp(start)}/${toGoogleCalendarStamp(end)}`;
  const params = [
    `text=${encodeURIComponent(input.title.trim() || "Agenda KebabsChoice")}`,
    `dates=${stamp}`,
    `ctz=${encodeURIComponent("Asia/Jakarta")}`,
  ];
  if (input.details?.trim()) params.push(`details=${encodeURIComponent(input.details.trim())}`);
  if (input.location?.trim()) params.push(`location=${encodeURIComponent(input.location.trim())}`);
  return `${GOOGLE_CALENDAR_TEMPLATE_URL}&${params.join("&")}`;
}

/** Link Google Calendar untuk satu baris owner_tasks (null bila tanpa due_at). */
export function buildGoogleCalendarUrlForTask(
  row: AgendaRow,
  extra?: { outletName?: string | null; description?: string | null },
): string | null {
  if (!row.due_at) return null;
  const details = [
    extra?.outletName ? `Cabang: ${extra.outletName}` : null,
    extra?.description ?? null,
  ]
    .filter(Boolean)
    .join("\n");
  return buildGoogleCalendarUrl({
    title: `${entryTypeOf(row) === "appointment" ? "Janji" : "Tugas"}: ${row.title}`,
    startIso: row.due_at,
    details,
    location: row.location ?? null,
  });
}

export type OutletLookupRow = { id: string; name: string };

/**
 * Filter outlet yang boleh muncul di dropdown/filter cabang HQ.
 *
 * Aturannya SAMA PERSIS dengan OutletManagement.tsx (`effectiveOutlets`) dan
 * `isOutletDeletedOrArchived` di outlet.service.ts — modul ini sengaja bebas
 * dependensi agar dipakai ulang oleh service mana pun tanpa impor melingkar:
 *  - `settings.archived === true`     → outlet sudah diarsipkan
 *  - `settings.deleted_at` terisi     → soft-delete dari Outlet Management
 *  - `deleted_at` / `is_deleted`      → penanda hapus di level baris (bila ada)
 *  - `active === false`               → outlet dinonaktifkan
 *  - `is_active === false`            → kolom kedua di public.outlets
 *  - `status === "inactive"`          → status teks di public.outlets
 * Outlet yang dihapus/dinonaktifkan tidak boleh muncul lagi sebagai pilihan.
 *
 * PENTING: pemanggil hanya boleh meminta kolom yang benar-benar ada di tabel.
 * `public.outlets` di produksi TIDAK punya kolom `deleted_at` / `is_deleted`;
 * memintanya membuat seluruh query gagal (42703) dan lookup jadi kosong —
 * itulah penyebab tiket cabang "kebab pasar jumat" tampil tanpa nama di HQ.
 */
export function isActiveOutletRow(
  row:
    | {
        settings?: unknown;
        deleted_at?: string | null;
        is_deleted?: boolean | null;
        active?: boolean | null;
        is_active?: boolean | null;
        status?: string | null;
      }
    | null
    | undefined,
): boolean {
  if (!row) return false;
  const settings =
    row.settings && typeof row.settings === "object"
      ? (row.settings as Record<string, unknown>)
      : {};
  if (settings.archived === true) return false;
  if (settings.deleted_at) return false;
  if (row.deleted_at) return false;
  if (row.is_deleted === true) return false;
  if (row.active === false) return false;
  if (row.is_active === false) return false;
  if (String(row.status || "").toLowerCase() === "inactive") return false;
  return true;
}

/** Saring + petakan baris `public.outlets` menjadi lookup id → nama (hanya yang aktif). */
export function buildActiveOutletLookup(rows: unknown[]): OutletLookupRow[] {
  const list: OutletLookupRow[] = [];
  for (const raw of rows || []) {
    const row = raw as {
      id?: string | null;
      name?: string | null;
      settings?: unknown;
      deleted_at?: string | null;
      is_deleted?: boolean | null;
      active?: boolean | null;
      is_active?: boolean | null;
      status?: string | null;
    };
    if (!row?.id) continue;
    if (!isActiveOutletRow(row)) continue;
    list.push({ id: String(row.id), name: String(row.name || "Cabang") });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, "id"));
}

/** Kunci lookup UUID: trim + huruf kecil (UUID Postgres selalu lowercase). */
export function normalizeOutletKey(outletId?: string | null): string {
  return String(outletId ?? "").trim().toLowerCase();
}

/** id cabang → nama cabang, untuk badge di HQ & POS. */
export function buildOutletNameMap(rows: OutletLookupRow[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const row of rows || []) {
    if (!row?.id) continue;
    map[normalizeOutletKey(row.id)] = String(row.name || "").trim() || "Cabang";
  }
  return map;
}

/** Nama cabang yang selalu bisa ditampilkan (badge tidak pernah kosong). */
export function resolveOutletName(map: Record<string, string>, outletId?: string | null): string {
  if (!outletId) return "Pusat / semua cabang";
  const key = normalizeOutletKey(outletId);
  return map[key] || map[String(outletId).trim()] || "Cabang tidak dikenal";
}

/**
 * Label cabang untuk baris lama yang `outlet_id`-nya kosong / sudah tidak ada di
 * tabel outlets (mis. tiket sebelum perbaikan). Selalu mengembalikan teks yang
 * bisa dibaca owner, bukan id mentah.
 */
export function resolveOutletDisplayLabel(input: {
  outletId?: string | null;
  outletName?: string | null;
  reporterName?: string | null;
}): string {
  const name = String(input.outletName ?? "").trim();
  if (name) return name;
  const reporter = String(input.reporterName ?? "").trim();
  if (reporter) return `Cabang tidak terdaftar (pelapor: ${reporter})`;
  if (!input.outletId) return "Pusat / semua cabang";
  return "Cabang tidak dikenal";
}

export type MaintenanceTicketSeed = {
  id: string;
  title: string;
  outlet_id?: string | null;
  urgency?: string | null;
  description?: string | null;
  reported_by_name?: string | null;
};

/**
 * Seed owner_tasks dari tiket kerusakan (tombol "Jadikan Jadwal/Tugas Owner").
 * Judul & cabang sudah terisi otomatis; tanggal dibiarkan kosong agar owner
 * memilih slot saat menyimpan.
 */
export function buildOwnerTaskFromMaintenanceTicket(
  ticket: MaintenanceTicketSeed,
  outletName?: string | null,
): {
  title: string;
  description: string;
  category: string;
  priority: "high" | "medium";
  outlet_id: string | null;
  due_at: null;
} {
  const branch = outletName?.trim();
  const reporter = ticket.reported_by_name?.trim();
  return {
    title: branch
      ? `Tindak lanjut teknisi: ${ticket.title} (${branch})`
      : `Tindak lanjut teknisi: ${ticket.title}`,
    description: [
      `Tindak lanjut tiket kerusakan ${ticket.id}.`,
      reporter ? `Pelapor: ${reporter}.` : null,
      ticket.description ?? null,
    ]
      .filter(Boolean)
      .join(" "),
    category: "maintenance",
    priority: ticket.urgency === "urgent" ? "high" : "medium",
    outlet_id: ticket.outlet_id ?? null,
    due_at: null,
  };
}
