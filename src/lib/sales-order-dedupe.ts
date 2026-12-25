/**
 * Merge sales_orders rows that share the same order_number but different ids
 * (local idempotency UUID vs server row after sync / WA finalize).
 */

export type OrderDedupeRow = {
  id?: string;
  order_number?: string | null;
  created_at?: string | null;
};

type LooseRow = Record<string, unknown>;

export function normalizeSalesOrderNumberKey(orderNumber: unknown): string {
  return String(orderNumber || "")
    .trim()
    .toLowerCase();
}

function rowRichness(row: OrderDedupeRow): number {
  const r = row as LooseRow;
  let score = 0;
  if (r.customer_name) score += 2;
  if (r.cashier_name) score += 1;
  if (r.outlet_id) score += 1;
  if (Array.isArray(r.items) && r.items.length > 0) score += 2;
  if (r.paid_at) score += 1;
  return score;
}

/** When two rows collide, keep the server/canonical id when ids differ. */
export function mergeSalesOrderRows<T extends OrderDedupeRow>(primary: T, secondary: T): T {
  const a = primary as LooseRow;
  const b = secondary as LooseRow;
  const merged: LooseRow = { ...b, ...a };
  // Fill fields the primary row is missing (e.g. local items / customer name).
  for (const key of Object.keys(b)) {
    const value = merged[key];
    if (value === undefined || value === null || value === "") {
      if (b[key] !== undefined && b[key] !== null && b[key] !== "") {
        merged[key] = b[key];
      }
    }
  }
  if (
    (!Array.isArray(merged.items) || merged.items.length === 0) &&
    Array.isArray(b.items) &&
    b.items.length > 0
  ) {
    merged.items = b.items;
  }
  const idA = String(a.id || "");
  const idB = String(b.id || "");
  if (idA && idB && idA !== idB) {
    // Prefer the id that is not the client idempotency key when only one matches.
    const aIsClient = a.id === a.idempotency_key;
    const bIsClient = b.id === b.idempotency_key;
    if (aIsClient && !bIsClient) merged.id = idB;
    else if (bIsClient && !aIsClient) merged.id = idA;
    else {
      merged.id = rowRichness(a) >= rowRichness(b) ? idA : idB;
    }
  }
  return merged as T;
}

/**
 * Deduplicate by order_number (and by id as fallback).
 * Earlier items in the array win on conflicts unless the later row carries the canonical server id.
 */
export function deduplicateSalesOrders<T extends OrderDedupeRow>(items: T[]): T[] {
  const byNumber = new Map<string, T>();
  const byId = new Map<string, T>();
  const noNumber: T[] = [];

  for (const item of items) {
    if (!item) continue;
    const numKey = normalizeSalesOrderNumberKey(item.order_number);
    if (numKey) {
      const existing = byNumber.get(numKey);
      if (!existing) byNumber.set(numKey, item);
      else byNumber.set(numKey, mergeSalesOrderRows(existing, item));
      continue;
    }
    const id = String(item.id || "");
    if (id) {
      if (!byId.has(id)) byId.set(id, item);
    } else {
      noNumber.push(item);
    }
  }

  const merged = [...byNumber.values(), ...byId.values(), ...noNumber];
  const finalById = new Map<string, T>();
  for (const row of merged) {
    const id = String(row.id || "");
    if (!id) {
      finalById.set(`__anon_${finalById.size}`, row);
      continue;
    }
    const prev = finalById.get(id);
    if (!prev) finalById.set(id, row);
    else finalById.set(id, mergeSalesOrderRows(prev, row));
  }
  return Array.from(finalById.values());
}

export function patchRecentOrderCanonicalId(
  orderNumber: string,
  canonicalId: string,
  outletId?: string | null,
): void {
  if (typeof window === "undefined" || !orderNumber || !canonicalId) return;
  const keys = new Set<string>(["kebabschoicepos_recent_orders"]);
  const oid = String(outletId || "").trim();
  if (oid && oid !== "all") keys.add(`kebabschoicepos_recent_orders_${oid}`);
  const norm = normalizeSalesOrderNumberKey(orderNumber);
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;
      let touched = false;
      const updated = list.map((o: OrderDedupeRow) => {
        if (o && normalizeSalesOrderNumberKey(o.order_number) === norm) {
          touched = true;
          return { ...o, id: canonicalId };
        }
        return o;
      });
      if (touched) localStorage.setItem(key, JSON.stringify(updated));
    } catch {
      // ignore corrupt cache
    }
  }
}
