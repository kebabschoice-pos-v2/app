import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import { resolveWibRangeBounds, type WibRangePreset } from "@/lib/indonesia-date";
import {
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

const SALES_ORDER_FINANCIAL_SELECT =
  "id, total, tax_amount, discount_amount, service_amount, metadata, platform_commission_rate, platform_commission_amount";

function resolveSalesOrderQueryBounds(filter?: SalesOrderQueryFilter) {
  if (!filter || (!filter.dateRange && !filter.startDate && !filter.endDate)) {
    return { startIso: null, endIso: null };
  }

  const dateRange = (filter.dateRange || "custom") as WibRangePreset;
  const bounds = {
    startDate: filter.startDate,
    endDate: filter.endDate,
  };
  const exactBounds = resolveWibRangeBounds(dateRange, bounds);
  const prefetchBounds = resolveWibRangeBounds(dateRange, {
    ...bounds,
    serverLookbackDays: exactBounds.startIso ? filter.serverLookbackDays ?? 3 : 0,
  });

  return {
    startIso: prefetchBounds.startIso ?? exactBounds.startIso,
    endIso: exactBounds.endIso,
  };
}

export async function fetchSalesOrdersForBusiness(
  businessId: string,
  options: FetchSalesOrdersOptions = {},
): Promise<SupabaseFetchAllResult<any>> {
  if (!businessId) {
    return { data: [], error: null, pages: 0, truncated: false };
  }

  const enrichFinancialMetadata = async (result: SupabaseFetchAllResult<any>) => {
    if (!options.includeFinancialMetadata || result.error || result.data.length === 0) {
      return result;
    }
    try {
      const orderIds = result.data.map((order: any) => order.id).filter(Boolean);
      if (orderIds.length === 0) return result;
      const details = await fetchInChunks(
        orderIds,
        (chunk) =>
          (supabase.from("sales_orders" as any) as any)
            .select(SALES_ORDER_FINANCIAL_SELECT)
            .eq("business_id", businessId)
            .in("id", chunk),
      );
      if (details.error || !details.data?.length) return result;
      const detailsById = new Map(details.data.map((order: any) => [order.id, order]));
      return {
        ...result,
        data: result.data.map((order: any) => ({
          ...order,
          ...(detailsById.get(order.id) || {}),
        })),
      };
    } catch {
      return result;
    }
  };

  const { startIso, endIso } = resolveSalesOrderQueryBounds(options.filter);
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
    return enrichFinancialMetadata({ data: data || [], error, pages: 1, truncated: false });
  }

  const paged = await supabaseFetchAll<any>((from, to) => buildQuery().range(from, to));
  if (!paged.error && !paged.truncated) return enrichFinancialMetadata(paged);

  if (paged.error) {
    console.error("[sales-orders.service] Paginated query warning, retrying with limit(1000):", paged.error);
  }

  const { data, error } = await buildQuery().limit(1000);
  if (!error) {
    return enrichFinancialMetadata({ data: data || [], error: null, pages: 1, truncated: false });
  }
  console.error("[sales-orders.service] Fallback limit(1000) query error:", error);
  return { ...paged, error: error || paged.error };
}