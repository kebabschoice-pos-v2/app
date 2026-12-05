export function computeCustomSplitRemaining(
  billTotal: number,
  payments: number[],
): { paidSum: number; remaining: number } {
  const paidSum = payments.reduce((sum, payment) => sum + Math.round(Number(payment) || 0), 0);
  return { paidSum, remaining: Math.max(0, Math.round(billTotal) - paidSum) };
}

export function shouldDeductBomForSplitPayment(params: {
  splitMode: "item" | "amount";
  splitIndex: number;
  priorBomDeductedInGroup: boolean;
}): boolean {
  if (params.splitMode === "item") return true;
  if (params.priorBomDeductedInGroup) return false;
  return params.splitIndex <= 1;
}