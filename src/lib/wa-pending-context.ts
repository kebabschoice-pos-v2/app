import type { WaPendingOrderRow } from "@/services/wa-pending-orders.service";

/** Payload shape expected by `finalizePaidQrisOrder` in KebabsChoicePOSApp. */
export type WaCheckoutPendingContext = Record<string, unknown> & {
  orderNumber?: string;
  chosenOutletId?: string;
  effectiveCustomerId?: string | null;
  effectiveCustomerName?: string;
  customerQueueName?: string;
  customerPhone?: string | null;
  cartItems?: unknown[];
  orderPayload?: Record<string, unknown>;
};

/**
 * Rehydrate order context from a `wa_pending_orders` row so QRIS settlement
 * works the same as take-away (cart lines, customer name, channel).
 */
export function normalizeWaPendingOrderContext(row: WaPendingOrderRow): WaCheckoutPendingContext {
  const ctx = (row.order_context || {}) as WaCheckoutPendingContext;
  const cartFromCtx = Array.isArray(ctx.cartItems) ? ctx.cartItems : [];
  const cartFromItems = Array.isArray(row.items_json) ? row.items_json : [];
  const customerName =
    String(ctx.effectiveCustomerName || row.customer_name || ctx.customerQueueName || "").trim() ||
    "Pelanggan Umum";

  return {
    ...ctx,
    orderNumber: ctx.orderNumber || row.order_number,
    chosenOutletId: ctx.chosenOutletId || row.outlet_id,
    effectiveCustomerName: customerName,
    customerQueueName:
      ctx.customerQueueName || row.customer_name || undefined,
    customerPhone: (ctx.customerPhone as string) || row.customer_phone || null,
    cartItems: cartFromCtx.length > 0 ? cartFromCtx : cartFromItems,
    total: ctx.total ?? row.grand_total,
    orderType: ctx.orderType || "whatsapp",
    orderPayload: {
      ...(ctx.orderPayload || {}),
      order_type: ctx.orderType || "whatsapp",
      channel: (ctx.orderPayload as any)?.channel || ctx.orderType || "whatsapp",
      payment_method: "qris",
    },
  };
}

export function resolveReceiptCustomerLabel(input: {
  customerName?: string | null;
  customerQueueName?: string | null;
}): string {
  const name = String(input.customerName || "").trim();
  const queue = String(input.customerQueueName || "").trim();
  if (name && name.toLowerCase() !== "pelanggan umum") return name;
  return queue || name;
}