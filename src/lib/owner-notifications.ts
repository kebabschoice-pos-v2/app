/**
 * Agregator Pusat Notifikasi Owner HQ (v2.0.134) — modul murni, tanpa I/O.
 */
import {
  DEFAULT_OWNER_NOTIFICATION_PREFS,
  isOwnerNotificationCategoryEnabled,
  type OwnerNotificationCategoryKey,
  type OwnerNotificationPreferences,
} from "@/lib/owner-notification-preferences";
import {
  parseSopRemindersConfig,
  sopTimeToMinutes,
  getWibDateKey,
  type SopRemindersConfig,
} from "@/lib/sop-reminders";

export type OwnerNotificationTab = "action" | "activity";

export type OwnerNotificationKind =
  | "stock_pending"
  | "maintenance_open"
  | "stock_critical"
  | "sop_missed"
  | "shift_cash_anomaly"
  | "shift_open"
  | "shift_close"
  | "order_void"
  | "large_cash_out"
  | "stock_restock";

export type OwnerNotificationItem = {
  id: string;
  tab: OwnerNotificationTab;
  kind: OwnerNotificationKind;
  categoryKey: OwnerNotificationCategoryKey;
  title: string;
  body: string;
  route: string;
  outletId?: string;
  outletName?: string;
  createdAt: string;
  /** Untuk tab aktivitas — kunci dedupe & read state. */
  activityKey?: string;
  urgent?: boolean;
};

export type OwnerNotificationCenterSnapshot = {
  actionItems: OwnerNotificationItem[];
  activityItems: OwnerNotificationItem[];
  /** Badge lonceng = jumlah tab Perlu Tindakan setelah filter preferensi. */
  actionBadgeCount: number;
  /** Seluruh item aktivitas belum dibaca (untuk dot opsional). */
  unreadActivityCount: number;
};

export type StockPendingInput = {
  id: string;
  outlet_id: string;
  outlet_name?: string;
  item_name: string;
  qty: number;
  unit: string;
  requested_at: string;
};

export type MaintenanceOpenInput = {
  id: string;
  outlet_id: string;
  outlet_name?: string;
  title: string;
  status: string;
  created_at: string;
};

export type CriticalInventoryInput = {
  id: string;
  name: string;
  stock: number;
  minimum_stock: number;
  unit: string;
  outlet_id?: string;
  outlet_name?: string;
};

export type ShiftRowInput = {
  id: string;
  outlet_id?: string;
  outlet_name?: string;
  status: string;
  start_time: string;
  end_time?: string | null;
  opening_cash?: number | null;
  actual_ending_cash?: number | null;
  cash_difference?: number | null;
  cash_sales?: number | null;
  total_sales?: number | null;
};

export type SopComplianceLogInput = {
  outlet_id?: string;
  slot_id: string;
  completed_date: string;
};

export type OutletSopConfigInput = {
  outletId: string;
  outletName?: string;
  rawConfig: unknown;
};

export type CashMovementInput = {
  id: string;
  outlet_id?: string;
  outlet_name?: string;
  type: "in" | "out";
  amount: number;
  description?: string;
  created_at: string;
};

export type VoidOrderInput = {
  id: string;
  order_number?: string;
  outlet_id?: string;
  outlet_name?: string;
  total: number;
  voided_at: string;
};

export type RestockActivityInput = {
  id: string;
  outlet_id?: string;
  outlet_name?: string;
  item_name: string;
  qty: number;
  unit: string;
  at: string;
};

export type BuildOwnerNotificationsInput = {
  nowMs?: number;
  prefs?: OwnerNotificationPreferences;
  readActivityKeys?: Set<string> | string[];
  stockPending?: StockPendingInput[];
  maintenanceOpen?: MaintenanceOpenInput[];
  criticalInventory?: CriticalInventoryInput[];
  shiftsToday?: ShiftRowInput[];
  outletSopConfigs?: OutletSopConfigInput[];
  sopComplianceLogsToday?: SopComplianceLogInput[];
  cashMovementsToday?: CashMovementInput[];
  voidOrdersToday?: VoidOrderInput[];
  restockToday?: RestockActivityInput[];
};

const MAINTENANCE_OPEN_STATUSES = new Set([
  "open",
  "reported",
  "in_progress",
  "in progress",
]);

function wibDateKeyFromMs(ms: number): string {
  return getWibDateKey(ms);
}

function wibClockMinutes(nowMs: number): number {
  const shifted = new Date(nowMs + 7 * 60 * 60 * 1000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

function isTodayWib(iso: string, todayKey: string): boolean {
  if (!iso) return false;
  return wibDateKeyFromMs(new Date(iso).getTime()) === todayKey;
}

function dedupeById(items: OwnerNotificationItem[]): OwnerNotificationItem[] {
  const seen = new Set<string>();
  const out: OwnerNotificationItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function filterByPrefs(
  items: OwnerNotificationItem[],
  prefs: OwnerNotificationPreferences,
): OwnerNotificationItem[] {
  return items.filter((item) => isOwnerNotificationCategoryEnabled(prefs, item.categoryKey));
}

/** Slot SOP terlewat > graceMinutes menit dari jadwal WIB dan belum ada log hari ini. */
export function findMissedSopSlots(input: {
  nowMs: number;
  outletId: string;
  outletName?: string;
  config: SopRemindersConfig;
  completedLogs: SopComplianceLogInput[];
  graceMinutes?: number;
}): Array<{ slotId: string; title: string; scheduledTime: string }> {
  const grace = input.graceMinutes ?? 30;
  if (input.config.enabled === false) return [];
  const today = wibDateKeyFromMs(input.nowMs);
  const nowMin = wibClockMinutes(input.nowMs);
  const done = new Set(
    input.completedLogs
      .filter((l) => l.completed_date === today && (!l.outlet_id || l.outlet_id === input.outletId))
      .map((l) => l.slot_id),
  );
  const missed: Array<{ slotId: string; title: string; scheduledTime: string }> = [];
  for (const slot of input.config.slots) {
    if (slot.enabled === false) continue;
    if (done.has(slot.id)) continue;
    const slotMin = sopTimeToMinutes(slot.time);
    if (nowMin >= slotMin + grace) {
      missed.push({ slotId: slot.id, title: slot.title, scheduledTime: slot.time });
    }
  }
  return missed;
}

export function buildOwnerNotificationCenter(
  input: BuildOwnerNotificationsInput,
): OwnerNotificationCenterSnapshot {
  const nowMs = input.nowMs ?? Date.now();
  const prefs = input.prefs ?? DEFAULT_OWNER_NOTIFICATION_PREFS;
  const todayKey = wibDateKeyFromMs(nowMs);
  const readKeys = new Set(
    Array.isArray(input.readActivityKeys)
      ? input.readActivityKeys
      : input.readActivityKeys
        ? [...input.readActivityKeys]
        : [],
  );

  const actionItems: OwnerNotificationItem[] = [];
  const activityItems: OwnerNotificationItem[] = [];

  for (const req of input.stockPending || []) {
    actionItems.push({
      id: `stock-pending:${req.id}`,
      tab: "action",
      kind: "stock_pending",
      categoryKey: "stock_pending",
      title: "Permintaan stok menunggu",
      body: `${req.outlet_name || "Cabang"} — ${req.item_name} ${Number(req.qty)} ${req.unit}`,
      route: "/stock-transfer",
      outletId: req.outlet_id,
      outletName: req.outlet_name,
      createdAt: req.requested_at,
      urgent: true,
    });
  }

  for (const ticket of input.maintenanceOpen || []) {
    const st = String(ticket.status || "").toLowerCase();
    if (!MAINTENANCE_OPEN_STATUSES.has(st)) continue;
    actionItems.push({
      id: `maintenance-open:${ticket.id}`,
      tab: "action",
      kind: "maintenance_open",
      categoryKey: "maintenance_open",
      title: "Laporan kerusakan terbuka",
      body: `${ticket.outlet_name || "Cabang"} — ${ticket.title}`,
      route: "/outlet-maintenance",
      outletId: ticket.outlet_id,
      outletName: ticket.outlet_name,
      createdAt: ticket.created_at,
      urgent: st === "urgent" || st === "reported",
    });
  }

  for (const item of input.criticalInventory || []) {
    const stock = Number(item.stock) || 0;
    const min = Number(item.minimum_stock) || 0;
    if (min <= 0 || stock > min) continue;
    actionItems.push({
      id: `stock-critical:${item.id}`,
      tab: "action",
      kind: "stock_critical",
      categoryKey: "stock_critical",
      title: "Stok bahan kritis",
      body: `${item.name} — sisa ${stock} ${item.unit} (min ${min})`,
      route: "/inventory",
      outletId: item.outlet_id,
      outletName: item.outlet_name,
      createdAt: new Date(nowMs).toISOString(),
      urgent: stock <= 0,
    });
  }

  for (const outlet of input.outletSopConfigs || []) {
    const cfg = parseSopRemindersConfig(outlet.rawConfig);
    const logs = (input.sopComplianceLogsToday || []).filter(
      (l) => !l.outlet_id || l.outlet_id === outlet.outletId,
    );
    for (const miss of findMissedSopSlots({
      nowMs,
      outletId: outlet.outletId,
      outletName: outlet.outletName,
      config: cfg,
      completedLogs: logs,
    })) {
      actionItems.push({
        id: `sop-missed:${outlet.outletId}:${miss.slotId}:${todayKey}`,
        tab: "action",
        kind: "sop_missed",
        categoryKey: "sop_missed",
        title: "SOP terlewat",
        body: `${outlet.outletName || "Cabang"} — ${miss.scheduledTime} ${miss.title} belum dicek`,
        route: "/sop-reminders",
        outletId: outlet.outletId,
        outletName: outlet.outletName,
        createdAt: new Date(nowMs).toISOString(),
        urgent: true,
      });
    }
  }

  for (const shift of input.shiftsToday || []) {
  if (String(shift.status).toLowerCase() !== "closed") continue;
    const diff = Number(shift.cash_difference) || 0;
    const opening = Number(shift.opening_cash) || 0;
    const actual = Number(shift.actual_ending_cash) || 0;
    const modalKurang = actual < opening;
    if (diff === 0 && !modalKurang) continue;
    actionItems.push({
      id: `shift-anomaly:${shift.id}`,
      tab: "action",
      kind: "shift_cash_anomaly",
      categoryKey: "shift_cash_anomaly",
      title: modalKurang ? "Tutup shift — modal laci kurang" : "Tutup shift — selisih laci",
      body: `${shift.outlet_name || "Cabang"}${diff !== 0 ? ` · selisih Rp ${Math.abs(diff).toLocaleString("id-ID")}` : ""}`,
      route: "/pos/shift-cash",
      outletId: shift.outlet_id,
      outletName: shift.outlet_name,
      createdAt: shift.end_time || shift.start_time,
      urgent: true,
    });
  }

  for (const shift of input.shiftsToday || []) {
    const status = String(shift.status).toLowerCase();
    if (status === "open" && isTodayWib(shift.start_time, todayKey)) {
      const key = `shift-open:${shift.id}`;
      activityItems.push({
        id: key,
        tab: "activity",
        kind: "shift_open",
        categoryKey: "shift_lifecycle",
        title: "Shift dibuka",
        body: `${shift.outlet_name || "Cabang"} mulai operasional`,
        route: "/pos/shift-cash",
        outletId: shift.outlet_id,
        outletName: shift.outlet_name,
        createdAt: shift.start_time,
        activityKey: key,
      });
    }
    if (status === "closed" && shift.end_time && isTodayWib(shift.end_time, todayKey)) {
      const omzet = Number(shift.total_sales ?? shift.cash_sales) || 0;
      const key = `shift-close:${shift.id}`;
      activityItems.push({
        id: key,
        tab: "activity",
        kind: "shift_close",
        categoryKey: "shift_lifecycle",
        title: "Shift ditutup",
        body: `${shift.outlet_name || "Cabang"} · omzet Rp ${omzet.toLocaleString("id-ID")}`,
        route: "/pos/shift-cash",
        outletId: shift.outlet_id,
        outletName: shift.outlet_name,
        createdAt: shift.end_time,
        activityKey: key,
      });
    }
  }

  const threshold = prefs.largeCashOutThreshold;
  for (const mov of input.cashMovementsToday || []) {
    if (mov.type !== "out") continue;
    const amt = Number(mov.amount) || 0;
    if (amt >= threshold) {
      const key = `cash-out:${mov.id}`;
      activityItems.push({
        id: key,
        tab: "activity",
        kind: "large_cash_out",
        categoryKey: "large_cash_out",
        title: "Kas keluar besar",
        body: `${mov.outlet_name || "Cabang"} · Rp ${amt.toLocaleString("id-ID")}${mov.description ? ` — ${mov.description}` : ""}`,
        route: "/pos/shift-cash",
        outletId: mov.outlet_id,
        outletName: mov.outlet_name,
        createdAt: mov.created_at,
        activityKey: key,
        urgent: true,
      });
    }
  }

  for (const order of input.voidOrdersToday || []) {
    const key = `void:${order.id}`;
    activityItems.push({
      id: key,
      tab: "activity",
      kind: "order_void",
      categoryKey: "void_or_cancel",
      title: "Pesanan dibatalkan / void",
      body: `${order.outlet_name || "Cabang"}${order.order_number ? ` #${order.order_number}` : ""} · Rp ${Number(order.total).toLocaleString("id-ID")}`,
      route: "/orders",
      outletId: order.outlet_id,
      outletName: order.outlet_name,
      createdAt: order.voided_at,
      activityKey: key,
      urgent: true,
    });
  }

  for (const row of input.restockToday || []) {
    const key = `restock:${row.id}`;
    activityItems.push({
      id: key,
      tab: "activity",
      kind: "stock_restock",
      categoryKey: "stock_restock",
      title: "Stok masuk / restock",
      body: `${row.outlet_name || "Cabang"} — ${row.item_name} +${row.qty} ${row.unit}`,
      route: "/stock-transfer",
      outletId: row.outlet_id,
      outletName: row.outlet_name,
      createdAt: row.at,
      activityKey: key,
    });
  }

  const actionFiltered = filterByPrefs(dedupeById(actionItems), prefs);
  const activityFiltered = filterByPrefs(
    dedupeById(activityItems).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    ),
    prefs,
  );

  const unreadActivityCount = activityFiltered.filter(
    (item) => item.activityKey && !readKeys.has(item.activityKey),
  ).length;

  return {
    actionItems: actionFiltered,
    activityItems: activityFiltered,
    actionBadgeCount: actionFiltered.length,
    unreadActivityCount,
  };
}

export const OWNER_ACTIVITY_READ_STORAGE_KEY =
  "kebabschoicepos_owner_activity_read_v1";

export function readOwnerActivityReadKeys(businessId: string): Set<string> {
  if (typeof window === "undefined" || !businessId) return new Set();
  try {
    const raw = window.localStorage.getItem(`${OWNER_ACTIVITY_READ_STORAGE_KEY}:${businessId}`);
    const parsed = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function markOwnerActivityRead(businessId: string, keys: string[]): void {
  if (typeof window === "undefined" || !businessId) return;
  const set = readOwnerActivityReadKeys(businessId);
  for (const k of keys) set.add(k);
  const capped = Array.from(set).slice(-500);
  try {
    window.localStorage.setItem(
      `${OWNER_ACTIVITY_READ_STORAGE_KEY}:${businessId}`,
      JSON.stringify(capped),
    );
  } catch {
    /* abaikan */
  }
}

export function markAllOwnerActivityRead(
  businessId: string,
  items: OwnerNotificationItem[],
): void {
  const keys = items
    .map((i) => i.activityKey)
    .filter((k): k is string => Boolean(k));
  markOwnerActivityRead(businessId, keys);
}