/**
 * Pure helpers for operational expense pockets (per-outlet isolation + cap math).
 */

export type OpPocketLike = {
  id: string;
  outlet_id?: string;
  outlet_name?: string;
  name: string;
  category?: string;
  target_monthly?: number;
  daily_allocation: number;
  days_collected?: number;
  accumulated_balance?: number;
  last_paid_date?: string;
  total_paid?: number;
  manual_stash?: number;
  manualTopUpAmount?: number;
  /** ISO date (YYYY-MM-DD) when daily bulk stash was last applied — prevents double stash same day */
  last_daily_stash_date?: string;
};

export type ComputedOpPocket = OpPocketLike & {
  daily_allocation: number;
  effective_days: number;
  target_allocation: number;
  allocated_amount: number;
  accumulated_balance: number;
  cap_applied?: boolean;
};

export function normalizeOutletId(outletId?: string | null): string {
  const raw = String(outletId ?? "").trim();
  if (!raw || raw === "default") return "all";
  return raw;
}

/** Match pocket by id AND outlet — prevents cross-branch updates when ids collide (e.g. op-listrik). */
export function matchOpPocket(p: OpPocketLike, target: OpPocketLike): boolean {
  if (p.id !== target.id) return false;
  const pOut = normalizeOutletId(p.outlet_id);
  const tOut = normalizeOutletId(target.outlet_id);
  if (pOut === tOut) return true;
  // Legacy rows without outlet_id: only match when target also lacks outlet
  if (!p.outlet_id && !target.outlet_id) return true;
  return false;
}

export function getManualTopUp(op: OpPocketLike): number {
  return Math.round(Number(op.manualTopUpAmount ?? op.manual_stash ?? 0));
}

export function getPaidAmount(op: OpPocketLike): number {
  return Math.round(Number(op.total_paid ?? 0));
}

function getJakartaDateKey(timestamp: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(timestamp)) return timestamp;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function getOperationalDaysForOutlet(
  orders: Array<{ outlet_id?: string; created_at?: string; paid_at?: string }>,
  outletId: string,
): number {
  const normOutlet = normalizeOutletId(outletId);
  const dates = new Set<string>();
  for (const ord of orders) {
    if (!ord) continue;
    const ordOut = normalizeOutletId(ord.outlet_id);
    if (normOutlet !== "all" && ordOut !== normOutlet) continue;
    const ts = ord.paid_at || ord.created_at;
    if (ts && typeof ts === "string") {
      const dateKey = getJakartaDateKey(ts);
      if (dateKey) dates.add(dateKey);
    }
  }
  return dates.size;
}

export function buildOperationalDaysByOutlet(
  orders: Array<{ outlet_id?: string; created_at?: string; paid_at?: string }>,
  outletIds: string[],
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const id of outletIds) {
    map[id] = getOperationalDaysForOutlet(orders, id);
  }
  return map;
}

export type ComputeOperationalPocketsInput = {
  pockets: OpPocketLike[];
  /** Per-outlet sales days; fallback globalDays when missing */
  daysByOutlet?: Record<string, number>;
  globalSalesDays?: number;
  netOmzet: number;
  totalBomFromSales: number;
  totalExpenseAndSalaryPaid: number;
  activeOpRatioPct: number;
};

export function computeOperationalPockets(
  input: ComputeOperationalPocketsInput,
): ComputedOpPocket[] {
  const {
    pockets,
    daysByOutlet = {},
    globalSalesDays = 0,
    netOmzet,
    totalBomFromSales,
    totalExpenseAndSalaryPaid,
    activeOpRatioPct,
  } = input;

  const availableCashAfterBomAndExpense = Math.max(
    0,
    netOmzet - totalBomFromSales - totalExpenseAndSalaryPaid,
  );

  const unconstrained = pockets.map((op) => {
    const outKey = normalizeOutletId(op.outlet_id);
    const outletDays =
      outKey !== "all" && daysByOutlet[outKey] != null ? daysByOutlet[outKey] : globalSalesDays;
    const days = Math.max(0, Number(outletDays) || 0);
    const dailyTarget =
      Number(op.daily_allocation) || Math.round((Number(op.target_monthly) || 0) / 30);
    const autoEarned = Math.round(days * dailyTarget);
    const manual = getManualTopUp(op);
    const targetAllocation = Math.max(0, Math.round(autoEarned + manual));
    return {
      ...op,
      daily_allocation: dailyTarget,
      effective_days: days,
      target_allocation: targetAllocation,
    };
  });

  const totalTarget = unconstrained.reduce((sum, op) => sum + op.target_allocation, 0);
  const ratio = Math.min(100, Math.max(0, Number(activeOpRatioPct) || 0));
  const maxOpCap = Math.round(availableCashAfterBomAndExpense * (ratio / 100));
  const availableForOp = Math.min(availableCashAfterBomAndExpense, maxOpCap);
  const capApplied = totalTarget > availableForOp && totalTarget > 0;

  let allocatedSoFar = 0;
  const positiveIndices = unconstrained
    .map((op, idx) => (op.target_allocation > 0 ? idx : -1))
    .filter((idx) => idx >= 0);
  const lastPositiveIdx =
    positiveIndices.length > 0 ? positiveIndices[positiveIndices.length - 1] : -1;

  return unconstrained.map((op, idx) => {
    let allocatedAmount = op.target_allocation;
    if (capApplied) {
      if (idx === lastPositiveIdx) {
        allocatedAmount = Math.max(0, availableForOp - allocatedSoFar);
      } else {
        allocatedAmount = Math.round((op.target_allocation / totalTarget) * availableForOp);
        allocatedSoFar += allocatedAmount;
      }
    }
    return {
      ...op,
      allocated_amount: allocatedAmount,
      accumulated_balance: Math.max(0, allocatedAmount - getPaidAmount(op)),
      cap_applied: capApplied,
    };
  });
}

/** 3-layer waterfall (PB1 excluded): net omzet − HPP − operational = free owner cash before salary/cash-out cards */
export function computeLabaBersihRiilWaterfall(
  netOmzet: number,
  totalBomFromSales: number,
  totalOperationalDeduction: number,
): number {
  return Math.round(netOmzet - totalBomFromSales - totalOperationalDeduction);
}

export function applyManualTopUpToPocket(
  pockets: OpPocketLike[],
  target: OpPocketLike,
  amount: number,
): OpPocketLike[] {
  const add = Math.round(Number(amount) || 0);
  if (add <= 0) return pockets;
  return pockets.map((p) => {
    if (!matchOpPocket(p, target)) return p;
    const prev = getManualTopUp(p);
    return {
      ...p,
      manual_stash: prev + add,
      manualTopUpAmount: prev + add,
    };
  });
}

export type ApplyDailyStashResult = {
  pockets: OpPocketLike[];
  updatedCount: number;
  alreadyStashedToday: boolean;
};

/** One-click daily allocation for all scoped pockets; blocks duplicate stash on the same calendar day. */
export function applyDailyStashToScopedPockets(
  pockets: OpPocketLike[],
  isInScope: (p: OpPocketLike) => boolean,
  todayKey: string,
): ApplyDailyStashResult {
  const scoped = pockets.filter(isInScope);
  if (scoped.length === 0) {
    return { pockets, updatedCount: 0, alreadyStashedToday: false };
  }
  if (scoped.some((p) => p.last_daily_stash_date === todayKey)) {
    return { pockets, updatedCount: 0, alreadyStashedToday: true };
  }
  let updatedCount = 0;
  const next = pockets.map((p) => {
    if (!isInScope(p)) return p;
    const add = Math.round(Number(p.daily_allocation) || 0);
    if (add > 0) updatedCount += 1;
    const prev = getManualTopUp(p);
    return {
      ...p,
      manual_stash: prev + add,
      manualTopUpAmount: prev + add,
      last_daily_stash_date: todayKey,
    };
  });
  return { pockets: next, updatedCount, alreadyStashedToday: false };
}
