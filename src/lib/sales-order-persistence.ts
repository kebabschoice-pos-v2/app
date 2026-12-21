const LIVE_SALES_ORDER_COLUMNS = [
  "id",
  "business_id",
  "customer_id",
  "order_number",
  "total",
  "payment_method",
  "status",
  "channel",
  "created_at",
  "paid_at",
  "updated_at",
  "outlet_id",
  "platform_commission_rate",
  "platform_commission_amount",
  "open_bill_id",
  "split_group_id",
  "split_index",
  "split_total_parts",
  "bom_deducted",
  "voucher_code",
  "voucher_discount",
  "loyalty_points_redeemed",
  "loyalty_discount",
] as const;

export function toLiveSalesOrderPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const livePayload: Record<string, unknown> = {};
  for (const column of LIVE_SALES_ORDER_COLUMNS) {
    if (payload[column] !== undefined) livePayload[column] = payload[column];
  }
  return livePayload;
}
