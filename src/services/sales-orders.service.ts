import { supabase } from "@/integrations/supabase/client";
import { resolveWibRangeBounds, type WibRangePreset } from "@/lib/indonesia-date";
import {
  fetchInChunks,
  supabaseFetchAll,
  type SupabaseFetchAllResult,
} from "@/lib/supabase-pagination";

export const SALES_ORDER_REPORT_SELECT =
  "id, order_number, total, payment_method, status, channel, created_at, customer_id, outlet_id";

export interface SalesOrderQueryFilter {
  dateRange?: string;
  startDate?: string;
  endDate?: string;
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
    serverLookbackDays: exactBounds.startIso ? 3 : 0,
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
    return enrichFinancialMetadata({ data: data || [], error, pages: 1, truncated: false });
  }

  const paged = await supabaseFetchAll<any>((from, to) => buildQuery().range(from, to));
  if (!paged.error && !paged.truncated) return enrichFinancialMetadata(paged);

  const { data, error } = await buildQuery().limit(1000);
  if (!error) {
    return enrichFinancialMetadata({ data: data || [], error: null, pages: 1, truncated: false });
  }
  return { ...paged, error: error || paged.error };
}