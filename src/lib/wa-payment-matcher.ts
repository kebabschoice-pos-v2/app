export type WaPendingMatchRow = {
  id: string;
  order_number: string;
  customer_name: string | null;
  grand_total: number;
  created_at: string;
  expires_at: string;
  status: "awaiting_payment" | "paid" | "ready" | "completed" | "expired" | "cancelled";
};

export type WaPaymentMatcherInput = {
  notificationAmount: number;
  notificationTimestamp?: number;
  nowMs?: number;
  pendingOrders: WaPendingMatchRow[];
  /** True when kasir sedang membuka modal QRIS fisik untuk nominal yang sama. */
  physicalQrisModalOpen: boolean;
  physicalQrisModalAmount?: number | null;
};

export type WaPaymentMatcherResult =
  | { kind: "none" }
  | { kind: "unique"; order: WaPendingMatchRow }
  | { kind: "ambiguous"; candidates: WaPendingMatchRow[] };

function isExpired(row: WaPendingMatchRow, nowMs: number): boolean {
  if (row.status !== "awaiting_payment") return true;
  const exp = Date.parse(row.expires_at);
  if (Number.isFinite(exp) && exp < nowMs) return true;
  return false;
}

export function matchWaPendingPayment(input: WaPaymentMatcherInput): WaPaymentMatcherResult {
  const nowMs = input.nowMs ?? Date.now();
  const amount = Math.round(Number(input.notificationAmount) || 0);
  if (amount <= 0) return { kind: "none" };

  if (input.physicalQrisModalOpen) {
    const modalAmount = Math.round(Number(input.physicalQrisModalAmount) || 0);
    if (modalAmount > 0 && modalAmount === amount) {
      return { kind: "none" };
    }
  }

  const active = input.pendingOrders
    .filter((row) => !isExpired(row, nowMs))
    .filter((row) => Math.round(Number(row.grand_total) || 0) === amount)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

  if (active.length === 0) return { kind: "none" };
  if (active.length === 1) return { kind: "unique", order: active[0]! };
  return { kind: "ambiguous", candidates: active };
}
