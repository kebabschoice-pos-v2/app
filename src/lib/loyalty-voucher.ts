export type LoyaltyConfig = {
  earn_per_amount: number;
  points_per_unit: number;
  redeem_point_value: number;
  min_redeem_points: number;
};

export const DEFAULT_LOYALTY_CONFIG: LoyaltyConfig = {
  earn_per_amount: 10000,
  points_per_unit: 1,
  redeem_point_value: 500,
  min_redeem_points: 10,
};

export type VoucherRecord = {
  id?: string;
  business_id?: string;
  outlet_id?: string | null;
  code: string;
  name: string;
  discount_type: "percent" | "fixed";
  discount_value: number;
  min_order_amount?: number;
  max_discount_amount?: number | null;
  valid_from?: string | null;
  valid_until?: string | null;
  usage_limit?: number | null;
  used_count?: number;
  is_active?: boolean;
};

export type VoucherValidationResult =
  | { ok: true; discountAmount: number; voucher: VoucherRecord }
  | { ok: false; code: string; message: string };

export function normalizeVoucherCode(code: string): string {
  return code.trim().toUpperCase();
}

function parseTs(value?: string | null): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

export function validateVoucherForOrder(
  voucher: VoucherRecord | null | undefined,
  params: {
    subtotalAfterManualDiscount: number;
    outletId?: string | null;
    now?: Date;
  },
): VoucherValidationResult {
  if (!voucher || !voucher.code) {
    return { ok: false, code: "NOT_FOUND", message: "Kode voucher tidak ditemukan" };
  }
  if (voucher.is_active === false) {
    return { ok: false, code: "INACTIVE", message: "Voucher tidak aktif" };
  }
  const now = params.now ?? new Date();
  const from = parseTs(voucher.valid_from);
  const until = parseTs(voucher.valid_until);
  if (from !== null && now.getTime() < from) {
    return { ok: false, code: "NOT_YET", message: "Voucher belum berlaku" };
  }
  if (until !== null && now.getTime() >= until) {
    return { ok: false, code: "EXPIRED", message: "Voucher sudah kadaluarsa" };
  }
  if (voucher.outlet_id && voucher.outlet_id !== (params.outletId ?? null)) {
    return { ok: false, code: "OUTLET", message: "Voucher tidak berlaku di cabang ini" };
  }
  const limit = voucher.usage_limit;
  const used = voucher.used_count ?? 0;
  if (limit != null && used >= limit) {
    return { ok: false, code: "QUOTA", message: "Kuota voucher habis" };
  }
  const minOrder = Number(voucher.min_order_amount) || 0;
  const base = Math.max(0, params.subtotalAfterManualDiscount);
  if (base < minOrder) {
    return {
      ok: false,
      code: "MIN_ORDER",
      message: `Minimal belanja Rp ${minOrder.toLocaleString("id-ID")}`,
    };
  }
  const discountAmount = computeVoucherDiscountAmount(voucher, base);
  if (discountAmount <= 0) {
    return { ok: false, code: "ZERO", message: "Voucher tidak memberi potongan" };
  }
  return { ok: true, discountAmount, voucher };
}

export function computeVoucherDiscountAmount(
  voucher: Pick<VoucherRecord, "discount_type" | "discount_value" | "max_discount_amount">,
  subtotalAfterManualDiscount: number,
): number {
  const base = Math.max(0, subtotalAfterManualDiscount);
  const val = Number(voucher.discount_value) || 0;
  let raw = 0;
  if (voucher.discount_type === "percent") {
    raw = (base * val) / 100;
    const cap = voucher.max_discount_amount;
    if (cap != null) {
      raw = Math.min(raw, Math.max(0, Number(cap) || 0));
    }
  } else {
    raw = val;
  }
  return Math.min(base, Math.max(0, Math.round(raw)));
}

export type RedeemPointsResult =
  | { ok: true; pointsUsed: number; discountAmount: number }
  | { ok: false; code: string; message: string };

export function computeLoyaltyRedemption(
  config: LoyaltyConfig,
  params: {
    customerPoints: number;
    pointsToRedeem: number;
    payableBeforeLoyalty: number;
  },
): RedeemPointsResult {
  const minPts = Math.max(0, Math.floor(config.min_redeem_points) || 0);
  const balance = Math.max(0, Math.floor(params.customerPoints) || 0);
  const requested = Math.max(0, Math.floor(params.pointsToRedeem) || 0);
  const payable = Math.max(0, params.payableBeforeLoyalty);
  if (requested < minPts) {
    return {
      ok: false,
      code: "MIN_POINTS",
      message: `Minimal tukar ${minPts} poin`,
    };
  }
  if (balance < requested) {
    return { ok: false, code: "BALANCE", message: "Saldo poin tidak mencukupi" };
  }
  const pointValue = Math.max(1, Number(config.redeem_point_value) || 500);
  const discountFromPoints = requested * pointValue;
  const discountAmount = Math.min(payable, discountFromPoints);
  if (discountAmount <= 0) {
    return { ok: false, code: "ZERO", message: "Tidak ada tagihan untuk ditukar" };
  }
  const pointsUsed = Math.ceil(discountAmount / pointValue);
  return { ok: true, pointsUsed, discountAmount };
}

export function computePointsEarned(config: LoyaltyConfig, netPaidForEarning: number): number {
  const earnPer = Math.max(1, Number(config.earn_per_amount) || 10000);
  const perUnit = Math.max(0, Number(config.points_per_unit) || 1);
  const net = Math.max(0, netPaidForEarning);
  return Math.floor(net / earnPer) * perUnit;
}

export type LoyaltyCheckoutResult = {
  pointsUsed: number;
  discountAmount: number;
  pointsEarned: number;
  newBalance: number;
};

export function computeLoyaltyCheckout(
  config: LoyaltyConfig,
  params: {
    customerPoints: number;
    pointsToRedeem: number;
    payableBeforeLoyalty: number;
    netPaidAfterDiscount: number;
  },
): LoyaltyCheckoutResult {
  const requested = Math.max(0, Math.floor(params.pointsToRedeem) || 0);
  const redemption =
    requested > 0
      ? computeLoyaltyRedemption(config, {
          customerPoints: params.customerPoints,
          pointsToRedeem: requested,
          payableBeforeLoyalty: params.payableBeforeLoyalty,
        })
      : null;
  const pointsUsed = redemption?.ok ? redemption.pointsUsed : 0;
  const discountAmount = redemption?.ok ? redemption.discountAmount : 0;
  const startingBalance = Math.max(0, Math.floor(params.customerPoints) || 0);
  const pointsEarned = computePointsEarned(config, params.netPaidAfterDiscount);

  return {
    pointsUsed,
    discountAmount,
    pointsEarned,
    newBalance: Math.max(0, startingBalance - pointsUsed + pointsEarned),
  };
}

export function parseLoyaltyConfig(raw: unknown): LoyaltyConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_LOYALTY_CONFIG };
  const o = raw as Record<string, unknown>;
  return {
    earn_per_amount: Number(o.earn_per_amount) || DEFAULT_LOYALTY_CONFIG.earn_per_amount,
    points_per_unit: Number(o.points_per_unit) || DEFAULT_LOYALTY_CONFIG.points_per_unit,
    redeem_point_value:
      Number(o.redeem_point_value) || DEFAULT_LOYALTY_CONFIG.redeem_point_value,
    min_redeem_points:
      Number(o.min_redeem_points) || DEFAULT_LOYALTY_CONFIG.min_redeem_points,
  };
}
