import { supabase } from "@/integrations/supabase/client";
import { resolveTenantScope, type TenantScope } from "@/lib/tenant-scope";

export type WaPendingOrderStatus = "awaiting_payment" | "paid" | "expired" | "cancelled";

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
  expires_at: string;
  paid_at: string | null;
  cancelled_at: string | null;
};

const WA_PENDING_TABLE = "wa_pending_orders";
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
  qrisPayload: string;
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
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as WaPendingOrderRow;
}

export async function listActiveWaPendingOrders(
  businessId: string,
  outletId: string,
): Promise<WaPendingOrderRow[]> {
  const scope = await resolveScopeForWa(businessId, outletId);
  const nowIso = new Date().toISOString();
  const { data, error } = await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
    .select("*")
    .eq("business_id", scope.businessId)
    .eq("outlet_id", scope.outletId || outletId)
    .eq("status", "awaiting_payment")
    .gt("expires_at", nowIso)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data || []) as WaPendingOrderRow[];
}

export async function markWaPendingPaid(id: string, businessId: string): Promise<void> {
  const { error } = await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
    .update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw new Error(error.message);
}

export async function cancelWaPendingOrder(id: string, businessId: string): Promise<void> {
  const { error } = await ((supabase.from(WA_PENDING_TABLE as any) as any) as any)
    .update({
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw new Error(error.message);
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
