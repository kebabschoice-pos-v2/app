export type ClosedShiftCashRow = {
  id: string;
  outlet_id?: string | null;
  cashier_name?: string | null;
  ending_cash?: number | string | null;
  actual_ending_cash?: number | string | null;
  expected_ending_cash?: number | string | null;
  end_time?: string | null;
};

export const OWNER_CASH_VARIANCE_ALERT_RP = 5000;

/** Physical count at close-shift; falls back to legacy ending_cash when unset. */
export function resolveShiftPhysicalEndingCash(
  row: Pick<ClosedShiftCashRow, "actual_ending_cash" | "ending_cash">,
): number | null {
  const actual = row.actual_ending_cash;
  if (actual !== null && actual !== undefined && actual !== "") {
    const n = Number(actual);
    return Number.isFinite(n) ? n : null;
  }
  const legacy = row.ending_cash;
  if (legacy === null || legacy === undefined || legacy === "") return null;
  const n = Number(legacy);
  return Number.isFinite(n) ? n : null;
}

export type CashVarianceShiftAlert = {
  id: string;
  outlet_id: string | null;
  cashier_name: string;
  variance: number;
  end_time: string | null;
};

export function mapCashVarianceShiftAlert(
  s: ClosedShiftCashRow,
  thresholdRp = OWNER_CASH_VARIANCE_ALERT_RP,
): CashVarianceShiftAlert | null {
  const ending = resolveShiftPhysicalEndingCash(s);
  const expected = Number(s.expected_ending_cash);
  if (ending === null || !Number.isFinite(expected)) return null;
  const variance = ending - expected;
  if (Math.abs(variance) <= thresholdRp) return null;
  return {
    id: s.id,
    outlet_id: s.outlet_id ?? null,
    cashier_name: String(s.cashier_name || "Kasir"),
    variance,
    end_time: s.end_time ?? null,
  };
}

