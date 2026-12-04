import type { OpenBillLine } from "@/lib/open-bill-types";
import { openBillLinesSubtotal } from "@/lib/open-bill-types";

export type SplitByItemSelection = {
  cart_item_id: string;
  pay_qty: number;
};

export function computeSplitByItemLines(
  lines: OpenBillLine[],
  selections: SplitByItemSelection[],
): { payingLines: OpenBillLine[]; remainingLines: OpenBillLine[]; paySubtotal: number } {
  const selMap = new Map(selections.map((s) => [s.cart_item_id, Math.max(0, Math.floor(s.pay_qty))]));
  const payingLines: OpenBillLine[] = [];
  const remainingLines: OpenBillLine[] = [];

  for (const line of lines) {
    const totalQty = Number(line.quantity) || 0;
    const alreadyPaid = Number(line.paid_qty) || 0;
    const unpaidQty = Math.max(0, totalQty - alreadyPaid);
    const wantPay = Math.min(unpaidQty, selMap.get(line.cart_item_id) || 0);
    if (wantPay > 0) {
      payingLines.push({ ...line, quantity: wantPay, paid_qty: 0 });
    }
    const left = unpaidQty - wantPay;
    if (left > 0) {
      remainingLines.push({
        ...line,
        quantity: left + alreadyPaid,
        paid_qty: alreadyPaid,
      });
    } else if (alreadyPaid > 0) {
      remainingLines.push({ ...line, paid_qty: alreadyPaid });
    }
  }

  return {
    payingLines,
    remainingLines: remainingLines.filter((l) => {
      const paid = Number(l.paid_qty) || 0;
      return (Number(l.quantity) || 0) > paid;
    }),
    paySubtotal: openBillLinesSubtotal(payingLines),
  };
}

export function computeEqualSplitAmounts(total: number, parts: number): number[] {
  const n = Math.max(1, Math.floor(parts));
  const roundedTotal = Math.round(total);
  const base = Math.floor(roundedTotal / n);
  const amounts = Array(n).fill(base);
  let remainder = roundedTotal - base * n;
  for (let i = 0; i < n && remainder > 0; i++) {
    amounts[i] += 1;
    remainder -= 1;
  }
  return amounts;
}

export function computeCustomSplitRemaining(
  billTotal: number,
  payments: number[],
): { paidSum: number; remaining: number } {
  const paidSum = payments.reduce((a, b) => a + Math.round(Number(b) || 0), 0);
  return { paidSum, remaining: Math.max(0, Math.round(billTotal) - paidSum) };
}

/** BOM should run once per open-bill settlement group (first split payment with stock impact). */
export function shouldDeductBomForSplitPayment(params: {
  splitMode: "item" | "amount";
  splitIndex: number;
  priorBomDeductedInGroup: boolean;
}): boolean {
  if (params.splitMode === "item") return true;
  if (params.priorBomDeductedInGroup) return false;
  return params.splitIndex <= 1;
}

export function splitReceiptLabel(index: number, totalParts: number): string {
  return `Split ${index}/${totalParts}`;
}

export function splitByItemPaymentResult(
  lines: OpenBillLine[],
  selections: SplitByItemSelection[],
) {
  return computeSplitByItemLines(lines, selections);
}

export function openBillItemsAllPaid(items: OpenBillLine[]): boolean {
  if (items.length === 0) return true;
  return items.every(
    (l) => (Number(l.paid_qty) || 0) >= (Number(l.quantity) || 0),
  );
}

