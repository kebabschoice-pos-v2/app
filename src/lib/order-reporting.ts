export interface ReportOrderItemTaxMeta {
  tax_amount?: number | string | null;
  taxAmount?: number | string | null;
  pajak?: number | string | null;
  tax_rate?: number | string | null;
  taxRate?: number | string | null;
}

/**
 * Bentuk minimal baris `sales_order_items` yang dibutuhkan laporan.
 * Schema live tidak punya kolom `tax_amount` di `sales_orders`; PB1 disimpan per item
 * di `selected_options.order_meta.tax_amount` (nilai pajak total order diulang di tiap baris).
 */
export interface ReportOrderItemLike extends ReportOrderItemTaxMeta {
  order_id?: string | null;
  selected_options?: {
    order_meta?: ReportOrderItemTaxMeta | null;
    order_metadata?: ReportOrderItemTaxMeta | null;
    tax_amount?: number | string | null;
  } | null;
  metadata?: ReportOrderItemTaxMeta | null;
  order_meta?: ReportOrderItemTaxMeta | null;
  order_metadata?: ReportOrderItemTaxMeta | null;
  tax?: number | string | null;
}

export interface ReportOrderLike {
  id?: string | null;
  outlet_id?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
  status?: string | null;
  total?: number | string | null;
  total_amount?: number | string | null;
  final_amount?: number | string | null;
  subtotal?: number | string | null;
  tax_amount?: number | string | null;
  tax?: number | string | null;
  items?: ReadonlyArray<ReportOrderItemLike | null | undefined> | null;
  order_items?: ReadonlyArray<ReportOrderItemLike | null | undefined> | null;
  metadata?: {
    tax_amount?: number | string | null;
    tax_rate?: number | string | null;
    taxAmount?: number | string | null;
    pajak?: number | string | null;
  } | null;
  order_meta?: {
    tax_amount?: number | string | null;
    tax_rate?: number | string | null;
    taxAmount?: number | string | null;
    pajak?: number | string | null;
  } | null;
  order_metadata?: {
    tax_amount?: number | string | null;
    tax_rate?: number | string | null;
    taxAmount?: number | string | null;
    pajak?: number | string | null;
  } | null;
  order_number?: string | null;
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

function firstPositiveNumber(...values: unknown[]): number {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function getOrderItemBlobs(order: ReportOrderLike): Array<ReportOrderItemLike> {
  const items: Array<ReportOrderItemLike> = [];
  for (const list of [order.items, order.order_items]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && typeof item === "object") items.push(item);
    }
  }
  return items;
}

/**
 * PB1 dari baris `sales_order_items`. POS menyalin nominal pajak SELURUH order ke
 * `selected_options.order_meta.tax_amount` milik tiap item, sehingga multi-item tidak boleh
 * dijumlahkan (akan berlipat). Nilai positif terbesar dipakai sebagai pajak order.
 */
function getOrderItemsTaxInfo(order: ReportOrderLike): { tax: number; rate: number } {
  let tax = 0;
  let rate = 0;
  for (const item of getOrderItemBlobs(order)) {
    const selected = item.selected_options;
    const metaBlob =
      selected?.order_meta ||
      selected?.order_metadata ||
      item.order_meta ||
      item.order_metadata ||
      item.metadata;
    const itemTax = firstPositiveNumber(
      metaBlob?.tax_amount,
      metaBlob?.taxAmount,
      metaBlob?.pajak,
      selected?.tax_amount,
      item.tax_amount,
      item.tax,
    );
    if (itemTax > tax) tax = itemTax;
    const itemRate = firstPositiveNumber(
      metaBlob?.tax_rate,
      metaBlob?.taxRate,
      (selected as ReportOrderItemTaxMeta | null | undefined)?.tax_rate,
      (selected as { taxRate?: number | string | null } | null | undefined)?.taxRate,
    );
    if (itemRate > rate) rate = itemRate;
  }
  return { tax, rate };
}

/** PB1 / pajak per transaksi (bisa 0 bila tidak dikenakan). */
export function getReportOrderTaxAmount(order: ReportOrderLike): number {
  const extended = order as ReportOrderLike;
  const itemInfo = getOrderItemsTaxInfo(extended);
  const metaBlobs = [
    extended.metadata,
    extended.order_meta,
    extended.order_metadata,
  ] as Array<ReportOrderItemTaxMeta | null | undefined>;

  const explicit = firstPositiveNumber(
    extended.tax_amount,
    ...metaBlobs.flatMap((blob) => [blob?.tax_amount, blob?.taxAmount, blob?.pajak]),
    itemInfo.tax,
    extended.tax,
  );
  if (explicit > 0) return explicit;

  const rate = firstPositiveNumber(
    ...metaBlobs.flatMap((blob) => [blob?.tax_rate, blob?.taxRate]),
    itemInfo.rate,
  );
  if (rate > 0) {
    const gross = getReportOrderAmount(order);
    if (gross > 0) return Math.round((gross * rate) / (100 + rate));
  }
  return 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Gabungkan metadata order dari outlets.settings, cache POS, item order, dan baris order.
 * Untuk kunci order yang sama, field digabung (bukan ditimpa seluruhnya) agar `outlet_id`
 * dari sumber lama tidak hilang hanya karena sumber baru membawa `tax_amount`.
 */
export function mergeReportOrderMetadataMaps(
  ...sources: Array<Record<string, unknown> | null | undefined>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    for (const [key, value] of Object.entries(src)) {
      if (value === undefined || value === null) continue;
      if (isPlainObject(value) && isPlainObject(merged[key])) {
        merged[key] = { ...(merged[key] as Record<string, unknown>), ...value };
      } else {
        merged[key] = value;
      }
    }
  }
  return merged;
}

/**
 * Bangun peta metadata order (`order_id` → objek `order_meta`) dari baris `sales_order_items`.
 * Sumber PB1 utama di schema live: `selected_options.order_meta.tax_amount`.
 * Nilai pajak identik disalin ke setiap item dalam satu order, jadi dipakai nilai maksimum,
 * BUKAN penjumlahan.
 */
export function buildOrderMetadataFromItemRows(
  rows: ReadonlyArray<(ReportOrderItemLike & { order_id?: string | null }) | null | undefined> | null | undefined,
): Record<string, Record<string, unknown>> {
  const map: Record<string, Record<string, unknown>> = {};
  for (const it of rows || []) {
    const orderId = it?.order_id ? String(it.order_id) : "";
    if (!orderId) continue;
    const selected = it?.selected_options;
    const om =
      selected?.order_meta ||
      selected?.order_metadata ||
      it?.order_meta ||
      it?.order_metadata ||
      it?.metadata;
    if (!om || typeof om !== "object") continue;
    const prev = map[orderId] || {};
    const next: Record<string, unknown> = { ...prev };
    for (const [k, v] of Object.entries(om as Record<string, unknown>)) {
      if (v === undefined || v === null) continue;
      if (k === "tax_amount" || k === "taxAmount" || k === "pajak") {
        next[k] = Math.max(Number(prev[k] || 0), Number(v) || 0);
      } else if (next[k] === undefined) {
        next[k] = v;
      }
    }
    map[orderId] = next;
  }
  return map;
}

export function enrichReportOrderWithMergedMetadata(
  ord: ReportOrderLike & { id?: string },
  metaByKey: Record<string, unknown>,
): ReportOrderLike & { id?: string } {
  const idKey = ord.id ? String(ord.id) : "";
  const refKey =
    ord.order_number && String(ord.order_number).trim()
      ? String(ord.order_number).trim()
      : "";
  // order_number ONLY as a reference key when it carries its own WIB/date
  // (dated DB code) or an outlet-scoped key — never a bare short #PJ-001 which
  // can collide across dates and leak another date's customer_name into an
  // empty-customer transaction. Primary lookup is the transaction id (UUID).
  const datedRefKey =
    refKey && /^#?[A-Z]{2}-\d{8}-\d{3,}(?:-[A-Z0-9]{2,8})?(?:\s+Split\s+\d+\/\d+)?$/i.test(refKey)
      ? refKey
      : "";
  const scopedRefKey = datedRefKey && ord.outlet_id ? `${ord.outlet_id}|${datedRefKey}` : "";
  const metaById = idKey ? (metaByKey[idKey] as Record<string, unknown>) : undefined;
  const meta = mergeReportOrderMetadataMaps(
    metaById,
    scopedRefKey ? (metaByKey[scopedRefKey] as Record<string, unknown>) : undefined,
    datedRefKey ? (metaByKey[datedRefKey] as Record<string, unknown>) : undefined,
    (ord.order_metadata as Record<string, unknown>) || undefined,
    (ord.order_meta as Record<string, unknown>) || undefined,
    (ord.metadata as Record<string, unknown>) || undefined,
  );
  if (Object.keys(meta).length === 0) return ord;

  const merged: ReportOrderLike & { id?: string } = { ...ord };
  const taxAmt = getReportOrderTaxAmount({ ...merged, order_meta: meta, order_metadata: meta });
  if (taxAmt > 0) {
    merged.tax_amount = taxAmt;
    merged.order_meta = { ...(merged.order_meta || {}), ...meta, tax_amount: taxAmt };
    merged.metadata = { ...(merged.metadata || {}), tax_amount: taxAmt };
  } else {
    merged.order_meta = { ...(merged.order_meta || {}), ...meta };
  }
  return merged;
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