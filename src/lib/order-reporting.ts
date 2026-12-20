export interface ReportOrderLike {
  created_at?: string | null;
  createdAt?: string | null;
  status?: string | null;
  total?: number | string | null;
  total_amount?: number | string | null;
  final_amount?: number | string | null;
  subtotal?: number | string | null;
  tax_amount?: number | string | null;
  tax?: number | string | null;
  metadata?: { tax_amount?: number | string | null } | null;
  order_meta?: { tax_amount?: number | string | null } | null;
}

/** Statuses counted as completed revenue by order history and analytics. */
export function isRevenueOrderStatus(status?: string | null): boolean {
  const normalizedStatus = String(status || "").trim().toLowerCase();
  return !normalizedStatus || normalizedStatus === "paid" || normalizedStatus === "completed";
}

/** Applies the shared completed-revenue status rule and an optional report predicate. */
export function filterRevenueOrders<T extends ReportOrderLike>(
  orders: readonly T[],
  predicate: (order: T) => boolean = () => true,
): T[] {
  return orders.filter((order) => isRevenueOrderStatus(order.status) && predicate(order));
}

/** Resolves the order total consistently across database and legacy snapshot shapes. */
export function getReportOrderAmount(order: ReportOrderLike): number {
  return Number(order.total_amount || order.total || order.final_amount) || 0;
}

/** PB1 / pajak per transaksi (bisa 0 bila tidak dikenakan). */
export function getReportOrderTaxAmount(order: ReportOrderLike): number {
  const extended = order as ReportOrderLike & {
    order_meta?: { tax_amount?: number | string | null };
  };
  return (
    Number(
      extended.tax_amount ??
        extended.metadata?.tax_amount ??
        extended.order_meta?.tax_amount ??
        extended.tax ??
        0,
    ) || 0
  );
}

/** Omzet bersih non-PB1: total bayar dikurangi pajak aktual per transaksi. */
export function getReportOrderNetAmount(order: ReportOrderLike): number {
  const gross = getReportOrderAmount(order);
  const tax = getReportOrderTaxAmount(order);
  if (tax > 0 && gross >= tax) return gross - tax;
  const subtotal = Number(order.subtotal) || 0;
  if (subtotal > 0) return subtotal;
  return gross;
}

export function sumReportOrderRevenue(orders: readonly ReportOrderLike[]): number {
  return orders.reduce((sum, order) => sum + getReportOrderAmount(order), 0);
}

export function sumReportOrderNetRevenue(orders: readonly ReportOrderLike[]): number {
  return orders.reduce((sum, order) => sum + getReportOrderNetAmount(order), 0);
}

export function filterReportOrdersByOutlet<T extends { outlet_id?: string | null }>(
  orders: readonly T[],
  selectedOutletId: string,
): T[] {
  return selectedOutletId === "all"
    ? [...orders]
    : orders.filter((order) => order.outlet_id === selectedOutletId);
}

/**
 * Prefer `created_at` because production schemas may not expose `paid_at`, while accepting
 * `createdAt` from legacy snapshots; all sales summaries share the same WIB date windows.
 */
export function getOrderReportTimestamp(order: ReportOrderLike): string | undefined {
  return order.created_at || order.createdAt || undefined;
}