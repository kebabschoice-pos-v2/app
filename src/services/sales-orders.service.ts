import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import { resolveWibRangeBounds, type WibRangePreset } from "@/lib/indonesia-date";
import {
  isoDaysAgo,
  UNBOUNDED_REPORT_MAX_DAYS,
  UNBOUNDED_REPORT_MAX_ROWS,
} from "@/lib/egress-budget";
import {
  DEFAULT_CHUNK_SIZE,
  fetchInChunks,
  supabaseFetchAll,
  type SupabaseFetchAllResult,
} from "@/lib/supabase-pagination";

export const SALES_ORDER_REPORT_SELECT =
  "id, order_number, total, payment_method, status, channel, created_at, customer_id, outlet_id";

const BUSINESS_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ACTIVE_BUSINESS_STORAGE_KEY = "kebabschoicepos_active_business_id";

let cachedUserBusinessLookup: {
  uid: string;
  businessIds: string[];
  fetchedAt: number;
} | null = null;

export function isValidBusinessUuid(value?: string | null): value is string {
  return typeof value === "string" && BUSINESS_UUID_REGEX.test(value.trim());
}

function readStoredActiveBusinessId(): string {
  if (typeof window === "undefined") return "";
  try {
    const raw = localStorage.getItem(ACTIVE_BUSINESS_STORAGE_KEY);
    if (isValidBusinessUuid(raw)) return raw.trim();

    const rawSwr = localStorage.getItem("kebabschoicepos_swr_snapshot_v1");
    if (rawSwr) {
      const parsed = JSON.parse(rawSwr);
      const swrBizId = parsed?.snapshot?.businessId;
      if (isValidBusinessUuid(swrBizId)) return swrBizId.trim();
    }
  } catch (err) {
    console.error("[sales-orders.service] Failed reading stored businessId:", err);
  }
  return "";
}

function persistStoredActiveBusinessId(businessId: string): void {
  if (typeof window === "undefined" || !isValidBusinessUuid(businessId)) return;
  try {
    localStorage.setItem(ACTIVE_BUSINESS_STORAGE_KEY, businessId.trim());
  } catch {}
}

async function fetchUserBusinessIds(uid: string): Promise<string[]> {
  if (
    cachedUserBusinessLookup &&
    cachedUserBusinessLookup.uid === uid &&
    cachedUserBusinessLookup.businessIds.length > 0 &&
    Date.now() - cachedUserBusinessLookup.fetchedAt < 30_000
  ) {
    return cachedUserBusinessLookup.businessIds;
  }

  // `created_at` alone is NOT unique (two businesses seeded in the same transaction share
  // the exact same timestamp), so the primary business — and therefore the revenue shown on
  // Dashboard / Money Allocation — would flip between page loads. `id` is a stable tiebreaker.
  const [ownedRes, memberRes] = await Promise.all([
    supabase
      .from("businesses")
      .select("id")
      .eq("owner_id", uid)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    supabase
      .from("business_members")
      .select("business_id")
      .eq("user_id", uid)
      .order("created_at", { ascending: true })
      .order("business_id", { ascending: true }),
  ]);

  if (ownedRes.error) {
    console.error("[sales-orders.service] Owned businesses query error:", ownedRes.error);
  }
  if (memberRes.error) {
    console.error("[sales-orders.service] Member businesses query error:", memberRes.error);
  }

  const ids = Array.from(
    new Set(
      [
        ...(ownedRes.data || []).map((row: any) => row?.id),
        ...(memberRes.data || []).map((row: any) => row?.business_id),
      ].filter((id): id is string => isValidBusinessUuid(id)),
    ),
  );

  if (ids.length > 0) {
    cachedUserBusinessLookup = {
      uid,
      businessIds: ids,
      fetchedAt: Date.now(),
    };
  }

  return ids;
}

/**
 * Single Source of Truth businessId resolver shared by OrdersPage, InsightAnalyticsPage,
 * DashboardPage, and MoneyAllocationPage.
 * - Honors an explicit valid `snapshotBusinessId` immediately.
 * - Otherwise resolves the authenticated user via `getSession()` -> `getUser()` -> `resolveAuthenticatedUser()`,
 *   validates any stored `kebabschoicepos_active_business_id` against the user's owned/member businesses,
 *   and falls back deterministically to the user's primary business (`created_at` ascending).
 */
export async function resolveSalesOrderBusinessId(
  snapshotBusinessId?: string | null,
): Promise<string> {
  if (isValidBusinessUuid(snapshotBusinessId)) {
    const clean = snapshotBusinessId.trim();
    persistStoredActiveBusinessId(clean);
    return clean;
  }

  const storedBizId = readStoredActiveBusinessId();

  try {
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr) {
      console.error("[sales-orders.service] auth.getSession error:", sessionErr);
    }
    let uid = sessionData?.session?.user?.id || "";

    if (!uid) {
      const { data: authData, error: userErr } = await supabase.auth.getUser();
      if (userErr) {
        console.error("[sales-orders.service] auth.getUser error:", userErr);
      }
      uid = authData?.user?.id || "";
    }

    if (!uid) {
      const effectiveUser = await resolveAuthenticatedUser();
      uid = effectiveUser?.id || "";
    }

    if (uid) {
      const validIds = await fetchUserBusinessIds(uid);
      if (storedBizId && validIds.includes(storedBizId)) {
        return storedBizId;
      }
      const primaryBizId = validIds[0] || "";
      if (primaryBizId) {
        persistStoredActiveBusinessId(primaryBizId);
        return primaryBizId;
      }
    }
  } catch (err) {
    console.error("[sales-orders.service] Failed to resolve active businessId:", err);
  }

  return storedBizId;
}

export interface SalesOrderQueryFilter {
  dateRange?: string;
  startDate?: string;
  endDate?: string;
  serverLookbackDays?: number;
}

export interface FetchSalesOrdersOptions {
  filter?: SalesOrderQueryFilter;
  limit?: number;
  includeFinancialMetadata?: boolean;
}

export type FetchSalesOrdersForBusinessResult = SupabaseFetchAllResult<any> & {
  egressCapped?: boolean;
  egressCapNotice?: string;
};

const SALES_ORDER_FINANCIAL_SELECT =
  "id, total, tax_amount, discount_amount, service_amount, metadata, platform_commission_rate, platform_commission_amount";

/**
 * Kolom pengganti saat schema live belum punya kolom financial (tax_amount, metadata,
 * discount_amount, service_amount): `sales_orders` live hanya punya kolom inti + komisi.
 */
const SALES_ORDER_FINANCIAL_FALLBACK_SELECT =
  "id, total, platform_commission_rate, platform_commission_amount";

/**
 * PB1 di schema live tersimpan di `sales_order_items.selected_options.order_meta.tax_amount`.
 * Nilai itu disalin ke setiap item dalam satu order, jadi dipakai nilai maksimum per order.
 */
const SALES_ORDER_ITEM_TAX_SELECT = "order_id, selected_options";

async function fetchOrderItemTaxEnrichment(
  orderIds: readonly string[],
): Promise<Map<string, { tax_amount: number; order_meta: Record<string, unknown> }>> {
  const map = new Map<string, { tax_amount: number; order_meta: Record<string, unknown> }>();
  if (orderIds.length === 0) return map;
  const items = await fetchInChunks<Record<string, any>>(
    orderIds,
    (chunk) =>
      supabase
        .from("sales_order_items")
        .select(SALES_ORDER_ITEM_TAX_SELECT)
        .in("order_id", chunk),
    { chunkSize: DEFAULT_CHUNK_SIZE, label: "sales-orders.item_tax" },
  );
  for (const item of items.data || []) {
    const orderId = item?.order_id ? String(item.order_id) : "";
    const orderMeta = item?.selected_options?.order_meta;
    if (!orderId || !orderMeta || typeof orderMeta !== "object") continue;
    const prev = map.get(orderId) || { tax_amount: 0, order_meta: {} };
    const nextMeta = { ...prev.order_meta, ...orderMeta };
    const tax = Math.max(
      prev.tax_amount,
      Number(orderMeta.tax_amount ?? orderMeta.taxAmount ?? orderMeta.pajak ?? 0) || 0,
    );
    map.set(orderId, { tax_amount: tax, order_meta: nextMeta });
  }
  return map;
}

export const SALES_ORDER_EGRESS_CAP_NOTICE =
  `Rentang "Semua" dibatasi ${UNBOUNDED_REPORT_MAX_DAYS} hari terakhir dan maks. ${UNBOUNDED_REPORT_MAX_ROWS.toLocaleString("id-ID")} pesanan agar egress tetap aman.`;

function resolveSalesOrderQueryBounds(filter?: SalesOrderQueryFilter): {
  startIso: string | null;
  endIso: string | null;
  egressCapped: boolean;
} {
  if (!filter || (!filter.dateRange && !filter.startDate && !filter.endDate)) {
    return { startIso: null, endIso: null, egressCapped: false };
  }

  const dateRange = (filter.dateRange || "custom") as WibRangePreset;
  let egressCapped = dateRange === "all";

  const bounds = {
    startDate: filter.startDate,
    endDate: filter.endDate,
  };
  const exactBounds = resolveWibRangeBounds(dateRange, bounds);
  const prefetchBounds = resolveWibRangeBounds(dateRange, {
    ...bounds,
    serverLookbackDays: exactBounds.startIso ? filter.serverLookbackDays ?? 3 : 0,
  });

  let startIso = prefetchBounds.startIso ?? exactBounds.startIso;
  let endIso = exactBounds.endIso;

  if (dateRange === "all") {
    startIso = isoDaysAgo(UNBOUNDED_REPORT_MAX_DAYS);
    endIso = endIso ?? new Date().toISOString();
  } else if (startIso && endIso) {
    const spanMs = new Date(endIso).getTime() - new Date(startIso).getTime();
    const maxSpanMs = UNBOUNDED_REPORT_MAX_DAYS * 24 * 60 * 60 * 1000;
    if (spanMs > maxSpanMs) {
      startIso = isoDaysAgo(UNBOUNDED_REPORT_MAX_DAYS, new Date(endIso));
      egressCapped = true;
    }
  }

  return { startIso, endIso, egressCapped };
}

async function resolveAccessibleSalesBusinessIds(primaryBusinessId?: string): Promise<string[]> {
  const ids = new Set<string>();
  if (primaryBusinessId) ids.add(primaryBusinessId);
  try {
    const authUser = await resolveAuthenticatedUser();
    const uid = authUser?.id;
    if (uid) {
      const { data: owned } = await supabase.from("businesses").select("id").eq("owner_id", uid);
      for (const b of owned || []) {
        if (b?.id) ids.add(b.id);
      }
      const { data: members } = await supabase
        .from("business_members")
        .select("business_id")
        .eq("user_id", uid);
      for (const m of members || []) {
        if (m?.business_id) ids.add(m.business_id);
      }
    }
  } catch {}
  return Array.from(ids);
}

/** Fetch paid/completed orders across every business the signed-in operator can access (HQ + POS siblings). */
export async function fetchSalesOrdersForAccessibleBusinesses(
  primaryBusinessId: string,
  options: FetchSalesOrdersOptions = {},
): Promise<FetchSalesOrdersForBusinessResult> {
  const businessIds = await resolveAccessibleSalesBusinessIds(primaryBusinessId);
  if (businessIds.length <= 1) {
    return fetchSalesOrdersForBusiness(primaryBusinessId, options);
  }
  const results = await Promise.all(
    businessIds.map((bid) => fetchSalesOrdersForBusiness(bid, options)),
  );
  const byId = new Map<string, any>();
  let mergedError: FetchSalesOrdersForBusinessResult["error"] = null;
  let egressCapped = false;
  let egressCapNotice: string | undefined;
  for (const r of results) {
    if (r.egressCapped) egressCapped = true;
    if (r.egressCapNotice) egressCapNotice = r.egressCapNotice;
    if (r.error && !mergedError) mergedError = r.error;
    for (const row of r.data || []) {
      if (row?.id) byId.set(row.id, row);
    }
  }
  const data = Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  return {
    data,
    error: data.length > 0 ? null : mergedError,
    pages: results.reduce((n, r) => n + (r.pages || 0), 0),
    truncated: results.some((r) => r.truncated),
    egressCapped: egressCapped || undefined,
    egressCapNotice,
  };
}

export async function fetchSalesOrdersForBusiness(
  businessId: string,
  options: FetchSalesOrdersOptions = {},
): Promise<FetchSalesOrdersForBusinessResult> {
  const { startIso, endIso, egressCapped } = resolveSalesOrderQueryBounds(options.filter);
  const capNotice = egressCapped ? SALES_ORDER_EGRESS_CAP_NOTICE : undefined;
  const wrap = (result: SupabaseFetchAllResult<any>): FetchSalesOrdersForBusinessResult => ({
    ...result,
    egressCapped: egressCapped || result.truncated || undefined,
    egressCapNotice: egressCapped || result.truncated ? capNotice : undefined,
  });

  if (!businessId) {
    return wrap({ data: [], error: null, pages: 0, truncated: false });
  }

  const enrichFinancialMetadata = async (result: SupabaseFetchAllResult<any>) => {
    if (!options.includeFinancialMetadata || result.error || result.data.length === 0) {
      return result;
    }
    try {
      const orderIds = result.data.map((order: any) => order.id).filter(Boolean);
      if (orderIds.length === 0) return result;

      // 1) Coba kolom financial lengkap (schema yang sudah dimigrasi).
      const details = await fetchInChunks<Record<string, any>>(orderIds, (chunk) =>
        (supabase.from("sales_orders" as any) as any)
          .select(SALES_ORDER_FINANCIAL_SELECT)
          .eq("business_id", businessId)
          .in("id", chunk),
      );

      let detailsById = new Map<string, Record<string, any>>();
      if (!details.error && details.data?.length) {
        detailsById = new Map(details.data.map((order: any) => [order.id, order]));
      } else {
        // 2) Schema live tanpa tax_amount/metadata: ambil kolom yang ada, lalu
        //    pulihkan PB1 dari baris sales_order_items.selected_options.order_meta.
        const fallbackDetails = await fetchInChunks<Record<string, any>>(orderIds, (chunk) =>
          (supabase.from("sales_orders" as any) as any)
            .select(SALES_ORDER_FINANCIAL_FALLBACK_SELECT)
            .eq("business_id", businessId)
            .in("id", chunk),
        );
        if (!fallbackDetails.error && fallbackDetails.data?.length) {
          detailsById = new Map(fallbackDetails.data.map((order: any) => [order.id, order]));
        }
      }

      const itemTaxByOrder = await fetchOrderItemTaxEnrichment(orderIds);
      if (detailsById.size === 0 && itemTaxByOrder.size === 0) return result;

      return {
        ...result,
        data: result.data.map((order: any) => {
          const detail = detailsById.get(order.id) || {};
          const itemEnrichment = itemTaxByOrder.get(order.id);
          const merged: Record<string, any> = {
            ...order,
            ...detail,
            ...(itemEnrichment ? { order_meta: itemEnrichment.order_meta } : {}),
          };
          if (
            itemEnrichment &&
            itemEnrichment.tax_amount > 0 &&
            !(Number(merged.tax_amount) > 0)
          ) {
            merged.tax_amount = itemEnrichment.tax_amount;
            merged.metadata = {
              ...(merged.metadata && typeof merged.metadata === "object" ? merged.metadata : {}),
              ...itemEnrichment.order_meta,
              tax_amount: itemEnrichment.tax_amount,
            };
          }
          return merged;
        }),
      };
    } catch {
      return result;
    }
  };

  const buildQuery = () => {
    let query = supabase
      .from("sales_orders")
      .select(SALES_ORDER_REPORT_SELECT)
      .eq("business_id", businessId);
    if (startIso) query = query.gte("created_at", startIso);
    if (endIso) query = query.lte("created_at", endIso);
    return query.order("created_at", { ascending: false }).order("id", { ascending: true });
  };

  if (options.limit !== undefined) {
    const limit = Math.max(1, Math.floor(options.limit));
    const { data, error } = await buildQuery().limit(limit);
    if (error) {
      console.error("[sales-orders.service] Limit query error:", error);
    }
    return wrap(enrichFinancialMetadata({ data: data || [], error, pages: 1, truncated: false }) as any);
  }

  const maxRowsCap = options.filter?.dateRange === "all" ? UNBOUNDED_REPORT_MAX_ROWS : undefined;
  const maxPages = maxRowsCap
    ? Math.max(1, Math.ceil(maxRowsCap / 1000))
    : undefined;
  const paged = await supabaseFetchAll<any>(
    (from, to) => buildQuery().range(from, to),
    maxPages ? { maxPages } : undefined,
  );
  if (!paged.error && !paged.truncated) return wrap(enrichFinancialMetadata(paged) as any);

  if (paged.error) {
    console.error("[sales-orders.service] Paginated query warning, retrying with limit(1000):", paged.error);
  }

  const { data, error } = await buildQuery().limit(1000);
  if (!error) {
    return wrap(enrichFinancialMetadata({ data: data || [], error: null, pages: 1, truncated: false }) as any);
  }
  console.error("[sales-orders.service] Fallback limit(1000) query error:", error);
  return { ...paged, error: error || paged.error };
}