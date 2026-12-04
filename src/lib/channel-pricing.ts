import type { OjolCommissionConfig } from "@/lib/outlet-operational-config";

export type OjolChannel = "gofood" | "grabfood" | "shopeefood";

export const OJOL_CHANNELS: OjolChannel[] = ["gofood", "grabfood", "shopeefood"];

export function isOjolChannel(channel: string | null | undefined): channel is OjolChannel {
  const c = String(channel || "").toLowerCase();
  return (OJOL_CHANNELS as string[]).includes(c);
}

export function parseChannelPrices(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) out[k.toLowerCase()] = Math.round(n);
  }
  return out;
}

export type PriceableMenuItem = {
  price: number;
  promo_price?: number | null;
  channel_prices?: Record<string, number> | null;
};

/** Harga normal / promo menu (bukan channel). */
export function resolveStandardUnitPrice(item: PriceableMenuItem): number {
  const base = Number(item.price) || 0;
  const promo = item.promo_price != null ? Number(item.promo_price) : null;
  if (promo != null && promo > 0 && promo < base) return promo;
  return base;
}

/**
 * Saat channel GoFood/GrabFood/ShopeeFood dipilih, gunakan harga khusus bila ada; fallback harga normal/promo.
 */
export function resolveChannelUnitPrice(
  item: PriceableMenuItem,
  channel: string | null | undefined,
): number {
  const standard = resolveStandardUnitPrice(item);
  if (!isOjolChannel(channel)) return standard;
  const prices = parseChannelPrices(item.channel_prices ?? {});
  const ch = channel.toLowerCase();
  const channelPrice = prices[ch];
  if (channelPrice != null && channelPrice > 0) return channelPrice;
  return standard;
}

export function resolveOjolCommissionRatePercent(
  channel: string | null | undefined,
  config: OjolCommissionConfig,
): number {
  if (!isOjolChannel(channel)) return 0;
  const key = channel.toLowerCase() as OjolChannel;
  const n = Number(config[key]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100, Math.round(n * 100) / 100);
}

export function computeOjolCommission(
  orderTotal: number,
  channel: string | null | undefined,
  config: OjolCommissionConfig,
): { platform_commission_rate: number; platform_commission_amount: number } {
  const total = Math.max(0, Number(orderTotal) || 0);
  const rate = resolveOjolCommissionRatePercent(channel, config);
  if (rate <= 0 || total <= 0) {
    return { platform_commission_rate: 0, platform_commission_amount: 0 };
  }
  const amount = Math.round((total * rate) / 100);
  return {
    platform_commission_rate: rate,
    platform_commission_amount: amount,
  };
}

export function computeNetRevenueAfterOjolCommission(
  grossRevenue: number,
  commissionAmount: number,
): number {
  return Math.max(0, Math.round((Number(grossRevenue) || 0) - (Number(commissionAmount) || 0)));
}

export function resolveOrderPlatformCommissionAmount(order: unknown): number {
  if (!order || typeof order !== "object") return 0;
  const o = order as Record<string, unknown>;
  const direct = Number(o.platform_commission_amount);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
  const meta = o.metadata;
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    const m = Number((meta as Record<string, unknown>).platform_commission_amount);
    if (Number.isFinite(m) && m > 0) return Math.round(m);
  }
  return 0;
}
