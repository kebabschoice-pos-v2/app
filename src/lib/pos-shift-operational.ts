import { supabase } from "@/integrations/supabase/client";
import {
  dedupeStockInItems,
  pickDueSopSlots,
  getWibClockMinutes,
  type ShiftReportDamage,
  type ShiftReportStockIn,
  type ShiftReportSopSlot,
} from "@/lib/pos-shift-report-data";
import {
  parseSopRemindersConfig,
  sopConfigStorageKey,
  sopLogStorageKey,
  type SopComplianceLogEntry,
  type SopRemindersConfig,
  type SopReminderSlot,
} from "@/lib/sop-reminders";

/**
 * v2.0.133 (Fitur C): kumpulan data operasional untuk Laporan Tutup Shift
 * All-in-One. Semua query dibatasi ke bisnis + cabang + rentang waktu shift,
 * dan setiap sumber bersifat best-effort (gagal → array kosong, tidak
 * menggagalkan laporan kas).
 */
export interface ShiftOperationalBundle {
  stockInItems: ShiftReportStockIn[];
  damageItems: ShiftReportDamage[];
  sopDueSlots: ShiftReportSopSlot[];
  sopCompletedSlotIds: string[];
  sopLogEntries: SopComplianceLogEntry[];
}

function safeIso(value: unknown): string | null {
  const iso = String(value || "").trim();
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function inRange(iso: string | null, startIso: string, endIso: string): boolean {
  if (!iso) return false;
  const ms = new Date(iso).getTime();
  const s = new Date(startIso).getTime();
  const e = new Date(endIso).getTime();
  return Number.isFinite(ms) && ms >= s && ms <= e;
}

export function readCachedSopConfig(
  businessId: string,
  outletId?: string | null,
): SopRemindersConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const scoped = localStorage.getItem(sopConfigStorageKey(businessId, outletId || null));
    if (scoped) return parseSopRemindersConfig(JSON.parse(scoped));
    const business = localStorage.getItem(sopConfigStorageKey(businessId, null));
    if (business) return parseSopRemindersConfig(JSON.parse(business));
  } catch {}
  return null;
}

export function readLocalSopLog(businessId: string): SopComplianceLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(sopLogStorageKey(businessId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SopComplianceLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendLocalSopLog(businessId: string, entry: SopComplianceLogEntry): void {
  if (typeof window === "undefined") return;
  try {
    const existing = readLocalSopLog(businessId);
    const next = [entry, ...existing].slice(0, 2000);
    localStorage.setItem(sopLogStorageKey(businessId), JSON.stringify(next));
  } catch {}
}

/** Simpan log kepatuhan ke Supabase (tabel outlets.settings.sop_compliance_log bila ada). */
async function fetchSopComplianceRemote(
  businessId: string,
  outletId: string,
  dateKey: string,
): Promise<SopComplianceLogEntry[]> {
  try {
    const { data, error } = await (supabase.from("sop_compliance_logs" as any) as any)
      .select(
        "id,business_id,outlet_id,outlet_name,cashier_name,slot_id,slot_title,scheduled_time,completed_date,completed_at,checked_items",
      )
      .eq("business_id", businessId)
      .eq("outlet_id", outletId)
      .eq("completed_date", dateKey);
    if (error) return [];
    return ((data || []) as any[]).map((row) => ({
      id: row.id,
      businessId: row.business_id,
      outletId: row.outlet_id,
      outletName: row.outlet_name || "",
      cashierName: row.cashier_name || "",
      slotId: row.slot_id,
      slotTitle: row.slot_title || "",
      scheduledTime: row.scheduled_time || "",
      completedDate: row.completed_date || dateKey,
      completedAt: row.completed_at || "",
      checkedItems: Array.isArray(row.checked_items) ? row.checked_items : [],
    }));
  } catch {
    return [];
  }
}

/** Baca konfigurasi SOP dari Supabase outlet.settings.operational.sop_reminders, fallback cache lokal. */
async function fetchSopConfigRemote(
  businessId: string,
  outletId: string,
): Promise<SopRemindersConfig | null> {
  try {
    const { data, error } = await supabase
      .from("outlets")
      .select("settings")
      .eq("id", outletId)
      .maybeSingle();
    if (error || !data) return null;
    const settings = (data.settings && typeof data.settings === "object" ? (data.settings as any) : {}) as any;
    const raw = settings?.operational?.sop_reminders ?? settings?.sop_reminders;
    if (!raw) return null;
    return parseSopRemindersConfig(raw);
  } catch {
    return null;
  }
}

export async function collectShiftOperationalData(input: {
  businessId: string;
  outletId?: string | null;
  startTime: string;
  endTime: string;
}): Promise<ShiftOperationalBundle> {
  const { businessId, outletId, startTime, endTime } = input;
  const startIso = safeIso(startTime);
  const endIso = safeIso(endTime) || new Date().toISOString();
  const empty: ShiftOperationalBundle = {
    stockInItems: [],
    damageItems: [],
    sopDueSlots: [],
    sopCompletedSlotIds: [],
    sopLogEntries: [],
  };
  if (!businessId || !startIso || !outletId) return empty;

  const [stockMovementsRes, stockRequestsRes, damageRes, sopConfigRemote] = await Promise.all([
    (supabase.from("stock_movements" as any) as any)
      .select("id,item_name,inventory_item_id,outlet_id,movement_type,quantity,unit,notes,created_at")
      .eq("business_id", businessId)
      .eq("outlet_id", outletId)
      .in("movement_type", ["stock_in", "transfer_in", "restock"])
      .gte("created_at", startIso)
      .lte("created_at", endIso)
      .limit(200)
      .then((r: any) => r, () => ({ data: null, error: true })),
    (supabase.from("outlet_stock_requests" as any) as any)
      .select("id,item_name,qty,unit,status,requested_at,updated_at,reviewed_at")
      .eq("business_id", businessId)
      .eq("outlet_id", outletId)
      .in("status", ["approved", "completed", "sent"])
      .gte("requested_at", startIso)
      .lte("requested_at", endIso)
      .limit(200)
      .then((r: any) => r, () => ({ data: null, error: true })),
    (supabase.from("outlet_maintenance_tickets" as any) as any)
      .select("id,title,description,status,created_at,resolved_at,request_type")
      .eq("business_id", businessId)
      .eq("outlet_id", outletId)
      .gte("created_at", startIso)
      .lte("created_at", endIso)
      .limit(100)
      .then((r: any) => r, () => ({ data: null, error: true })),
    fetchSopConfigRemote(businessId, outletId),
  ]);

  // Stok masuk: stock_movements + stock_requests terpisah; dedupe tidak dobel.
  const movementItems: ShiftReportStockIn[] = ((stockMovementsRes as any)?.data || [])
    .map((row: any): ShiftReportStockIn | null => {
      const at = safeIso(row.created_at);
      if (!at || !inRange(at, startIso, endIso)) return null;
      const qty = Math.abs(Number(row.quantity) || 0);
      if (!qty) return null;
      const fallbackName = row.inventory_item_id ? `Bahan ${String(row.inventory_item_id).slice(0, 6)}` : "Bahan";
      return {
        id: row.id,
        at,
        itemName: String(row.item_name || row.notes || fallbackName).trim(),
        qty,
        unit: String(row.unit || "pcs").trim(),
        notes: row.notes || null,
      };
    })
    .filter(Boolean) as ShiftReportStockIn[];

  const requestItems: ShiftReportStockIn[] = ((stockRequestsRes as any)?.data || [])
    .map((row: any): ShiftReportStockIn | null => {
      const at = safeIso(row.reviewed_at || row.updated_at || row.requested_at);
      if (!at || !inRange(at, startIso, endIso)) return null;
      const qty = Number(row.qty) || 0;
      if (!qty) return null;
      return {
        id: row.id,
        at,
        itemName: String(row.item_name || "Bahan").trim(),
        qty,
        unit: String(row.unit || "pcs").trim(),
        notes: null,
      };
    })
    .filter(Boolean) as ShiftReportStockIn[];

  const stockInItems = dedupeStockInItems([...movementItems, ...requestItems]);

  const damageItems: ShiftReportDamage[] = ((damageRes as any)?.data || [])
    .map((row: any): ShiftReportDamage | null => {
      const at = safeIso(row.created_at);
      if (!at || !inRange(at, startIso, endIso)) return null;
      const status = String(row.status || "reported").toLowerCase();
      const resolved = status === "resolved" || status === "completed" || status === "done";
      return {
        id: row.id,
        at,
        title: String(row.title || "Kendala").trim(),
        summary: row.description ? String(row.description) : null,
        resolved,
        status,
      };
    })
    .filter(Boolean) as ShiftReportDamage[];

  // SOP: konfigurasi dari Supabase → cache lokal → default; log lokal + remote.
  const sopConfig = sopConfigRemote || readCachedSopConfig(businessId, outletId) || parseSopRemindersConfig(null);
  const endDate = new Date(endIso);
  const endDateKey = (() => {
    const shifted = new Date(endDate.getTime() + 7 * 60 * 60 * 1000);
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
  })();
  const dueSlots = sopConfig.enabled
    ? pickDueSopSlots(sopConfig.slots as SopReminderSlot[], getWibClockMinutes(endIso))
    : [];
  const localLog = readLocalSopLog(businessId).filter(
    (e) => e && e.outletId === outletId && (e.completedDate === endDateKey),
  );
  const remoteLog = await fetchSopComplianceRemote(businessId, outletId, endDateKey);
  const mergedLog = [...localLog, ...remoteLog];
  const completedSlotIds = Array.from(
    new Set(mergedLog.filter((e) => e.completedDate === endDateKey).map((e) => e.slotId)),
  );

  return {
    stockInItems,
    damageItems,
    sopDueSlots: dueSlots,
    sopCompletedSlotIds: completedIdsFilter(completedSlotIds, dueSlots),
    sopLogEntries: mergedLog,
  };
}

function completedIdsFilter(ids: string[], dueSlots: ShiftReportSopSlot[]): string[] {
  if (dueSlots.length === 0) return [];
  const dueIds = new Set(dueSlots.map((s) => s.id));
  return ids.filter((id) => dueIds.has(id));
}

/** Simpan entri log SOP ke Supabase (best-effort; localStorage tetap ditulis caller). */
export async function persistSopComplianceLog(entry: SopComplianceLogEntry): Promise<void> {
  try {
    await (supabase.from("sop_compliance_logs" as any) as any).insert({
      business_id: entry.businessId,
      outlet_id: entry.outletId,
      outlet_name: entry.outletName,
      cashier_name: entry.cashierName,
      slot_id: entry.slotId,
      slot_title: entry.slotTitle,
      scheduled_time: entry.scheduledTime,
      completed_date: entry.completedDate,
      completed_at: entry.completedAt,
      checked_items: entry.checkedItems,
    });
  } catch (err) {
    console.warn("[sop] gagal simpan log kepatuhan remote (localStorage tetap aman):", err);
  }
}
