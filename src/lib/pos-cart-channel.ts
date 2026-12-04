import {
  resolveChannelUnitPrice,
  resolveStandardUnitPrice,
} from "@/lib/channel-pricing";

export type CartChannelLine = {
  price: number;
  unit_price?: number;
  base_price?: number;
  promo_price?: number | null;
  channel_prices?: Record<string, number> | null;
};

function productSlice(line: CartChannelLine) {
  return {
    price: Number(line.base_price ?? line.price) || 0,
    promo_price: line.promo_price,
    channel_prices: line.channel_prices ?? {},
  };
}

/** Pertahankan delta varian/addon saat ganti channel order. */
export function repriceCartLineForOrderChannel(
  line: CartChannelLine,
  channel: string | null | undefined,
): number {
  const slice = productSlice(line);
  const standardBase = resolveStandardUnitPrice(slice);
  const channelBase = resolveChannelUnitPrice(slice, channel);
  const currentUnit = Number(line.unit_price ?? line.price) || 0;
  const extras = currentUnit - standardBase;
  return Math.max(0, Math.round(channelBase + extras));
}

export function resolveCatalogBaseForOrderChannel(
  line: CartChannelLine,
  channel: string | null | undefined,
): number {
  return resolveChannelUnitPrice(productSlice(line), channel);
}
