/**
 * Merge sales_orders rows that represent the SAME transaction.
 *
 * A transaction's identity is its primary key (`id` / client idempotency UUID),
 * never `order_number` alone. A sequence number such as #PJ-001 can legitimately
 * repeat across different dates/branches, so any order-number based fallback
 * MUST include the outlet/branch + WIB date + order_number tuple. A row with an
 * empty customer_name must never inherit another date's customer_name.
 */

export type OrderDedupeRow = {
  id?: string;
  order_number?: string | null;
  created_at?: string | null;
  outlet_id?: string | null;
  customer_name?: string | null;
  business_id?: string | null;
  idempotency_key?: string | null;
};

type LooseRow = Record<string, unknown>;

export function normalizeSalesOrderNumberKey(orderNumber: unknown): string {
  return String(orderNumber || "")
    .trim()
    .toLowerCase();
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DATED_ORDER_RE = /^#?([A-Z]{2})-(\d{8})-(\d{3,})(?:-[A-Z0-9]{2,8})?(.*)$/i;

/** WIB date key YYYYMMDD (Asia/Jakarta, UTC+07:00) from any timestamp. */
export function getOrderWibDateKey(input: unknown): string {
  if (input === null || input === undefined || input === "") return "";
  const date = input instanceof Date ? input : new Date(String(input));
  if (!Number.isFinite(date.getTime())) return "";
  const wib = new Date(date.getTime() + WIB_OFFSET_MS);
  return `${wib.getUTCFullYear()}${String(wib.getUTCMonth() + 1).padStart(2, "0")}${String(wib.getUTCDate()).padStart(2, "0")}`;
}

/** Date encoded in a dated DB order number (PJ-20261225-001 → 20261225), else null. */
export function extractOrderDateKey(orderNumber: unknown): string | null {
  const text = String(orderNumber || "").trim().replace(/^#+/, "");
  if (!text) return null;
  const match = DATED_ORDER_RE.exec(text);
  return match ? match[2]! : null;
}

/**
 * Transaction identity key: id / idempotency key first (strongest).
 * Falls back to outlet + WIB date + order_number only when no id is present.
 */
export function getSalesOrderIdentityKey(row: OrderDedupeRow): string {
  const id = String(row.id || "").trim();
  if (id) return `id:${id}`;
  const idempotency = String(row.idempotency_key || "").trim();
  if (idempotency) return `idem:${idempotency}`;
  const num = normalizeSalesOrderNumberKey(row.order_number);
  if (!num) return "";
  const outlet = String(row.outlet_id || row.business_id || "").trim().toLowerCase();
  const dateKey = extractOrderDateKey(row.order_number) || getOrderWibDateKey(row.created_at);
  return `num:${outlet}|${dateKey}|${num}`;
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

/** WIB date context of a row (dated code date first, then created_at). */
function rowDateContext(row: OrderDedupeRow): string {
  return extractOrderDateKey(row.order_number) || getOrderWibDateKey(row.created_at) || "";
}

function sameTransactionContext(a: OrderDedupeRow, b: OrderDedupeRow): boolean {
  const dateA = rowDateContext(a);
  const dateB = rowDateContext(b);
  if (dateA && dateB && dateA !== dateB) return false;
  const outletA = String(a.outlet_id || a.business_id || "").trim();
  const outletB = String(b.outlet_id || b.business_id || "").trim();
  if (outletA && outletB && outletA !== outletB) return false;
  return true;
}

function isLocalIdempotencyRow(row: OrderDedupeRow): boolean {
  const r = row as LooseRow;
  return Boolean(r.id && r.idempotency_key && r.id === r.idempotency_key);
}

/** When two rows collide, keep the server/canonical id when ids differ. */
export function mergeSalesOrderRows<T extends OrderDedupeRow>(primary: T, secondary: T): T {
  const a = primary as LooseRow;
  const b = secondary as LooseRow;
  const merged: LooseRow = { ...b, ...a };
  // Fill fields the primary row is missing (e.g. local items / customer name),
  // but never move a customer name across different dates/branches.
  const allowNameInherit = sameTransactionContext(primary, secondary);
  for (const key of Object.keys(b)) {
    const value = merged[key];
    if (value === undefined || value === null || value === "") {
      if (key === "customer_name" && !allowNameInherit) continue;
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
 * Deduplicate by transaction identity (id first; outlet + WIB date + order_number
 * fallback when id is missing). Rows sharing id are merged. Rows with different
 * ids merge ONLY when they share the exact order_number AND the same WIB date +
 * branch context — e.g. a local idempotency row and the server row created after
 * sync. Two rows that merely share a short #PJ-001 number on different dates
 * stay separate and never exchange customer_name.
 */
export function deduplicateSalesOrders<T extends OrderDedupeRow>(items: T[]): T[] {
  const byId = new Map<string, T>();
  const anonymous: T[] = [];

  for (const item of items) {
    if (!item) continue;
    const id = String(item.id || "").trim();
    if (id) {
      const existing = byId.get(id);
      if (!existing) byId.set(id, item);
      else byId.set(id, mergeSalesOrderRows(existing, item));
    } else {
      anonymous.push(item);
    }
  }

  // Anonymous rows: collapse by outlet + WIB date + order_number (never order_number alone).
  const byScopedNumber = new Map<string, T>();
  const standalone: T[] = [];
  for (const row of anonymous) {
    const num = normalizeSalesOrderNumberKey(row.order_number);
    if (!num) {
      standalone.push(row);
      continue;
    }
    const key = getSalesOrderIdentityKey(row);
    const existing = byScopedNumber.get(key);
    if (!existing) byScopedNumber.set(key, row);
    else byScopedNumber.set(key, mergeSalesOrderRows(existing, row));
  }

  // Group rows with different ids by normalized order_number, then split by
  // WIB date/branch context. Merge only within a same-transaction context.
  const idRows: T[] = Array.from(byId.values());
  const byNumber = new Map<string, T[]>();
  const noNumberRows: T[] = [];
  for (const row of idRows) {
    const num = normalizeSalesOrderNumberKey(row.order_number);
    if (!num) {
      noNumberRows.push(row);
      continue;
    }
    const list = byNumber.get(num) || [];
    list.push(row);
    byNumber.set(num, list);
  }

  const reconciled: T[] = [];
  for (const list of byNumber.values()) {
    // cluster rows that describe the same transaction (same WIB date + outlet/branch)
    const clusters: T[][] = [];
    for (const row of list) {
      const hit = clusters.find((cluster) => sameTransactionContext(cluster[0]!, row));
      if (hit) hit.push(row);
      else clusters.push([row]);
    }
    for (const cluster of clusters) {
      if (cluster.length === 1) {
        reconciled.push(cluster[0]!);
        continue;
      }
      // Prefer canonical server id: first non-local-idempotency row wins.
      const canonical =
        cluster.find((row) => !isLocalIdempotencyRow(row)) || cluster[0]!;
      let merged: T = canonical;
      for (const other of cluster) {
        if (other === canonical) continue;
        merged = mergeSalesOrderRows(merged, other);
      }
      if (String(canonical.customer_name || "").trim() !== "") {
        merged.customer_name = canonical.customer_name;
      }
      reconciled.push(merged);
    }
  }

  return [
    ...reconciled,
    ...noNumberRows,
    ...Array.from(byScopedNumber.values()),
    ...standalone,
  ];
}

/**
 * Patch localStorage recent_orders rows to the canonical server id.
 * Matching is scoped to id when present, otherwise to the exact order_number
 * + WIB date/outlet context so another date's #PJ-001 is never touched.
 */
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
  const targetDateKey = extractOrderDateKey(orderNumber);
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;
      let touched = false;
      const updated = list.map((o: OrderDedupeRow) => {
        if (!o) return o;
        if (String(o.id || "") === canonicalId) return o;
        if (normalizeSalesOrderNumberKey(o.order_number) !== norm) return o;
        if (oid && o.outlet_id && String(o.outlet_id) !== oid) return o;
        if (targetDateKey && getOrderWibDateKey(o.created_at) && getOrderWibDateKey(o.created_at) !== targetDateKey) {
          return o;
        }
        touched = true;
        return { ...o, id: canonicalId };
      });
      if (touched) localStorage.setItem(key, JSON.stringify(updated));
    } catch {
      // ignore corrupt cache
    }
  }
}
