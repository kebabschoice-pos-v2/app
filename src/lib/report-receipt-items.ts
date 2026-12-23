/**
 * Resolve sales_order_items-shaped rows for reprint / WA share from Laporan.
 * Order: embedded order.items → snapshot rows → recent_orders localStorage → offline queue → DB.
 */

export type ReportReceiptItemRow = Record<string, unknown>;

function isItemRow(value: unknown): value is ReportReceiptItemRow {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function collectEmbeddedOrderItemRows(order: Record<string, unknown>): ReportReceiptItemRow[] {
  const rows: ReportReceiptItemRow[] = [];
  for (const key of ["items", "order_items"] as const) {
    const list = order[key];
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (isItemRow(entry)) rows.push(entry);
    }
  }
  return rows;
}

export function filterSnapshotItemsForOrder(snapshotItems: unknown[], orderId: string): unknown[] {
  if (!orderId || !Array.isArray(snapshotItems)) return [];
  return snapshotItems.filter((it: any) => it && it.order_id === orderId);
}

export function mapOfflinePayloadToItemRows(items: unknown[]): ReportReceiptItemRow[] {
  return items
    .filter(isItemRow)
    .map((row) => {
      const selected = (row.selected_options as Record<string, unknown>) || {};
      const options =
        selected && typeof selected === "object"
          ? selected
          : {
              modifiers: row.selected_modifiers,
              addons: row.selected_addons,
              variant_groups: row.selected_variant_groups,
              options: row.selected_options,
              unit_base_price: row.unit_base_price,
              notes: row.notes,
            };
      return {
        ...row,
        name: row.name ?? row.product_name,
        unit_price: row.unit_price ?? row.price,
        selected_options: options,
      };
    });
}

export function readRecentOrderItemsFromLocalStorage(
  orderNumber: string,
  outletRecentKey?: string | null,
): ReportReceiptItemRow[] {
  if (!orderNumber || typeof localStorage === "undefined") return [];
  const keys = [
    outletRecentKey,
    "kebabschoicepos_recent_orders",
  ].filter((k): k is string => Boolean(k));
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;
      const match = list.find(
        (o: any) => String(o?.order_number || "") === String(orderNumber),
      );
      if (match) {
        const embedded = collectEmbeddedOrderItemRows(match as Record<string, unknown>);
        if (embedded.length > 0) return embedded;
      }
    } catch {
      // ignore corrupt cache
    }
  }
  return [];
}

export interface ResolveSalesOrderItemRowsInput {
  order: Record<string, unknown>;
  orderId?: string;
  orderNumber?: string;
  snapshotOrderItems?: unknown[];
  outletRecentStorageKey?: string | null;
  getPendingTransactions?: () => Promise<
    Array<{
      order_number?: string;
      items?: unknown[];
      raw_order_items_payload?: unknown[];
    }>
  >;
  fetchDbItems?: (orderId: string) => Promise<unknown[] | null>;
}

export async function resolveSalesOrderItemRowsForReceipt(
  input: ResolveSalesOrderItemRowsInput,
): Promise<ReportReceiptItemRow[]> {
  const orderId = input.orderId || String(input.order.id || "");
  const orderNumber = input.orderNumber || String(input.order.order_number || "");

  const embedded = collectEmbeddedOrderItemRows(input.order);
  if (embedded.length > 0) return embedded;

  const fromSnapshot = filterSnapshotItemsForOrder(input.snapshotOrderItems || [], orderId);
  if (fromSnapshot.length > 0) return fromSnapshot as ReportReceiptItemRow[];

  const fromLocal = readRecentOrderItemsFromLocalStorage(
    orderNumber,
    input.outletRecentStorageKey,
  );
  if (fromLocal.length > 0) return fromLocal;

  if (input.getPendingTransactions) {
    try {
      const pending = await input.getPendingTransactions();
      const match = pending.find((tx) => String(tx.order_number || "") === orderNumber);
      if (match?.raw_order_items_payload && match.raw_order_items_payload.length > 0) {
        return mapOfflinePayloadToItemRows(match.raw_order_items_payload);
      }
      if (match?.items && match.items.length > 0) {
        return mapOfflinePayloadToItemRows(match.items);
      }
    } catch {
      // queue unreadable — fall through
    }
  }

  if (orderId && input.fetchDbItems) {
    try {
      const dbRows = await input.fetchDbItems(orderId);
      if (dbRows && dbRows.length > 0) return dbRows as ReportReceiptItemRow[];
    } catch {
      // offline / RLS — fall through
    }
  }

  return [];
}