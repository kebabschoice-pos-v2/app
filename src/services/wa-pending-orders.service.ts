import { supabase } from "@/integrations/supabase/client";
import { resolveTenantScope, type TenantScope } from "@/lib/tenant-scope";

/**
 * Alur 4 tahap pesanan WA: awaiting_payment -> paid -> ready -> completed.
 * `expired` & `cancelled` menutup pesanan tanpa masuk tahap mana pun.
 */
export type WaPendingOrderStatus =
  | "awaiting_payment"
  | "paid"
  | "ready"
  | "completed"
  | "expired"
  | "cancelled";

export type WaPendingOrderRow = {
  id: string;
  business_id: string;
  outlet_id: string;
  order_number: string;
  customer_name: string | null;
  customer_phone: string | null;
  items_json: unknown;
  order_context: Record<string, unknown>;
  grand_total: number;
  qris_payload: string;
  qris_external_reference_id: string;
  status: WaPendingOrderStatus;
  created_at: string;
  updated_at?: string | null;
  expires_at: string;
  paid_at: string | null;
  ready_at?: string | null;
  completed_at?: string | null;
  ready_notified_at?: string | null;
  cancelled_at: string | null;
};

const WA_PENDING_TABLE = "wa_pending_orders";

/** Kolom panel Pesanan WA — eksplisit, tanpa `select('*')`. */
const WA_PENDING_SELECT_COLS = [
  "id",
  "business_id",
  "outlet_id",
  "order_number",
  "customer_name",
  "customer_phone",
  "items_json",
  "order_context",
  "grand_total",
  "qris_payload",
  "qris_external_reference_id",
  "status",
  "created_at",
  "updated_at",
  "expires_at",
  "paid_at",
  "ready_at",
  "completed_at",
  "ready_notified_at",
  "cancelled_at",
] as const;

/** @deprecated gunakan waPendingSelect(); tetap untuk kontrak test integrasi */
export const WA_PENDING_COLUMNS = WA_PENDING_SELECT_COLS.join(",");

let cachedWaPendingSelectCols: string | null = null;

/** Kolom yang mungkin belum ada di DB live — dihapus dari select/update bila PostgREST menolak. */
const WA_PENDING_OPTIONAL_DB_COLUMNS = [
  "updated_at",
  "ready_at",
  "completed_at",
  "ready_notified_at",
] as const;

function isMissingDbColumnError(message: string | undefined, column: string): boolean {
  const m = String(message || "").toLowerCase();
  return m.includes("column") && m.includes(column.toLowerCase());
}

async function waPendingSelect(): Promise<string> {
  if (cachedWaPendingSelectCols) return cachedWaPendingSelectCols;
  let cols: string[] = [...WA_PENDING_SELECT_COLS];
  for (let attempt = 0; attempt <= WA_PENDING_OPTIONAL_DB_COLUMNS.length; attempt++) {
    const { error } = await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
      .select(cols.join(","))
      .limit(0);
    if (!error) {
      cachedWaPendingSelectCols = cols.join(",");
      return cachedWaPendingSelectCols;
    }
    const missing = WA_PENDING_OPTIONAL_DB_COLUMNS.find((col) =>
      cols.includes(col) && isMissingDbColumnError(error.message, col),
    );
    if (!missing) throw new Error(error.message);
    cols = cols.filter((c) => c !== missing);
  }
  cachedWaPendingSelectCols = cols.join(",");
  return cachedWaPendingSelectCols;
}

async function waPendingUpdate(
  id: string,
  businessId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  let body = { ...patch };
  const optionalInPatch = WA_PENDING_OPTIONAL_DB_COLUMNS.filter((k) => k in body);
  for (let i = 0; i <= optionalInPatch.length; i++) {
    const { error } = await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
      .update(body)
      .eq("id", id)
      .eq("business_id", businessId);
    if (!error) return;
    const drop = optionalInPatch.find((col) => isMissingDbColumnError(error.message, col));
    if (!drop || !(drop in body)) throw new Error(error.message);
    const { [drop]: _removed, ...rest } = body;
    body = rest;
  }
}

const DEFAULT_TTL_MIN = 30;

export async function resolveScopeForWa(
  businessId: string | null | undefined,
  outletId: string | null | undefined,
): Promise<TenantScope> {
  return resolveTenantScope({ businessId, outletId });
}

export async function createWaPendingOrder(input: {
  businessId: string;
  outletId: string;
  orderNumber: string;
  customerName?: string | null;
  customerPhone?: string | null;
  itemsJson: unknown;
  orderContext: Record<string, unknown>;
  grandTotal: number;
  qrisPayload?: string | null;
  qrisExternalReferenceId: string;
  expiresAt?: string;
}): Promise<WaPendingOrderRow> {
  const scope = await resolveScopeForWa(input.businessId, input.outletId);
  const expiresAt =
    input.expiresAt ||
    new Date(Date.now() + DEFAULT_TTL_MIN * 60 * 1000).toISOString();

  const { data, error } = await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
    .insert({
      business_id: scope.businessId,
      outlet_id: scope.outletId || input.outletId,
      order_number: input.orderNumber,
      customer_name: input.customerName ?? null,
      customer_phone: input.customerPhone ?? null,
      items_json: input.itemsJson,
      order_context: input.orderContext,
      grand_total: input.grandTotal,
      qris_payload: input.qrisPayload,
      qris_external_reference_id: input.qrisExternalReferenceId,
      status: "awaiting_payment",
      expires_at: expiresAt,
    })
    .select(await waPendingSelect())
    .single();

  if (error) throw new Error(error.message);
  return data as WaPendingOrderRow;
}

/**
 * Semua pesanan WA yang masih dikerjakan kasir: Menunggu Bayar (belum lewat
 * tenggat), Diproses, dan Siap Diambil. Selesai/expired/cancelled tidak ikut
 * supaya panel Pesanan WA hanya berisi pekerjaan aktif.
 */
export async function listActiveWaPendingOrders(
  businessId: string,
  outletId: string,
): Promise<WaPendingOrderRow[]> {
  const scope = await resolveScopeForWa(businessId, outletId);
  const nowIso = new Date().toISOString();
  const selectCols = await waPendingSelect();
  const { data, error } = await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
    .select(selectCols)
    .eq("business_id", scope.businessId)
    .eq("outlet_id", scope.outletId || outletId)
    .in("status", ["awaiting_payment", "paid", "ready"])
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) throw new Error(error.message);
  // Menunggu Bayar yang sudah lewat tenggat tidak lagi tampil sebagai aktif;
  // pesanan yang sudah lunas tetap tampil sampai diambil pelanggan.
  return ((data || []) as WaPendingOrderRow[]).filter(
    (row) => row.status !== "awaiting_payment" || String(row.expires_at) > nowIso,
  );
}

export async function markWaPendingPaid(id: string, businessId: string): Promise<void> {
  await waPendingUpdate(id, businessId, {
    status: "paid",
    paid_at: new Date().toISOString(),
  });
}

/** Tahap 3 — makanan matang dan siap diambil pelanggan. */
export async function markWaPendingReady(id: string, businessId: string): Promise<void> {
  await waPendingUpdate(id, businessId, {
    status: "ready",
    ready_at: new Date().toISOString(),
  });
}

/** Tahap 4 — pelanggan sudah mengambil pesanan. */
export async function markWaPendingCompleted(id: string, businessId: string): Promise<void> {
  await waPendingUpdate(id, businessId, {
    status: "completed",
    completed_at: new Date().toISOString(),
  });
}

/** Catat kapan tombol "Kabari WA" dipakai agar kasir tidak menekannya dua kali. */
export async function markWaPendingNotified(id: string, businessId: string): Promise<void> {
  await waPendingUpdate(id, businessId, {
    ready_notified_at: new Date().toISOString(),
  });
}

export async function cancelWaPendingOrder(id: string, businessId: string): Promise<void> {
  await waPendingUpdate(id, businessId, {
    status: "cancelled",
    cancelled_at: new Date().toISOString(),
  });
}

export async function expireStaleWaPendingOrders(businessId: string, outletId: string): Promise<void> {
  const scope = await resolveScopeForWa(businessId, outletId);
  const nowIso = new Date().toISOString();
  await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
    .update({ status: "expired" })
    .eq("business_id", scope.businessId)
    .eq("outlet_id", scope.outletId || outletId)
    .eq("status", "awaiting_payment")
    .lt("expires_at", nowIso);
}
