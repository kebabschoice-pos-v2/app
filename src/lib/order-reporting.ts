export interface ReportOrderLike {
  created_at?: string | null;
}

/** Statuses counted as completed revenue by order history and analytics. */
export function isRevenueOrderStatus(status?: string | null): boolean {
  const normalizedStatus = String(status || "").trim().toLowerCase();
  return !normalizedStatus || normalizedStatus === "paid" || normalizedStatus === "completed";
}

/**
 * Orders history intentionally reads `created_at` because production schemas may not expose
 * `paid_at`; all sales summaries use the same timestamp for consistent WIB date windows.
 */
export function getOrderReportTimestamp(order: ReportOrderLike): string | undefined {
  return order.created_at || undefined;
}