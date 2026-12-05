import { supabase } from "@/integrations/supabase/client";
import type { CartItem } from "@/components/kebabschoicepos/data";
import {
  buildCategoryStationMap,
  kdsInputsToTicketItems,
  openBillLineToKdsInput,
  splitLinesByStation,
  type CategoryStationLookup,
  type KdsCartLineInput,
  type KdsStation,
  type KdsStatus,
} from "@/lib/kds-ticket";
import type { OpenBillLine } from "@/lib/open-bill-types";
import { getCategories } from "@/services/menu.service";

export type KdsTicketRecord = {
  id: string;
  business_id: string;
  outlet_id: string;
  order_id: string | null;
  open_bill_id: string | null;
  order_number: string;
  order_channel: string;
  table_number: string | null;
  station: KdsStation;
  status: KdsStatus;
  items: unknown[];
  cashier_name: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

function isMissingSchemaError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = String(err.message || "").toLowerCase();
  return (
    err.code === "PGRST204" ||
    err.code === "PGRST205" ||
    err.code === "42P01" ||
    msg.includes("schema cache") ||
    msg.includes("does not exist") ||
    (msg.includes("column") && msg.includes("kds"))
  );
}

export function cartItemsToKdsLines(cart: CartItem[]): KdsCartLineInput[] {
  return cart.map((item) => {
    const base = openBillLineToKdsInput({
      cart_item_id: item.cart_item_id,
      product_id: item.id,
      name: item.name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      variant_name: item.variant_name ?? null,
      selected_variant: item.selected_variant ?? null,
      selected_modifiers: item.selected_modifiers,
      selected_addons: item.selected_addons,
      selected_variant_groups: item.selected_variant_groups,
      notes: item.notes,
    });
    return {
      ...base,
      menuItemId: item.id.startsWith("demo-") ? null : item.id,
      categoryName: item.category || null,
    };
  });
}

/** Map product_id -> category name, used to route open-bill lines to a station. */
export function buildProductCategoryNameMap(
  products: Array<{ id: string; category?: string | null }>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const p of products) if (p.id && p.category) map[p.id] = p.category;
  return map;
}

export async function loadCategoryStationLookup(businessId: string): Promise<CategoryStationLookup> {
  try {
    const cats = await getCategories(businessId);
    return buildCategoryStationMap(
      cats.map((c) => ({
        id: c.id,
        name: c.name,
        kds_station: (c as { kds_station?: string | null }).kds_station,
      })),
    );
  } catch {
    return {};
  }
}

export async function loadDrinkLabelCategories(
  businessId: string,
): Promise<Array<{ id: string; name: string; kds_station: string | null }>> {
  try {
    const categories = await getCategories(businessId);
    return categories.map((category) => ({
      id: category.id,
      name: category.name,
      kds_station: (category as { kds_station?: string | null }).kds_station ?? null,
    }));
  } catch {
    return [];
  }
}

export async function pushKdsTicketsFromLines(params: {
  businessId: string;
  outletId: string;
  orderNumber: string;
  orderChannel?: string;
  tableNumber?: string | null;
  cashierName?: string | null;
  orderId?: string | null;
  openBillId?: string | null;
  lines: KdsCartLineInput[];
  lookup?: CategoryStationLookup;
}): Promise<void> {
  if (!params.businessId || !params.outletId || !params.lines.length) return;
  const lookup = params.lookup ?? (await loadCategoryStationLookup(params.businessId));
  const split = splitLinesByStation(params.lines, lookup);

  for (const station of ["kitchen", "bar"] as KdsStation[]) {
    const stationLines = split[station];
    if (!stationLines.length) continue;
    const payload = {
      business_id: params.businessId,
      outlet_id: params.outletId,
      order_id: params.orderId ?? null,
      open_bill_id: params.openBillId ?? null,
      order_number: params.orderNumber,
      order_channel: params.orderChannel ?? "take_away",
      table_number: params.tableNumber ?? null,
      station,
      status: "new" as const,
      items: kdsInputsToTicketItems(stationLines),
      cashier_name: params.cashierName ?? null,
    };
    const { error } = await supabase.from("kds_tickets" as any).insert(payload as any);
    if (error) {
      if (isMissingSchemaError(error)) return;
      console.warn("[kds.service] insert ticket failed:", error);
    }
  }
}

export async function pushKdsFromOpenBillDelta(params: {
  businessId: string;
  outletId: string;
  orderLabel: string;
  orderChannel?: string;
  tableNumber?: string | null;
  cashierName?: string | null;
  openBillId?: string | null;
  deltaLines: OpenBillLine[];
  lookup?: CategoryStationLookup;
  categoryNameByProductId?: Record<string, string>;
}): Promise<void> {
  const lines = params.deltaLines.map((l) =>
    openBillLineToKdsInput(l, params.categoryNameByProductId),
  );
  await pushKdsTicketsFromLines({
    businessId: params.businessId,
    outletId: params.outletId,
    orderNumber: params.orderLabel,
    orderChannel: params.orderChannel,
    tableNumber: params.tableNumber,
    cashierName: params.cashierName,
    openBillId: params.openBillId,
    lines,
    lookup: params.lookup,
  });
}

export async function fetchKdsTicketsForOutlet(
  outletId: string,
  opts?: { station?: KdsStation | "all"; activeOnly?: boolean },
): Promise<KdsTicketRecord[]> {
  if (!outletId) return [];
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  let activeQuery = supabase
    .from("kds_tickets" as any)
    .select("*")
    .eq("outlet_id", outletId)
    .in("status", ["new", "preparing", "ready"])
    .order("created_at", { ascending: true });
  let historyQuery = supabase
    .from("kds_tickets" as any)
    .select("*")
    .eq("outlet_id", outletId)
    .eq("status", "served")
    .gte("completed_at", dayStart.toISOString())
    .order("completed_at", { ascending: false })
    .limit(300);

  const station = opts?.station;
  if (station && station !== "all") {
    activeQuery = activeQuery.eq("station", station);
    historyQuery = historyQuery.eq("station", station);
  }

  const [activeResult, historyResult] = await Promise.all([activeQuery, historyQuery]);
  if (activeResult.error) {
    if (isMissingSchemaError(activeResult.error)) return [];
    console.warn("[kds.service] active ticket fetch failed:", activeResult.error);
    return [];
  }
  if (historyResult.error && !isMissingSchemaError(historyResult.error)) {
    console.warn("[kds.service] served ticket history fetch failed:", historyResult.error);
  }

  const activeTickets = (activeResult.data || []) as unknown as KdsTicketRecord[];
  const servedTickets = historyResult.error
    ? []
    : ((historyResult.data || []) as unknown as KdsTicketRecord[]);
  return [...activeTickets, ...servedTickets];
}

export async function setKdsTicketStatus(
  ticketId: string,
  status: KdsStatus,
): Promise<boolean> {
  const patch: Record<string, unknown> = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (status === "served") {
    patch.completed_at = new Date().toISOString();
  } else {
    patch.completed_at = null;
  }
  const { error } = await supabase.from("kds_tickets" as any).update(patch).eq("id", ticketId);
  if (error) {
    if (isMissingSchemaError(error)) return false;
    console.warn("[kds.service] status update failed:", error);
    return false;
  }
  return true;
}
