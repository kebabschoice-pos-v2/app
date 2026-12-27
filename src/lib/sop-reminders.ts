/**
 * v2.0.133 (Fitur B): Pengingat SOP Otomatis Harian berbasis WIB.
 *
 * 100% offline-first & Rp 0 — evaluasi jadwal di perangkat (cek tiap 30 detik
 * jam WIB), tanpa push server. Semua helper di sini murni (tidak menyentuh DOM)
 * supaya mudah diuji dan dipakai bersama oleh POS (KebabsChoicePOSApp) serta
 * HQ (SopRemindersPage).
 */

export interface SopReminderSlot {
  id: string;
  /** Jam jadwal WIB "HH:MM" (00:00–23:59). */
  time: string;
  title: string;
  message: string;
  checklist: string[];
  enabled: boolean;
}

export interface SopRemindersConfig {
  enabled: boolean;
  slots: SopReminderSlot[];
}

export interface SopComplianceLogEntry {
  id?: string;
  businessId: string;
  outletId: string;
  outletName: string;
  cashierName: string;
  slotId: string;
  slotTitle: string;
  scheduledTime: string;
  /** Tanggal WIB "YYYY-MM-DD" saat slot ini selesai dicek. */
  completedDate: string;
  completedAt: string;
  checkedItems: string[];
  createdAt?: string;
}

export interface SopSnoozeState {
  slotId: string;
  dateKey: string;
  untilMs: number;
}

export interface PosModalBusyState {
  cartItemCount: number;
  isCustomerStepModalOpen?: boolean;
  isPaymentModalOpen?: boolean;
  isQrisModalOpen?: boolean;
  isQrisPendingLayerOpen?: boolean;
  isCheckoutSuccessOpen?: boolean;
  isHeldOrdersModalOpen?: boolean;
  isShiftModalOpen?: boolean;
  isMobileCartDrawerOpen?: boolean;
  isSplitBillModalOpen?: boolean;
  isCafeTablesOpen?: boolean;
  isOrderQuickSearchOpen?: boolean;
  isMenuSearchActive?: boolean;
  isMemberSearchActive?: boolean;
  isWaListOpen?: boolean;
  isSopModalOpen?: boolean;
  isClosingShiftModalOpen?: boolean;
  isCashierSwitchModalOpen?: boolean;
  isBranchPosModalOpen?: boolean;
  isAddonModalOpen?: boolean;
}

export const SOP_POLL_INTERVAL_MS = 30_000;
export const SOP_IDLE_DELAY_MS = 2_000;
export const SOP_SNOOZE_MS = 5 * 60 * 1000;

export const DEFAULT_SOP_REMINDER_SLOTS: readonly SopReminderSlot[] = [
  {
    id: "sop_0900_buka",
    time: "09:00",
    title: "Cek Persiapan Buka",
    message: "Pastikan area outlet bersih dan semua perlengkapan siap sebelum buka.",
    checklist: [
      "Meja kerja, grill/pemanggang, dan lantai sudah bersih",
      "Stok daging, tortilla, sayur, saus, dan kemasan sudah siap",
      "Uang kembalian kasir dan printer struk siap dipakai",
    ],
    enabled: true,
  },
  {
    id: "sop_1200_siang",
    time: "12:00",
    title: "Cek Kebersihan & Stok Siang",
    message: "Sudah cek kebersihan area kerja dan stok untuk jam siang?",
    checklist: [
      "Meja racik, penjepit, dan area kasir bersih & rapi",
      "Stok bahan utama dan kemasan masih aman",
      "Tempat sampah sudah dicek dan tidak penuh",
    ],
    enabled: true,
  },
  {
    id: "sop_1400_sore",
    time: "14:00",
    title: "Cek Kebersihan & Persiapan Sore",
    message: "Rapikan ulang area kerja sebelum masuk jam ramai sore.",
    checklist: [
      "Grill, meja kerja, dan area depan outlet sudah dibersihkan ulang",
      "Bahan segar tersimpan rapi dan tertutup",
      "Stok kemasan, tisu, dan saus siap untuk jam sore",
    ],
    enabled: true,
  },
  {
    id: "sop_2150_tutup",
    time: "21:50",
    title: "Cek Keamanan & Tutup Outlet",
    message: "Sebelum pulang, pastikan gas, listrik, kebersihan, dan kunci sudah aman semua.",
    checklist: [
      "Kompor mati total dan regulator gas sudah dicabut",
      "Listrik, lampu, dan colokan tidak terpakai sudah dimatikan (kecuali kulkas/freezer penyimpanan bahan)",
      "Grill, peralatan, meja kerja, dan lantai sudah bersih serta sampah sudah dibuang",
      "Shift kasir sudah ditutup dan pintu/gembok outlet terkunci aman",
    ],
    enabled: true,
  },
] as const;

export function createDefaultSopRemindersConfig(): SopRemindersConfig {
  return {
    enabled: true,
    slots: DEFAULT_SOP_REMINDER_SLOTS.map((s) => ({ ...s, checklist: [...s.checklist] })),
  };
}

export const DEFAULT_SOP_REMINDERS_CONFIG: SopRemindersConfig = createDefaultSopRemindersConfig();

/** Normalisasi "9:00" / "09.00" / "0900" → "09:00"; invalid → null. */
export function normalizeSopTime(value: unknown): string | null {
  const text = String(value ?? "").trim();
  const m = text.match(/^(\d{1,2})[:.]?(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function sopTimeToMinutes(time: string): number {
  const norm = normalizeSopTime(time);
  if (!norm) return 0;
  const [h, m] = norm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Menit sejak tengah malam WIB (0–1439), selaras dengan Pusat Notifikasi Owner. */
export function wibClockMinutesFromMs(ms: number): number {
  const shifted = new Date(ms + 7 * 60 * 60 * 1000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

export function getWibDateKey(input: Date | number = Date.now()): string {
  // WIB = UTC+7, tanpa DST → aritmetika langsung, hemat dan deterministik.
  const shifted = new Date((input instanceof Date ? input.getTime() : input) + 7 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(
    shifted.getUTCDate(),
  ).padStart(2, "0")}`;
}

export function getWibClockMinutes(input: Date | number = Date.now()): number {
  const shifted = new Date((input instanceof Date ? input.getTime() : input) + 7 * 60 * 60 * 1000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

export function getWibClockLabel(input: Date | number = Date.now()): string {
  const shifted = new Date((input instanceof Date ? input.getTime() : input) + 7 * 60 * 60 * 1000);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

function sanitizeChecklist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const text = String(item ?? "").trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

function sanitizeSlot(raw: unknown, index: number): SopReminderSlot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const time = normalizeSopTime(o.time);
  const title = String(o.title ?? "").trim();
  if (!time || !title) return null;
  const id = String(o.id ?? "").trim() || `sop_${time.replace(":", "")}_${index}`;
  return {
    id,
    time,
    title,
    message: String(o.message ?? "").trim(),
    checklist: sanitizeChecklist(o.checklist),
    enabled: o.enabled !== false,
  };
}

/**
 * Bentuk yang diterima:
 * - `{ enabled?: boolean, slots?: SopReminderSlot[] }`
 * - array slot langsung
 * - null/rusak → default 4 slot (semua aktif, fitur aktif).
 * Slot diurutkan berdasarkan jam WIB.
 */
export function parseSopRemindersConfig(raw: unknown): SopRemindersConfig {
  const fallback = createDefaultSopRemindersConfig();
  if (raw === null || raw === undefined) return fallback;
  let enabled = true;
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    enabled = o.enabled !== false;
    if (Array.isArray(o.slots)) list = o.slots;
    else if (Array.isArray(o.schedules)) list = o.schedules;
    else if (Array.isArray(o.reminders)) list = o.reminders;
  }
  if (!list) return fallback;
  const seen = new Set<string>();
  const slots: SopReminderSlot[] = [];
  list.forEach((item, idx) => {
    const slot = sanitizeSlot(item, idx);
    if (!slot || seen.has(slot.id)) return;
    seen.add(slot.id);
    slots.push(slot);
  });
  slots.sort((a, b) => sopTimeToMinutes(a.time) - sopTimeToMinutes(b.time) || a.title.localeCompare(b.title));
  return { enabled, slots };
}

export function validateSopRemindersConfig(config: unknown): { valid: boolean; reason?: string } {
  if (!config || typeof config !== "object") {
    return { valid: false, reason: "Konfigurasi SOP tidak valid." };
  }
  const slots = (config as SopRemindersConfig).slots;
  if (!Array.isArray(slots) || slots.length === 0) {
    return { valid: false, reason: "Minimal 1 jadwal SOP harus ada." };
  }
  const ids = new Set<string>();
  for (const slot of slots) {
    if (!slot || typeof slot !== "object") return { valid: false, reason: "Jadwal SOP tidak valid." };
    if (!normalizeSopTime(slot.time)) {
      return { valid: false, reason: `Jam jadwal "${slot.title || slot.id}" harus format HH:MM.` };
    }
    if (!String(slot.title || "").trim()) {
      return { valid: false, reason: "Judul SOP wajib diisi." };
    }
    if (slot.id) {
      if (ids.has(String(slot.id))) return { valid: false, reason: `ID jadwal duplikat: ${slot.id}` };
      ids.add(String(slot.id));
    }
  }
  return { valid: true };
}

export function isSlotCompletedToday(
  log: SopComplianceLogEntry[] | null | undefined,
  slotId: string,
  dateKey: string = getWibDateKey(),
): boolean {
  if (!Array.isArray(log)) return false;
  return log.some(
    (entry) =>
      entry &&
      entry.slotId === slotId &&
      (entry.completedDate === dateKey || (entry.completedAt && getWibDateKey(new Date(entry.completedAt).getTime()) === dateKey)),
  );
}

export function isSlotSnoozed(
  snooze: SopSnoozeState | null | undefined,
  slotId: string,
  nowMs: number = Date.now(),
): boolean {
  if (!snooze) return false;
  if (snooze.slotId !== slotId) return false;
  return snooze.untilMs > nowMs && snooze.dateKey === getWibDateKey(nowMs);
}

/**
 * Slot yang sedang "due" pada `nowMs`: sudah lewat/tepat waktu jadwal WIB,
 * aktif, belum selesai hari ini, dan tidak sedang di-snooze.
 * Mengembalikan yang paling lama terlewat lebih dulu (jam paling awal).
 */
export function findDueSopSlot(input: {
  slots: SopReminderSlot[] | null | undefined;
  nowMs?: number;
  completedLog?: SopComplianceLogEntry[] | null;
  snooze?: SopSnoozeState | null;
}): SopReminderSlot | null {
  const nowMs = input.nowMs ?? Date.now();
  const clock = getWibClockMinutes(nowMs);
  const dateKey = getWibDateKey(nowMs);
  const due = (input.slots || [])
    .filter((slot) => slot && slot.enabled !== false)
    .filter((slot) => sopTimeToMinutes(slot.time) <= clock)
    .filter((slot) => !isSlotCompletedToday(input.completedLog, slot.id, dateKey))
    .filter((slot) => !isSlotSnoozed(input.snooze, slot.id, nowMs))
    .sort((a, b) => sopTimeToMinutes(a.time) - sopTimeToMinutes(b.time));
  return due[0] ?? null;
}

/**
 * Aturan KETAT anti-ganggu transaksi (v2.0.133):
 * Popup SOP otomatis HANYA boleh muncul jika keranjang KOSONG dan TIDAK ada
 * modal/drawer transaksi maupun pencarian aktif. Saat sibuk kasir cukup
 * melihat pill kecil di header (klik untuk buka manual).
 */
export function canAutoShowSopModal(state: PosModalBusyState): boolean {
  if (!state) return false;
  if ((Number(state.cartItemCount) || 0) > 0) return false;
  const busyFlags: Array<keyof PosModalBusyState> = [
    "isCustomerStepModalOpen",
    "isPaymentModalOpen",
    "isQrisModalOpen",
    "isQrisPendingLayerOpen",
    "isCheckoutSuccessOpen",
    "isHeldOrdersModalOpen",
    "isShiftModalOpen",
    "isMobileCartDrawerOpen",
    "isSplitBillModalOpen",
    "isCafeTablesOpen",
    "isOrderQuickSearchOpen",
    "isMenuSearchActive",
    "isMemberSearchActive",
    "isWaListOpen",
    "isSopModalOpen",
    "isClosingShiftModalOpen",
    "isCashierSwitchModalOpen",
    "isBranchPosModalOpen",
    "isAddonModalOpen",
  ];
  for (const flag of busyFlags) {
    if (state[flag] === true) return false;
  }
  return true;
}

/**
 * Evaluasi penuh per tick (dipanggil tiap 30 detik):
 * - `badgeSlot`: slot due yang ditampilkan di pill header (selalu, selama sibuk pun).
 * - `autoShowSlot`: slot yang boleh memunculkan modal otomatis (hanya bila
 *   `canAutoShowSopModal` true DAN idle sudah ≥ `idleDelayMs`).
 */
export function evaluateSopReminderTick(input: {
  config: SopRemindersConfig | null | undefined;
  nowMs?: number;
  completedLog?: SopComplianceLogEntry[] | null;
  snooze?: SopSnoozeState | null;
  busyState: PosModalBusyState;
  idleSinceMs?: number | null;
  idleDelayMs?: number;
}): {
  badgeSlot: SopReminderSlot | null;
  autoShowSlot: SopReminderSlot | null;
  badgeLabel: string | null;
  canAutoShow: boolean;
} {
  const nowMs = input.nowMs ?? Date.now();
  const cfg = parseSopRemindersConfig(input.config);
  if (!cfg.enabled) {
    return { badgeSlot: null, autoShowSlot: null, badgeLabel: null, canAutoShow: false };
  }
  const due = findDueSopSlot({
    slots: cfg.slots,
    nowMs,
    completedLog: input.completedLog,
    snooze: input.snooze,
  });
  if (!due) {
    return { badgeSlot: null, autoShowSlot: null, badgeLabel: null, canAutoShow: false };
  }
  const canAuto = canAutoShowSopModal(input.busyState);
  const idleDelayMs = Math.max(0, input.idleDelayMs ?? SOP_IDLE_DELAY_MS);
  const idleLongEnough =
    typeof input.idleSinceMs === "number" && nowMs - input.idleSinceMs >= idleDelayMs;
  const alreadyFinished = isSlotCompletedToday(input.completedLog, due.id, getWibDateKey(nowMs));
  return {
    badgeSlot: due,
    badgeLabel: `SOP ${due.time}`,
    autoShowSlot: canAuto && idleLongEnough && !alreadyFinished ? due : null,
    canAutoShow: canAuto,
  };
}

/** Hitung tanggal selesai + entri log saat kasir menekan "Sudah Dicek". */
export function buildSopCompletedLogEntry(input: {
  businessId: string;
  outletId: string;
  outletName: string;
  cashierName: string;
  slot: SopReminderSlot;
  nowMs?: number;
  checkedItems: string[];
}): SopComplianceLogEntry {
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  return {
    businessId: String(input.businessId || "").trim(),
    outletId: String(input.outletId || "").trim(),
    outletName: String(input.outletName || "").trim(),
    cashierName: String(input.cashierName || "Kasir").trim() || "Kasir",
    slotId: input.slot.id,
    slotTitle: input.slot.title,
    scheduledTime: normalizeSopTime(input.slot.time) || input.slot.time,
    completedDate: getWibDateKey(nowMs),
    completedAt: nowIso,
    checkedItems: Array.isArray(input.checkedItems) ? [...input.checkedItems] : [],
  };
}

/** Semua item checklist slot harus tercentang sebelum tombol "Sudah Dicek" aktif. */
export function isChecklistComplete(slot: SopReminderSlot, checked: string[] | Set<string>): boolean {
  const list = slot?.checklist || [];
  if (list.length === 0) return true;
  const set = checked instanceof Set ? checked : new Set(checked);
  return list.every((item) => set.has(item));
}

export function makeSopSnooze(slotId: string, nowMs: number = Date.now(), durationMs: number = SOP_SNOOZE_MS): SopSnoozeState {
  return {
    slotId,
    dateKey: getWibDateKey(nowMs),
    untilMs: nowMs + Math.max(60_000, durationMs),
  };
}

/** Ringkasan kepatuhan untuk laporan / HQ (jam WIB, selaras lonceng notifikasi). */
export function summarizeSopCompliance(input: {
  config: SopRemindersConfig | null | undefined;
  dateKey: string;
  completedLog: SopComplianceLogEntry[] | null | undefined;
  nowMs?: number;
  graceMinutes?: number;
}): {
  slotsDue: SopReminderSlot[];
  completed: SopReminderSlot[];
  missed: SopReminderSlot[];
  upcoming: SopReminderSlot[];
  completedCount: number;
  totalDueCount: number;
} {
  const cfg = parseSopRemindersConfig(input.config);
  const grace = input.graceMinutes ?? 30;
  const nowMs = input.nowMs ?? Date.now();
  const todayKey = getWibDateKey(nowMs);
  const viewingToday = input.dateKey === todayKey;
  const nowMin = viewingToday ? wibClockMinutesFromMs(nowMs) : 24 * 60;

  const slotsDue = cfg.slots
    .filter((s) => s.enabled !== false)
    .sort((a, b) => sopTimeToMinutes(a.time) - sopTimeToMinutes(b.time));

  const completed: SopReminderSlot[] = [];
  const missed: SopReminderSlot[] = [];
  const upcoming: SopReminderSlot[] = [];

  for (const slot of slotsDue) {
    if (isSlotCompletedToday(input.completedLog, slot.id, input.dateKey)) {
      completed.push(slot);
      continue;
    }
    const slotMin = sopTimeToMinutes(slot.time);
    if (viewingToday && nowMin < slotMin + grace) {
      upcoming.push(slot);
    } else if (!viewingToday && input.dateKey > todayKey) {
      upcoming.push(slot);
    } else {
      missed.push(slot);
    }
  }

  return {
    slotsDue,
    completed,
    missed,
    upcoming,
    completedCount: completed.length,
    totalDueCount: slotsDue.length,
  };
}

export function makeSopSlotId(time: string, existingIds: string[]): string {
  const base = `sop_${(normalizeSopTime(time) || "0000").replace(":", "")}`;
  if (!existingIds.includes(base)) return base;
  let n = 2;
  while (existingIds.includes(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

/** Simpan log di localStorage per business (fallback offline; Supabase disinkronkan bila online). */
export function sopLogStorageKey(businessId: string): string {
  return `kebabschoicepos_sop_log_v1:${businessId || "default"}`;
}

export function sopConfigStorageKey(businessId: string, outletId?: string | null): string {
  return `kebabschoicepos_sop_config_v1:${businessId || "default"}:${outletId || "business"}`;
}
