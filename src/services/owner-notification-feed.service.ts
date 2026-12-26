/**
 * Muat data feed Pusat Notifikasi Owner HQ (polling ringan, limit kecil).
 */
import { supabase } from "@/integrations/supabase/client";
import type { BuildOwnerNotificationsInput } from "@/lib/owner-notifications";

const FEED_LIMIT = 80;

export type OwnerNotificationOutletProbe = {
  id: string;
  name?: string;
  settings?: Record<string, unknown> | null;
};

export async function fetchOwnerNotificationFeedExtras(input: {
  businessId: string;
  outlets: OwnerNotificationOutletProbe[];
  wibDayStartIso: string;
  wibDayEndIso: string;
}): Promise<
  Pick<
    BuildOwnerNotificationsInput,
    | "criticalInventory"
    | "sopComplianceLogsToday"
    | "outletSopConfigs"
    | "voidOrdersToday"
    | "cashMovementsToday"
    | "restockToday"
  >
> {
  const { businessId, outlets, wibDayStartIso, wibDayEndIso } = input;

  const outletSopConfigs = outlets.map((o) => {
    const settings = (o.settings || {}) as Record<string, unknown>;
    const operational = (settings.operational || {}) as Record<string, unknown>;
    const raw =
      operational.sop_reminders ?? settings.sop_reminders ?? settings.sop_reminders_config ?? null;
    return { outletId: o.id, outletName: o.name, rawConfig: raw };
  });

  const [
    inventoryRes,
    sopLogsRes,
    voidOrdersRes,
    cashMovRes,
    stockMovRes,
    stockReqRes,
  ] = await Promise.all([
    (supabase.from("inventory_items" as any) as any)
      .select("id,name,stock,minimum_stock,unit,outlet_id")
      .eq("business_id", businessId)
      .limit(FEED_LIMIT * 3)
      .then((r: { data: unknown }) => r)
      .catch(() => ({ data: [] })),
    (supabase.from("sop_compliance_logs" as any) as any)
      .select("outlet_id,slot_id,completed_date")
      .eq("business_id", businessId)
      .gte("completed_date", wibDayStartIso.slice(0, 10))
      .limit(500)
      .then((r: { data: unknown }) => r)
      .catch(() => ({ data: [] })),
    (supabase.from("sales_orders" as any) as any)
      .select("id,order_number,outlet_id,outlet_name,total,status,updated_at")
      .eq("business_id", businessId)
      .in("status", ["cancelled", "refunded", "void"])
      .gte("updated_at", wibDayStartIso)
      .lt("updated_at", wibDayEndIso)
      .order("updated_at", { ascending: false })
      .limit(FEED_LIMIT)
      .then((r: { data: unknown }) => r)
      .catch(() => ({ data: [] })),
    (supabase.from("cash_movements" as any) as any)
      .select("id,outlet_id,amount,type,reason,description,created_at")
      .eq("business_id", businessId)
      .gte("created_at", wibDayStartIso)
      .lt("created_at", wibDayEndIso)
      .order("created_at", { ascending: false })
      .limit(FEED_LIMIT)
      .then((r: { data: unknown }) => r)
      .catch(() => ({ data: [] })),
    (supabase.from("stock_movements" as any) as any)
      .select("id,item_name,outlet_id,quantity,unit,movement_type,created_at")
      .eq("business_id", businessId)
      .in("movement_type", ["stock_in", "transfer_in", "restock"])
      .gte("created_at", wibDayStartIso)
      .lt("created_at", wibDayEndIso)
      .order("created_at", { ascending: false })
      .limit(FEED_LIMIT)
      .then((r: { data: unknown }) => r)
      .catch(() => ({ data: [] })),
    (supabase.from("outlet_stock_requests" as any) as any)
      .select("id,item_name,qty,unit,outlet_id,outlet_name,status,updated_at,reviewed_at")
      .eq("business_id", businessId)
      .in("status", ["approved", "completed", "sent"])
      .gte("updated_at", wibDayStartIso)
      .lt("updated_at", wibDayEndIso)
      .limit(FEED_LIMIT)
      .then((r: { data: unknown }) => r)
      .catch(() => ({ data: [] })),
  ]);

  const outletNameById = new Map(outlets.map((o) => [o.id, o.name || "Cabang"]));

  const criticalInventory = ((inventoryRes as { data?: any[] }).data || [])
    .map((row) => {
      const stock = Number(row.stock) || 0;
      const minimum_stock = Number(row.minimum_stock) || 0;
      if (minimum_stock <= 0 || stock > minimum_stock) return null;
      const outlet_id = row.outlet_id ? String(row.outlet_id) : undefined;
      return {
        id: String(row.id),
        name: String(row.name || "Bahan"),
        stock,
        minimum_stock,
        unit: String(row.unit || "pcs"),
        outlet_id,
        outlet_name: outlet_id ? outletNameById.get(outlet_id) : undefined,
      };
    })
    .filter(Boolean) as NonNullable<BuildOwnerNotificationsInput["criticalInventory"]>;

  const sopComplianceLogsToday = ((sopLogsRes as { data?: any[] }).data || []).map((row) => ({
    outlet_id: row.outlet_id ? String(row.outlet_id) : undefined,
    slot_id: String(row.slot_id),
    completed_date: String(row.completed_date),
  }));

  const voidOrdersToday = ((voidOrdersRes as { data?: any[] }).data || []).map((row) => ({
    id: String(row.id),
    order_number: row.order_number ? String(row.order_number) : undefined,
    outlet_id: row.outlet_id ? String(row.outlet_id) : undefined,
    outlet_name: row.outlet_name ? String(row.outlet_name) : outletNameById.get(String(row.outlet_id)),
    total: Number(row.total) || 0,
    voided_at: String(row.updated_at),
  }));

  const cashMovementsToday = ((cashMovRes as { data?: any[] }).data || []).map((row) => {
    const outlet_id = row.outlet_id ? String(row.outlet_id) : undefined;
    const typeRaw = String(row.type || "").toLowerCase();
    const type = typeRaw === "in" || typeRaw === "out" ? typeRaw : typeRaw.includes("out") ? "out" : "in";
    return {
      id: String(row.id),
      outlet_id,
      outlet_name: outlet_id ? outletNameById.get(outlet_id) : undefined,
      type: type as "in" | "out",
      amount: Number(row.amount) || 0,
      description: row.description
        ? String(row.description)
        : row.reason
          ? String(row.reason)
          : undefined,
      created_at: String(row.created_at),
    };
  });

  const movementRestock = ((stockMovRes as { data?: any[] }).data || []).map((row) => {
    const outlet_id = row.outlet_id ? String(row.outlet_id) : undefined;
    return {
      id: `mov:${row.id}`,
      outlet_id,
      outlet_name: outlet_id ? outletNameById.get(outlet_id) : undefined,
      item_name: String(row.item_name || "Bahan"),
      qty: Math.abs(Number(row.quantity) || 0),
      unit: String(row.unit || "pcs"),
      at: String(row.created_at),
    };
  });

  const requestRestock = ((stockReqRes as { data?: any[] }).data || []).map((row) => ({
    id: `req:${row.id}`,
    outlet_id: row.outlet_id ? String(row.outlet_id) : undefined,
    outlet_name: row.outlet_name
      ? String(row.outlet_name)
      : outletNameById.get(String(row.outlet_id)),
    item_name: String(row.item_name || "Bahan"),
    qty: Number(row.qty) || 0,
    unit: String(row.unit || "pcs"),
    at: String(row.reviewed_at || row.updated_at),
  }));

  const restockToday = [...movementRestock, ...requestRestock];

  return {
    criticalInventory,
    sopComplianceLogsToday,
    outletSopConfigs,
    voidOrdersToday,
    cashMovementsToday,
    restockToday,
  };
}