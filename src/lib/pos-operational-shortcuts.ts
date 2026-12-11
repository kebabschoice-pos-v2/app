export type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

export const POS_SOLD_OUT_STORAGE_PREFIX = "kebabschoicepos_sold_out_today_";
export const POS_QUICK_CASH_DENOMINATIONS = [
  { label: "10rb", amount: 10_000 },
  { label: "20rb", amount: 20_000 },
  { label: "50rb", amount: 50_000 },
  { label: "100rb", amount: 100_000 },
] as const;

export function getWibDateKey(value: string | Date): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function getSoldOutStorageKey(outletId: string | null | undefined): string {
  return `${POS_SOLD_OUT_STORAGE_PREFIX}${outletId || "all"}`;
}

export function readSoldOutProductIds(
  storage: KeyValueStorage | null | undefined,
  storageKey: string,
  todayWib: string,
): Set<string> {
  try {
    const saved = JSON.parse(storage?.getItem(storageKey) || "null") as {
      date?: string;
      productIds?: unknown;
    } | null;
    if (saved?.date !== todayWib || !Array.isArray(saved.productIds)) return new Set();
    return new Set(saved.productIds.filter((id): id is string => typeof id === "string" && id.length > 0));
  } catch {
    return new Set();
  }
}

export function writeSoldOutProductIds(
  storage: KeyValueStorage | null | undefined,
  storageKey: string,
  todayWib: string,
  productIds: Iterable<string>,
): void {
  try {
    storage?.setItem(
      storageKey,
      JSON.stringify({ date: todayWib, productIds: Array.from(new Set(productIds)) }),
    );
  } catch {
    // Keep the toggle usable for the current POS session when storage is unavailable.
  }
}

export function getQuickCashShortcuts(total: number) {
  const safeTotal = Math.max(0, Math.round(Number(total) || 0));
  return [
    { label: "Uang Pas", amount: safeTotal, exact: true, disabled: false },
    ...POS_QUICK_CASH_DENOMINATIONS.map(({ label, amount }) => ({
      label,
      amount,
      exact: false,
      disabled: amount < safeTotal,
    })),
  ];
}

export function getTopSellingProductIds(
  products: Array<{ id: string; name: string }>,
  orderItems: Array<{ order_id?: string | null; product_id?: string | null; name?: string | null; quantity?: number }>,
  orders: Array<{ id: string; status?: string; created_at?: string | null; paid_at?: string | null; outlet_id?: string | null }>,
  todayWib: string,
  outletId?: string | null,
): string[] {
  const productIds = new Set(products.map((product) => product.id));
  const eligibleOrderIds = new Set(
    orders
      .filter(
        (order) =>
          order.status === "paid" &&
          getWibDateKey(order.paid_at || order.created_at || "") === todayWib &&
          (!outletId || order.outlet_id === outletId),
      )
      .map((order) => order.id),
  );
  const productByName = new Map(products.map((product) => [product.name.trim().toLocaleLowerCase(), product.id]));
  const quantities = new Map<string, number>();

  for (const item of orderItems) {
    if (!item.order_id || !eligibleOrderIds.has(item.order_id)) continue;
    const productId =
      (item.product_id && productIds.has(item.product_id) ? item.product_id : null) ||
      productByName.get(String(item.name || "").trim().toLocaleLowerCase());
    if (!productId) continue;
    const quantity = Number(item.quantity) || 0;
    if (quantity > 0) quantities.set(productId, (quantities.get(productId) || 0) + quantity);
  }

  return products
    .map((product, index) => ({ id: product.id, quantity: quantities.get(product.id) || 0, index }))
    .filter((product) => product.quantity > 0)
    .sort((left, right) => right.quantity - left.quantity || left.index - right.index)
    .map((product) => product.id);
}

export function formatWaitingDuration(createdAt: string, now = Date.now()): string {
  const createdAtMs = new Date(createdAt).getTime();
  const minutes = Number.isFinite(createdAtMs) ? Math.floor(Math.max(0, now - createdAtMs) / 60_000) : 0;
  return `Menunggu ${minutes} mnt`;
}