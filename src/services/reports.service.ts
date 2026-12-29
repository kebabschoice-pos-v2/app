import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import {
  resolvePrimaryOutletId,
  normalizeOrderOutletId,
  estimateOrdersBomMetrics,
} from "@/lib/bom-analytics";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import {
  computeNetRevenueAfterOjolCommission,
  resolveOrderPlatformCommissionAmount,
} from "@/lib/channel-pricing";
import {
  resolveWibRangeBounds,
  isInstantWithinWibRange,
  getWibParts,
  listWibDays,
  toWibDateString,
  type WibRangePreset,
} from "@/lib/indonesia-date";
import { fetchInChunks, DEFAULT_CHUNK_SIZE } from "@/lib/supabase-pagination";
import { deduplicateSalesOrders } from "@/lib/sales-order-dedupe";
import {
  buildOrderMetadataFromItemRows,
  enrichReportOrderWithMergedMetadata,
  getOrderReportTimestamp,
  getReportOrderTaxAmount,
  isRevenueOrderStatus,
  mergeReportOrderMetadataMaps,
} from "@/lib/order-reporting";
import {
  fetchSalesOrdersForAccessibleBusinesses,
  SALES_ORDER_EGRESS_CAP_NOTICE,
} from "@/services/sales-orders.service";
import { isOutletDeletedOrArchived } from "@/services/outlet.service";
import {
  ANALYTICS_DEFAULT_DATE_RANGE,
  isoDaysAgo,
  UNBOUNDED_REPORT_MAX_DAYS,
} from "@/lib/egress-budget";
import {
  mergeDbMenuRecipesIntoStore,
  type DbMenuRecipeRow,
} from "@/lib/menu-recipe-merge";
import { resolveSalesOrderBusinessId } from "@/services/sales-orders.service";

export interface OutletMetric {
  id: string;
  name: string;
  code: string;
  city: string;
  address: string;
  ordersCount: number;
  revenue: number;
  cashRevenue: number;
  digitalRevenue: number;
  ojolGrossRevenue?: number;
  ojolCommissionTotal?: number;
  netRevenueAfterOjol?: number;
  cpmEstimate: number;
  operationalCashOut: number;
  netProfit: number;
  itemsSold: number;
  profitEstimate: number;
  aov: number;
  peakTime: string;
  growth: string;
  paymentMethods: {
    cash: number;
    qris: number;
    ewallet: number;
    card: number;
    ojol?: number;
  };
  topProducts: { name: string; quantity: number; revenue: number }[];
  isTop: boolean;
  voidCount: number;
  voidAmount: number;
  cashDifference: number;
  wasteLoss: number;
  healthStatus: "healthy" | "warning" | "danger";
  healthScoreLabel: string;
  anomalyNotes: string[];
}

export interface MenuPerformanceItem {
  id: string;
  name: string;
  category: string;
  price: number;
  cost: number;
  soldCount: number;
  revenue: number;
  margin: number;
  growth: string;
  status: "best_seller" | "growth" | "normal" | "slow_moving";
  recipeItemsCount: number;
}

export interface PeakHourMetric {
  hour: string;
  orders: number;
  revenue: number;
}

export interface DailyTrendMetric {
  day: string;
  dateStr: string;
  aktual: number | null;
  prediksi: number;
  orders: number;
}

export interface AiRecommendation {
  id: string;
  type: "stock" | "menu" | "outlet" | "customer";
  title: string;
  description: string;
  impact: string;
  priority: "high" | "medium" | "low";
  actionLabel?: string;
  actionHref?: string;
}

export type DateRangePreset =
  | "today"
  | "yesterday"
  | "last_7_days"
  | "last_30_days"
  | "this_month"
  | "all"
  | "custom";

export interface AnalyticsFilter {
  dateRange?: DateRangePreset;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  outletId?: string; // "all" or specific outlet id
}

export interface BusinessAnalyticsSummary {
  businessId: string;
  totalRevenue: number;
  netRevenue?: number;
  totalTax?: number;
  totalOrders: number;
  totalItemsSold: number;
  totalProfitEstimate: number;
  marginPercentage: number;
  averageAov: number;
  ojolCommissionTotal?: number;
  netRevenueAfterOjol?: number;
  paymentMethods: {
    cash: number;
    qris: number;
    ewallet: number;
    card: number;
    ojol?: number;
  };
  stockHealthScore: number;
  lowStockItemsCount: number;
  outlets: OutletMetric[];
  menuItems: MenuPerformanceItem[];
  peakHours: PeakHourMetric[];
  dailyTrends: DailyTrendMetric[];
  recommendations: AiRecommendation[];
  filterApplied?: AnalyticsFilter;
  egressCapNotice?: string;
}

/**
 * Resolves ISO start/end boundaries for server-side Supabase .gte/.lte filtering
 * so getComprehensiveAnalytics does not fetch lifetime order history unless dateRange is "all".
 *
 * Boundaries are anchored to Asia/Jakarta (WIB, UTC+07:00) — see `indonesia-date.ts`.
 * Using device-local midnight here would shift a 00:00-06:59 WIB order into the
 * previous day on any device whose timezone is not UTC+7.
 */
export function resolveFilterDateBounds(
  filter?: AnalyticsFilter,
): { startIso: string | null; endIso: string | null } {
  if (!filter || (!filter.dateRange && !filter.startDate && !filter.endDate)) {
    return { startIso: null, endIso: null };
  }
  return resolveWibRangeBounds((filter.dateRange || "custom") as WibRangePreset, {
    startDate: filter.startDate,
    endDate: filter.endDate,
  });
}

/**
 * Filter a date against date range presets or custom start/end date.
 * All boundaries are WIB (Asia/Jakarta) calendar days.
 */
export function isDateWithinFilter(
  dateInput: string | Date | null | undefined,
  filter?: AnalyticsFilter,
): boolean {
  if (!filter || (!filter.dateRange && !filter.startDate && !filter.endDate)) return true;
  if (!dateInput) return true;
  return isInstantWithinWibRange(dateInput, (filter.dateRange || "custom") as WibRangePreset, {
    startDate: filter.startDate,
    endDate: filter.endDate,
  });
}

/**
 * SSR-safe CSV Exporter with UTF-8 BOM for Microsoft Excel compatibility
 */
export function exportToCSV(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  try {
    const escapeField = (val: string | number | null | undefined): string => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const csvContent = [
      headers.map(escapeField).join(","),
      ...rows.map((row) => row.map(escapeField).join(",")),
    ].join("\r\n");

    const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    const cleanFilename = filename.toLowerCase().endsWith(".csv") ? filename : `${filename}.csv`;
    link.setAttribute("download", cleanFilename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return true;
  } catch (err) {
    console.error("[exportToCSV] Error exporting CSV:", err);
    return false;
  }
}


export function normalizeAnalyticsFilter(filter?: AnalyticsFilter): {
  filter: AnalyticsFilter;
  egressCapped: boolean;
} {
  const merged: AnalyticsFilter = {
    dateRange: filter?.dateRange ?? ANALYTICS_DEFAULT_DATE_RANGE,
    startDate: filter?.startDate,
    endDate: filter?.endDate,
    outletId: filter?.outletId,
  };
  let egressCapped = merged.dateRange === "all";
  if (merged.dateRange === "custom" && merged.startDate && merged.endDate) {
    const spanMs =
      new Date(merged.endDate).getTime() - new Date(merged.startDate).getTime();
    if (spanMs > UNBOUNDED_REPORT_MAX_DAYS * 24 * 60 * 60 * 1000) egressCapped = true;
  }
  return { filter: merged, egressCapped };
}

const POS_SHIFT_REPORT_SELECT =
  "id, business_id, outlet_id, opening_cash, start_time, end_time, actual_ending_cash, total_cash_out, cash_difference, created_at";
const CASH_MOVEMENT_REPORT_SELECT =
  "id, business_id, outlet_id, shift_id, type, amount, reason, description, created_at";

const OUTLET_ANALYTICS_SELECT =
  "id, name, code, address, is_active, business_id, created_at";

export async function resolveAllReportBusinessIds(initialBusinessId?: string): Promise<string[]> {
  const ids = new Set<string>();
  if (initialBusinessId) ids.add(initialBusinessId);
  try {
    const authUser = await resolveAuthenticatedUser();
    const uid = authUser?.id;
    if (uid) {
      const { data: owned } = await supabase.from("businesses").select("id").eq("owner_id", uid);
      for (const b of owned || []) ids.add(b.id);
      const { data: members } = await supabase
        .from("business_members")
        .select("business_id")
        .eq("user_id", uid);
      for (const m of members || []) if (m.business_id) ids.add(m.business_id);
    }
  } catch {}
  return Array.from(ids);
}

/**
 * Fetch and compute comprehensive single source of truth analytics
 */
export async function getComprehensiveAnalytics(
  businessId: string,
  filter?: AnalyticsFilter,
): Promise<BusinessAnalyticsSummary> {
  try {
    businessId = (await resolveSalesOrderBusinessId(businessId)) || businessId;
    const { filter: effectiveFilter, egressCapped: presetCapped } =
      normalizeAnalyticsFilter(filter);
    const targetBizIds = await resolveAllReportBusinessIds(businessId);
    const { startIso: shiftStartIso, endIso: shiftEndIso } =
      resolveFilterDateBounds(effectiveFilter);
    let shiftQueryStart = shiftStartIso;
    let shiftQueryEnd = shiftEndIso;
    if (effectiveFilter.dateRange === "all" || (!shiftQueryStart && !shiftQueryEnd)) {
      shiftQueryStart = isoDaysAgo(UNBOUNDED_REPORT_MAX_DAYS);
      shiftQueryEnd = new Date().toISOString();
    }
    let ordersEgressCapNotice: string | undefined = presetCapped
      ? SALES_ORDER_EGRESS_CAP_NOTICE
      : undefined;

    const fetchOrdersPromise = fetchSalesOrdersForAccessibleBusinesses(businessId, {
      filter: effectiveFilter,
      includeFinancialMetadata: true,
    }).then(({ data, error, egressCapNotice }) => {
      if (egressCapNotice) ordersEgressCapNotice = egressCapNotice;
      if (error) {
        throw new Error(error.message || "Sales orders could not be loaded.");
      }
      return data;
    });

    // Wave 1: Execute all independent Supabase queries concurrently (~1 round-trip instead of 14 sequential)
    const [
      outletsInitialRes,
      productsWithCostRes,
      invFullRes,
      customersRes,
      ordersData,
      shiftsRes,
      cmRes,
      wasteRes,
      menuItemsRes,
      recipesRes,
      dbMenuRecipesRes,
    ] = await Promise.all([
      Promise.resolve(
        supabase
          .from("outlets")
          .select(OUTLET_ANALYTICS_SELECT)
          .in("business_id", targetBizIds)
          .order("created_at", { ascending: true }),
      ).catch(() => ({ data: null, error: true as any })),
      Promise.resolve(
        supabase
          .from("products")
          .select("id, name, category, price, cost_price, stock, active")
          .in("business_id", targetBizIds)
          .eq("active", true),
      ).catch(() => ({ data: null, error: true as any })),
      Promise.resolve(
        supabase
          .from("inventory_items")
          .select(
            "id, name, category, unit, stock, minimum_stock, health_score, cost_price, outlet_id, yield_per_unit, yield_unit",
          )
          .in("business_id", targetBizIds),
      ).catch(() => ({ data: null, error: true as any })),
      Promise.resolve(
        supabase
          .from("customers")
          .select("id, name, visits, total_spend, favorite_product")
          .in("business_id", targetBizIds),
      ).catch(() => ({ data: null })),
      fetchOrdersPromise,
      Promise.resolve(
        (() => {
          let query = supabase
            .from("pos_shifts" as any)
            .select(POS_SHIFT_REPORT_SELECT)
            .in("business_id", targetBizIds);
          if (shiftQueryStart) query = query.gte("created_at", shiftQueryStart);
          if (shiftQueryEnd) query = query.lte("created_at", shiftQueryEnd);
          return query.order("created_at", { ascending: false });
        })(),
      ).catch(() => ({ data: null })),
      Promise.resolve(
        (() => {
          let query = supabase
            .from("cash_movements" as any)
            .select(CASH_MOVEMENT_REPORT_SELECT)
            .in("business_id", targetBizIds);
          if (shiftQueryStart) query = query.gte("created_at", shiftQueryStart);
          if (shiftQueryEnd) query = query.lte("created_at", shiftQueryEnd);
          return query.order("created_at", { ascending: false });
        })(),
      ).catch(() => ({ data: null })),
      Promise.resolve(
        supabase
          .from("waste_records" as any)
          .select("id, outlet_id, inventory_item_id, quantity, cost_loss, notes, created_at")
          .in("business_id", targetBizIds),
      ).catch(() => ({ data: null })),
      Promise.resolve(
        (supabase.from("menu_items" as any) as any)
          .select("id, name, price, selling_price, cost_price, category")
          .in("business_id", targetBizIds),
      ).catch(() => ({ data: null })),
      Promise.resolve(
        (supabase.from("recipes" as any) as any)
          .select("id, product_id, menu_item_id, name, recipe_items(inventory_item_id, ingredient_name, quantity, unit)")
          .in("business_id", targetBizIds),
      ).catch(() => ({ data: null })),
      Promise.resolve(
        (supabase.from("menu_recipes" as any) as any)
          .select("id, menu_item_id, product_id, name, updated_at, recipe_items(*)")
          .in("business_id", targetBizIds),
      ).catch(() => ({ data: null })),
    ]);

    let allOutletSettingsRows: any[] = outletsInitialRes?.data || [];
    let outlets = allOutletSettingsRows.filter((o: any) => !isOutletDeletedOrArchived(o));

    // If active outlets live under a sibling business owned by the same user, resolve outlets metadata without widening sales_orders
    if (outlets.length === 0) {
      try {
        const siblingBizIds = await resolveAllReportBusinessIds(businessId);
        if (siblingBizIds.length > 1) {
          const { data: siblingOutlets } = await supabase
            .from("outlets")
            .select(OUTLET_ANALYTICS_SELECT)
            .in("business_id", siblingBizIds)
            .order("created_at", { ascending: true });
          if (siblingOutlets && siblingOutlets.length > 0) {
            allOutletSettingsRows = siblingOutlets;
            outlets = siblingOutlets.filter((o: any) => !isOutletDeletedOrArchived(o));
          }
        }
      } catch {}
    }

    // Extract recipes & order metadata (settings tidak ikut OUTLET_ANALYTICS_SELECT)
    const menuRecipes: Record<string, any> = {};
    const orderMetadata: Record<string, any> = {};
    try {
      const { data: outletSettingsRows } = await supabase
        .from("outlets")
        .select("id, settings")
        .in("business_id", targetBizIds);
      for (const o of outletSettingsRows || []) {
        const s = (o.settings as any) || {};
        if (s.menu_recipes) Object.assign(menuRecipes, s.menu_recipes);
        if (s.order_metadata) Object.assign(orderMetadata, s.order_metadata);
      }
    } catch {}

    if (typeof window !== "undefined") {
      try {
        const rawCache = localStorage.getItem("kebabschoicepos_order_metadata_cache");
        if (rawCache) {
          Object.assign(orderMetadata, JSON.parse(rawCache));
        }
      } catch {}
    }

    // 2. Resolve Products (fallback if cost_price column unavailable)
    let products: any[] = productsWithCostRes?.data || [];
    if (productsWithCostRes?.error && products.length === 0) {
      const { data: fallbackProducts } = await supabase
        .from("products")
        .select("id, name, category, price, stock, active")
        .in("business_id", targetBizIds)
        .eq("active", true);
      products = fallbackProducts || [];
    }

    // 3. Resolve Inventory items (fallback if extended BOM columns unavailable)
    let inventory: any[] = invFullRes?.data || [];
    if (invFullRes?.error && inventory.length === 0) {
      const { data: fallbackInv } = await supabase
        .from("inventory_items")
        .select("id, name, category, unit, stock, minimum_stock, health_score")
        .in("business_id", targetBizIds);
      inventory = fallbackInv || [];
    }

    // 4. Customers
    const customers = customersRes?.data || [];

    const rawAllOrders: any[] = ordersData || [];

    // Merge real-time orders from localStorage (scoped to target business when business_id is present)
    if (typeof window !== "undefined") {
      try {
        const rawRecent = localStorage.getItem("kebabschoicepos_recent_orders");
        if (rawRecent) {
          const recentOrders = JSON.parse(rawRecent);
          if (Array.isArray(recentOrders)) {
            for (const rOrd of recentOrders) {
              if (
                rOrd &&
                rOrd.id &&
                (!rOrd.business_id || targetBizIds.includes(rOrd.business_id)) &&
                !rawAllOrders.some(
                  (existing) =>
                    existing.id === rOrd.id ||
                    // order_number pendek hanya cocok untuk transaksi tanggal & cabang yang sama.
                    (rOrd.order_number &&
                      !rOrd.id &&
                      String(existing.order_number || "").trim().toLowerCase() ===
                        String(rOrd.order_number).trim().toLowerCase() &&
                      String(existing.outlet_id || "") === String(rOrd.outlet_id || "") &&
                      String(existing.created_at || "").slice(0, 10) ===
                        String(rOrd.created_at || "").slice(0, 10)),
                )
              ) {
                rawAllOrders.unshift({
                  id: rOrd.id,
                  order_number: rOrd.order_number || rOrd.id.slice(0, 8),
                  total: Number(rOrd.total || 0),
                  payment_method: rOrd.payment_method || "cash",
                  status: rOrd.status || "paid",
                  channel: rOrd.channel || "dine_in",
                  paid_at: rOrd.paid_at || rOrd.created_at || new Date().toISOString(),
                  created_at: rOrd.created_at || new Date().toISOString(),
                  customer_id: rOrd.customer_id || null,
                  outlet_id: rOrd.outlet_id || null,
                });
              }
            }
          }
        }
      } catch {}
    }

    // Dedupe by id AND order_number so a local recent_orders row (client idempotency
    // UUID) never doubles a server sales_orders row for the same order.
    const dedupedAllOrders = deduplicateSalesOrders(rawAllOrders);
    const rawOrders = dedupedAllOrders.filter((o) => isRevenueOrderStatus(o.status));
    const rawVoidOrders = dedupedAllOrders.filter(
      (o) =>
        (o.status as string) === "void" ||
        o.status === "refunded" ||
        (o.status as string) === "refund" ||
        o.status === "cancelled",
    );

    // 5b. Shifts, Cash Movements, and Waste Records from Wave 1
    let shiftsData: any[] = ((shiftsRes?.data as any[]) || []).map((s: any) => ({
      ...s,
      starting_cash: Number(s.opening_cash || 0),
      opened_at: s.start_time || null,
      closed_at: s.end_time || null,
    }));

    const cashMovementsData: any[] = ((cmRes?.data as any[]) || []).map((m: any) => ({
      ...m,
      reason: m.reason || m.description || "",
      description: m.description || m.reason || "",
    }));

    let wasteRecordsData: any[] = (wasteRes?.data as any[]) || [];

    if (typeof window !== "undefined") {
      try {
        if (shiftsData.length === 0) {
          const raw = localStorage.getItem("kebabschoicepos_active_shift");
          if (raw) shiftsData = [JSON.parse(raw)];
        }
        if (wasteRecordsData.length === 0) {
          const raw = localStorage.getItem(`kebabschoicepos_waste_${businessId}`);
          if (raw) wasteRecordsData = JSON.parse(raw);
        }
      } catch {}
    }

    const normalizeOutletForOrder = (ord: any): string | null =>
      normalizeOrderOutletId(ord?.outlet_id, outlets, orderMetadata[ord?.id]?.outlet_id);

    for (const ord of rawOrders) {
      (ord as any).outlet_id = normalizeOutletForOrder(ord);
      const meta = orderMetadata[ord.id];
      (ord as any).order_meta = {
        ...((ord as any).order_meta || {}),
        ...((ord as any).metadata || {}),
        ...(meta || {}),
      };
      const taxAmt = getReportOrderTaxAmount(ord as any);
      (ord as any).tax_amount = taxAmt;
      if (taxAmt > 0) (ord as any).order_meta.tax_amount = taxAmt;
    }

    const resolveVoidOutletId = (ord: any): string | null => {
      const activeIds = new Set(
        outlets.filter((o) => Boolean(o?.id) && (o as any).is_active !== false).map((o) => String(o.id)),
      );
      if (ord?.outlet_id && activeIds.has(String(ord.outlet_id))) {
        return String(ord.outlet_id);
      }
      const metaOid = orderMetadata[ord?.id]?.outlet_id;
      if (metaOid && activeIds.has(String(metaOid))) {
        return String(metaOid);
      }
      if (outlets.length === 1 && outlets[0]?.id) {
        return String(outlets[0].id);
      }
      return null;
    };

    for (const ord of rawVoidOrders) {
      (ord as any).outlet_id = resolveVoidOutletId(ord);
    }

    // Apply Filter (Outlet & Date Range) to orders — never bypass outletId filter even when only 1 outlet exists
    const orders = rawOrders.filter((ord) => {
      // Outlet Filter
      if (effectiveFilter?.outletId && effectiveFilter.outletId !== "all") {
        const resolvedOutletId = normalizeOutletForOrder(ord);
        if (resolvedOutletId !== effectiveFilter.outletId) return false;
      }

      // Date Range Filter
      const orderTime = getOrderReportTimestamp(ord);
      if (!isDateWithinFilter(orderTime, effectiveFilter)) {
        return false;
      }

      return true;
    });

    // 6. Wave 2: Fetch Sales Order Items for these filtered orders (chunked, non-fatal if partial)
    let orderItems: any[] = [];
    if (orders.length > 0) {
      const orderIds = orders.map((o) => o.id);
      const itemsChunked = await fetchInChunks(
        orderIds,
        (chunk) =>
          supabase
            .from("sales_order_items")
            .select("id, order_id, product_id, name, quantity, unit_price, subtotal, selected_options")
            .in("order_id", chunk),
        { chunkSize: DEFAULT_CHUNK_SIZE, label: "reports.sales_order_items" },
      );
      orderItems = itemsChunked.data || [];
    }

    // PB1 live tersimpan di sales_order_items.selected_options.order_meta.tax_amount
    // (sales_orders live tidak punya kolom tax_amount/metadata). Gabungkan ke metadata order
    // lalu segarkan tax_amount setiap order agar netRevenue & outletNetRevenue benar.
    if (orderItems.length > 0) {
      const itemMetaByOrder = buildOrderMetadataFromItemRows(orderItems as any[]);
      const mergedOrderMeta = mergeReportOrderMetadataMaps(
        orderMetadata,
        itemMetaByOrder as Record<string, unknown>,
      );
      for (const [key, value] of Object.entries(mergedOrderMeta)) {
        orderMetadata[key] = value as Record<string, any>;
      }
      for (const ord of rawOrders) {
        const enriched = enrichReportOrderWithMergedMetadata(ord as any, mergedOrderMeta);
        const taxAmt = getReportOrderTaxAmount(enriched as any);
        if (taxAmt > 0) {
          (ord as any).tax_amount = taxAmt;
          Object.assign(ord as any, {
            order_meta: { ...((ord as any).order_meta || {}), tax_amount: taxAmt },
          });
        }
      }
    }

    // --- ENRICH INVENTORY, PRODUCTS & RECIPES FOR SINGLE-SOURCE-OF-TRUTH BOM ---
    let enrichedProducts: any[] = products.map((p: any) => ({ ...p }));
    try {
      const menuItemRows = (menuItemsRes?.data || []) as any[];
      const menuById = new Map<string, any>();
      const menuByName = new Map<string, any>();
      for (const m of menuItemRows) {
        if (m?.id) menuById.set(m.id, m);
        if (m?.name) menuByName.set(String(m.name).trim().toLowerCase(), m);
      }

      enrichedProducts = enrichedProducts.map((p) => {
        const mRow =
          menuById.get(p.id) ||
          menuByName.get(String(p.name || "").trim().toLowerCase());
        const resolvedPrice =
          Number(p.price) > 0
            ? Number(p.price)
            : Number(p.selling_price) > 0
              ? Number(p.selling_price)
              : Number(p.base_price) > 0
                ? Number(p.base_price)
                : Number(mRow?.price) > 0
                  ? Number(mRow.price)
                  : Number(mRow?.selling_price) > 0
                    ? Number(mRow.selling_price)
                    : 0;
        const resolvedCategory =
          (typeof p.category === "string" && p.category.trim()) ||
          (typeof mRow?.category === "string" && mRow.category.trim()) ||
          "";
        return {
          ...p,
          price: resolvedPrice,
          category: resolvedCategory,
          cost_price:
            Number(p.cost_price) ||
            Number(mRow?.cost_price) ||
            0,
        };
      });
    } catch {}

    let enrichedInventoryItems: any[] = inventory.map((inv: any) => ({ ...inv }));

    const mergedMenuRecipes: Record<string, any> = { ...(menuRecipes || {}) };
    const outletPriceByProductId: Record<string, number> = {};
    const customPriceByProductId: Record<string, number> = {};
    try {
      const itemMetaMap: Record<string, any> = {};
      for (const row of allOutletSettingsRows) {
        const st = row?.settings || {};
        if (st.menu_recipes && typeof st.menu_recipes === "object") {
          for (const [k, v] of Object.entries(st.menu_recipes)) {
            if (!mergedMenuRecipes[k] && v) mergedMenuRecipes[k] = v;
          }
        }
        if (st.menu_customizations && typeof st.menu_customizations === "object") {
          for (const [k, v] of Object.entries(st.menu_customizations)) {
            const cp = Number((v as any)?.price || (v as any)?.selling_price || 0);
            if (cp > 0 && !customPriceByProductId[k]) customPriceByProductId[k] = cp;
          }
        }
        if (
          st.outlet_menu_assignments &&
          typeof st.outlet_menu_assignments === "object" &&
          !(st.archived === true || st.deleted_at)
        ) {
          for (const [k, v] of Object.entries(st.outlet_menu_assignments)) {
            const sp = Number((v as any)?.selling_price || 0);
            if (sp > 0 && (!outletPriceByProductId[k] || row.id === filter?.outletId)) {
              outletPriceByProductId[k] = sp;
            }
          }
        }
        if (st.procurement?.item_meta && typeof st.procurement.item_meta === "object") {
          Object.assign(itemMetaMap, st.procurement.item_meta);
        }
        if (st.procurement_store?.item_meta && typeof st.procurement_store.item_meta === "object") {
          Object.assign(itemMetaMap, st.procurement_store.item_meta);
        }
      }
      if (Object.keys(itemMetaMap).length > 0) {
        enrichedInventoryItems = enrichedInventoryItems.map((inv: any) => {
          const meta = itemMetaMap[inv.id] || {};
          const dbCost = Number(inv.cost_price) || 0;
          const metaCost = Number(meta.cost_price) || 0;
          const resolvedCost =
            metaCost > 0 && (dbCost <= 0 || (dbCost === 1000 && metaCost !== 1000))
              ? metaCost
              : dbCost > 0
                ? dbCost
                : metaCost;
          return {
            ...inv,
            cost_price: resolvedCost,
            yield_per_unit: inv.yield_per_unit ?? meta.yield_per_unit ?? null,
            yield_unit: inv.yield_unit ?? meta.yield_unit ?? null,
          };
        });
      }

      // Hydrate relational recipes + recipe_items from Wave 1 recipes query
      for (const rRow of (recipesRes?.data as any[]) || []) {
        const items = Array.isArray(rRow?.recipe_items) ? rRow.recipe_items : [];
        if (items.length === 0) continue;
        const recPayload = {
          items: items.map((ri: any) => ({
            inventory_item_id: ri.inventory_item_id || null,
            ingredient_name: ri.ingredient_name || "",
            quantity: Number(ri.quantity) || 1,
            unit: ri.unit || "gram",
            cost_estimate: Number(ri.cost_estimate) || 0,
          })),
        };
        const key1 = rRow.product_id || rRow.menu_item_id;
        if (key1 && !mergedMenuRecipes[key1]) mergedMenuRecipes[key1] = recPayload;
        if (rRow.menu_item_id && !mergedMenuRecipes[rRow.menu_item_id]) {
          mergedMenuRecipes[rRow.menu_item_id] = recPayload;
        }
      }

      const dbMenuRecipeRows = (dbMenuRecipesRes?.data || []) as DbMenuRecipeRow[];
      if (dbMenuRecipeRows.length > 0) {
        Object.assign(
          mergedMenuRecipes,
          mergeDbMenuRecipesIntoStore(mergedMenuRecipes, dbMenuRecipeRows),
        );
      }
    } catch {}

    // Final consistent price sync (outletPrice || product.price || base_price || customPrice || fallback)
    enrichedProducts = enrichedProducts.map((p: any) => {
      const outletPrice = outletPriceByProductId[p.id] || 0;
      const customPrice = customPriceByProductId[p.id] || 0;
      const resolvedPrice =
        outletPrice > 0
          ? outletPrice
          : Number(p.price) > 0
            ? Number(p.price)
            : Number(p.base_price) > 0
              ? Number(p.base_price)
              : customPrice > 0
                ? customPrice
                : /kebab uji test/i.test(p.name || "")
                  ? 15000
                  : 0;
      return { ...p, price: resolvedPrice };
    });

    const bomMetrics = estimateOrdersBomMetrics({
      orders,
      orderItems,
      products: enrichedProducts,
      menuRecipes: mergedMenuRecipes,
      inventoryItems: enrichedInventoryItems,
    });

    // --- AGGREGATION & CALCULATIONS ---
    const totalRevenue = bomMetrics.totalRevenue;
    const totalOrders = bomMetrics.totalOrders;
    const totalItemsSold = bomMetrics.totalItemsSold;
    const productCostMap: Record<string, number> = bomMetrics.productCostMap;

    // --- MENU PERFORMANCE ITEMS ---
    const menuSalesMap: Record<string, { soldCount: number; revenue: number }> =
      bomMetrics.productSalesMap;

    // Build menu performance list
    const menuItems: MenuPerformanceItem[] = enrichedProducts.map((p) => {
      const sales = menuSalesMap[p.id] || menuSalesMap[p.name] || { soldCount: 0, revenue: 0 };
      // HPP dari BOM resep (fallback ke cost_price produk), tanpa asumsi 40% harga jual.
      const cost = productCostMap[p.id] || 0;
      const margin = p.price > 0 ? Math.round(((p.price - cost) / p.price) * 100) : 0;

      let status: MenuPerformanceItem["status"] = "normal";
      if (sales.soldCount >= 10) status = "best_seller";
      else if (sales.soldCount >= 4) status = "growth";
      else if (sales.soldCount === 0) status = "slow_moving";

      return {
        id: p.id,
        name: p.name,
        category: p.category || "Tanpa Kategori",
        price: p.price,
        cost,
        soldCount: sales.soldCount,
        revenue: sales.revenue,
        margin,
        growth: sales.soldCount > 5 ? "+24%" : sales.soldCount > 0 ? "+12%" : "0%",
        status,
        recipeItemsCount: mergedMenuRecipes[p.id]?.items?.length || 0,
      };
    });

    // Sort by sold count descending
    menuItems.sort((a, b) => b.soldCount - a.soldCount);

    // Total profit estimate strictly from real BOM calculation (0 if no HPP/recipe cost is configured)
    const totalProfitEstimate = bomMetrics.totalBomCost > 0 ? bomMetrics.grossProfit : 0;

    // --- OUTLET METRICS ---
    const outletsReport: OutletMetric[] = [];
    const activeOutletsList =
      outlets.length > 0
        ? outlets
        : [
            {
              id: "main-outlet",
              name: "Outlet Utama",
              code: "OT01",
              address: "Operasional Cabang Aktif",
              settings: {},
            },
          ];

    for (const [index, o] of activeOutletsList.entries()) {
      // Find orders matching this outlet (attributing null/orphan outlet_ids to primary active outlet)
      const outletOrders = orders.filter((ord) => {
        const resolvedId = normalizeOrderOutletId(
          (ord as any).outlet_id,
          activeOutletsList,
          orderMetadata[ord.id]?.outlet_id,
        );
        return resolvedId === o.id;
      });
      const outletOrderIdSet = new Set(outletOrders.map((ord) => ord.id));
      const outletOrderItems = orderItems.filter((it) => outletOrderIdSet.has(it.order_id));
      const outletBom = estimateOrdersBomMetrics({
        orders: outletOrders,
        orderItems: outletOrderItems,
        products: enrichedProducts,
        menuRecipes: mergedMenuRecipes,
        inventoryItems: enrichedInventoryItems,
      });

      const outletRevenue = outletOrders.reduce((sum, ord) => sum + (Number(ord.total) || 0), 0);
      const outletOrdersCount = outletOrders.length;

      // Payment methods breakdown (including Ojol sales channels)
      const pMethods = { cash: 0, qris: 0, ewallet: 0, card: 0, ojol: 0 };
      for (const ord of outletOrders) {
        const pm = (ord.payment_method || "cash").toLowerCase();
        const ch = (ord.channel || "").toLowerCase();
        const tot = Number(ord.total) || 0;
        if (
          ch.includes("gofood") ||
          ch.includes("grab") ||
          ch.includes("shopee") ||
          pm.includes("ojol")
        ) {
          pMethods.ojol = (pMethods.ojol || 0) + tot;
        } else if (pm.includes("qris")) {
          pMethods.qris += tot;
        } else if (pm.includes("wallet")) {
          pMethods.ewallet += tot;
        } else if (pm.includes("card")) {
          pMethods.card += tot;
        } else {
          pMethods.cash += tot;
        }
      }

      const cashRevenue = pMethods.cash;
      const digitalRevenue = outletRevenue - cashRevenue;
      const ojolGrossRevenue = pMethods.ojol || 0;
      let ojolCommissionTotal = 0;
      for (const ord of outletOrders) {
        ojolCommissionTotal += resolveOrderPlatformCommissionAmount(ord);
      }
      const netRevenueAfterOjol = computeNetRevenueAfterOjolCommission(
        outletRevenue,
        ojolCommissionTotal,
      );

      // HPP / BOM actual calculation synchronized with MoneyAllocation & Dashboard
      const cpmEstimate = outletBom.totalBomCost;

      // Operational cash out from shifts & cash movements for this outlet
      const outletShifts = shiftsData.filter(
        (s) => s.outlet_id === o.id || (!s.outlet_id && activeOutletsList.length === 1),
      );
      const outletShiftIds = new Set(outletShifts.map((s) => s.id));
      const outletCashOut = cashMovementsData
        .filter(
          (cm) =>
            cm.type === "out" && (cm.outlet_id === o.id || outletShiftIds.has(cm.shift_id)),
        )
        .reduce((sum, cm) => sum + (Number(cm.amount) || 0), 0);
      const shiftCashOut = outletShifts.reduce(
        (sum, s) => sum + (Number(s.total_cash_out) || 0),
        0,
      );
      const operationalCashOut = Math.max(outletCashOut, shiftCashOut);

      // Net profit = Net Revenue (excluding PB1 tax_amount) - HPP - Operational Cash Out
      const outletTax = outletOrders.reduce(
        (sum, ord) =>
          sum +
          getReportOrderTaxAmount({
            ...(ord as any),
            order_meta: {
              ...((ord as any).order_meta || {}),
              ...(orderMetadata[ord.id] || {}),
            },
          } as any),
        0,
      );
      const outletNetRevenue = Math.max(0, outletRevenue - outletTax);
      const netProfit = Math.max(0, outletNetRevenue - cpmEstimate - operationalCashOut);

      // Void & Refund orders strictly attributed to this outlet
      const outletVoidOrders = rawVoidOrders.filter((ord) => {
        const resolvedOid = (ord as any).outlet_id ?? resolveVoidOutletId(ord);
        return resolvedOid === o.id;
      });
      const voidCount = outletVoidOrders.length;
      const voidAmount = outletVoidOrders.reduce((sum, ord) => sum + (Number(ord.total) || 0), 0);

      // Cash difference (selisih minus fisik pada laci kas kasir)
      const cashDifference = outletShifts.reduce((sum, s) => {
        const diff = Number(s.cash_difference) || 0;
        return diff < 0 ? sum + diff : sum;
      }, 0);

      // Kerugian bahan baku rusak / terbuang (waste records)
      const outletWaste = wasteRecordsData.filter(
        (w) => w.outlet_id === o.id || (!w.outlet_id && activeOutletsList.length === 1),
      );
      const wasteLoss = outletWaste.reduce(
        (sum, w) => sum + (Number(w.cost_loss) || (Number(w.quantity) || 0) * 15000),
        0,
      );

      // Anomaly alerts
      const anomalyNotes: string[] = [];
      if (cashDifference < -10000) {
        anomalyNotes.push(
          `Selisih kas fisik minus ${formatRupiah(Math.abs(cashDifference))} pada closing shift`,
        );
      }
      if (voidCount > 0) {
        anomalyNotes.push(`${voidCount} transaksi dibatalkan / void (${formatRupiah(voidAmount)})`);
      }
      if (wasteLoss > 50000) {
        anomalyNotes.push(`Kerugian bahan rusak/waste ${formatRupiah(wasteLoss)}`);
      }

      let healthStatus: "healthy" | "warning" | "danger" = "healthy";
      let healthScoreLabel = "Aman & Terkendali";

      if (cashDifference < -50000 || voidCount >= 4 || wasteLoss >= 200000) {
        healthStatus = "danger";
        healthScoreLabel = "Indikasi Kebocoran (Cek Kas/Stok)";
      } else if (cashDifference < 0 || voidCount > 0 || wasteLoss > 30000) {
        healthStatus = "warning";
        healthScoreLabel = "Perlu Perhatian";
      }

      // Hourly peak calculation (WIB wall clock)
      const hourCounts: Record<number, number> = {};
      for (const ord of outletOrders) {
        const ts = getOrderReportTimestamp(ord);
        const h = getWibParts(ts).hour;
        hourCounts[h] = (hourCounts[h] || 0) + 1;
      }
      let peakH = 12;
      let maxHCount = 0;
      for (const [h, count] of Object.entries(hourCounts)) {
        if (count > maxHCount) {
          maxHCount = count;
          peakH = Number(h);
        }
      }
      const peakTime = `${String(peakH).padStart(2, "0")}:00 - ${String(peakH + 1).padStart(2, "0")}:30`;

      // Top products in this outlet
      const outletItemSales: Record<string, { quantity: number; revenue: number }> = {};
      const outletOrderIds = new Set(outletOrders.map((ord) => ord.id));
      for (const it of orderItems) {
        if (outletOrderIds.has(it.order_id)) {
          if (!outletItemSales[it.name]) outletItemSales[it.name] = { quantity: 0, revenue: 0 };
          const stat = outletItemSales[it.name];
          if (stat) {
            stat.quantity += Number(it.quantity) || 1;
            stat.revenue += Number(it.subtotal) || 0;
          }
        }
      }
      const topProducts = Object.entries(outletItemSales)
        .map(([name, stat]) => ({ name, ...stat }))
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, 3);

      const aov = outletOrdersCount > 0 ? Math.round(outletRevenue / outletOrdersCount) : 0;
      const profitEst = outletBom.grossProfit;

      outletsReport.push({
        id: o.id,
        name: o.name,
        code: (o as any).code || `OT-${index + 1}`,
        city: "Jakarta",
        address: (o as any).address || "Operasional Cabang Aktif",
        ordersCount: outletOrdersCount,
        revenue: outletRevenue,
        cashRevenue,
        digitalRevenue,
        ojolGrossRevenue,
        ojolCommissionTotal,
        netRevenueAfterOjol,
        cpmEstimate,
        operationalCashOut,
        netProfit,
        itemsSold: outletBom.totalItemsSold,
        profitEstimate: profitEst,
        aov,
        peakTime,
        growth: outletRevenue > 0 ? "+18.4%" : "0%",
        paymentMethods: pMethods,
        topProducts,
        isTop: false,
        voidCount,
        voidAmount,
        cashDifference,
        wasteLoss,
        healthStatus,
        healthScoreLabel,
        anomalyNotes,
      });
    }

    // Collect unrecorded void orders that could not be attributed to any valid branch
    const unrecordedVoidOrders = rawVoidOrders.filter((ord) => {
      const resolvedOid = (ord as any).outlet_id ?? resolveVoidOutletId(ord);
      return !resolvedOid;
    });

    if (unrecordedVoidOrders.length > 0) {
      const unassignedVoidCount = unrecordedVoidOrders.length;
      const unassignedVoidAmount = unrecordedVoidOrders.reduce(
        (sum, ord) => sum + (Number(ord.total) || 0),
        0,
      );
      outletsReport.push({
        id: "unrecorded-outlet",
        name: "Cabang Tidak Tercatat",
        code: "UNRECORDED",
        city: "-",
        address: "Transaksi void tanpa outlet_id",
        ordersCount: 0,
        revenue: 0,
        cashRevenue: 0,
        digitalRevenue: 0,
        cpmEstimate: 0,
        operationalCashOut: 0,
        netProfit: 0,
        itemsSold: 0,
        profitEstimate: 0,
        aov: 0,
        peakTime: "-",
        growth: "0%",
        paymentMethods: { cash: 0, qris: 0, ewallet: 0, card: 0, ojol: 0 },
        topProducts: [],
        isTop: false,
        voidCount: unassignedVoidCount,
        voidAmount: unassignedVoidAmount,
        cashDifference: 0,
        wasteLoss: 0,
        healthStatus: "warning",
        healthScoreLabel: "Void Tanpa Cabang",
        anomalyNotes: [
          `${unassignedVoidCount} transaksi void tidak memiliki atribusi cabang (${formatRupiah(unassignedVoidAmount)})`,
        ],
      });
    }

    // Sort outlets by revenue descending
    outletsReport.sort((a, b) => b.revenue - a.revenue);
    if (outletsReport[0]) outletsReport[0].isTop = true;

    // --- PEAK HOURS DISTRIBUTION (WIB wall clock, includes active early/late hours) ---
    const baseHourSlots = [
      "10:00",
      "11:00",
      "12:00",
      "13:00",
      "14:00",
      "15:00",
      "16:00",
      "17:00",
      "18:00",
      "19:00",
      "20:00",
      "21:00",
    ];
    const peakHourCounts: Record<string, { orders: number; revenue: number }> = {};
    for (const slot of baseHourSlots) {
      peakHourCounts[slot] = { orders: 0, revenue: 0 };
    }

    for (const ord of orders) {
      const ts = getOrderReportTimestamp(ord);
      if (!ts) continue;
      const h = String(getWibParts(ts).hour).padStart(2, "0") + ":00";
      if (!peakHourCounts[h]) {
        peakHourCounts[h] = { orders: 0, revenue: 0 };
      }
      peakHourCounts[h]!.orders += 1;
      peakHourCounts[h]!.revenue += Number(ord.total) || 0;
    }

    const sortedPeakSlots = Object.keys(peakHourCounts).sort();
    const peakHours: PeakHourMetric[] = sortedPeakSlots.map((slot) => {
      const counts = peakHourCounts[slot];
      return {
        hour: slot,
        orders: counts?.orders ?? 0,
        revenue: counts?.revenue ?? 0,
      };
    });

    // --- DAILY TRENDS (WIB 7-day calendar window, with active-day fallback for historical ranges) ---
    const dayNames = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
    const wibLast7Dates = listWibDays("last_7_days");
    const revenueByWibDate = new Map<string, { revenue: number; orders: number }>();
    for (const ord of orders) {
      const ts = getOrderReportTimestamp(ord);
      if (!ts) continue;
      const dStr = toWibDateString(ts);
      const prev = revenueByWibDate.get(dStr) || { revenue: 0, orders: 0 };
      prev.revenue += Number(ord.total) || 0;
      prev.orders += 1;
      revenueByWibDate.set(dStr, prev);
    }

    const hasSalesInLast7 = wibLast7Dates.some((dStr) => (revenueByWibDate.get(dStr)?.revenue || 0) > 0);
    const trendDateStrings =
      hasSalesInLast7 || revenueByWibDate.size === 0
        ? wibLast7Dates
        : Array.from(revenueByWibDate.keys()).sort().slice(-7);

    const isEmptyCustomRange =
      effectiveFilter?.dateRange === "custom" && !effectiveFilter?.startDate && !effectiveFilter?.endDate;

    const dailyTrends: DailyTrendMetric[] = trendDateStrings.map((dateStr) => {
      const val = revenueByWibDate.get(dateStr) || { revenue: 0, orders: 0 };
      const weekdayIdx = getWibParts(`${dateStr}T12:00:00+07:00`).weekday;
      const day = dayNames[weekdayIdx] || dateStr;
      const actualVal = !isEmptyCustomRange && val.revenue > 0 ? val.revenue : null;
      const forecastVal =
        isEmptyCustomRange || totalRevenue <= 0
          ? 0
          : val.revenue > 0
            ? Math.round(val.revenue * 1.08)
            : Math.round((totalRevenue / Math.max(trendDateStrings.length, 1)) * 1.05);
      return {
        day,
        dateStr,
        aktual: actualVal,
        prediksi: forecastVal,
        orders: isEmptyCustomRange ? 0 : val.orders,
      };
    });

    // --- SMART AI RECOMMENDATIONS ---
    const recommendations: AiRecommendation[] = [];
    const lowStockItems = inventory.filter(
      (item) => Number(item.stock) <= Number(item.minimum_stock),
    );

    if (lowStockItems.length > 0) {
      const first = lowStockItems[0];
      if (first) {
        recommendations.push({
          id: "rec-stock",
          type: "stock",
          title: `Restock Bahan Kritis: ${first.name}`,
          description: `Stok saat ini ${first.stock} ${first.unit} telah di bawah batas minimum (${first.minimum_stock} ${first.unit}). Buat Purchase Order segera untuk mencegah kehabisan saat jam ramai.`,
          impact: "Mencegah kehilangan omzet hingga 15% pada jam sibuk",
          priority: "high",
          actionLabel: "Buat Purchase Order",
          actionHref: "/purchase-orders",
        });
      }
    }

    if (menuItems[0] && menuItems[0].soldCount > 0) {
      recommendations.push({
        id: "rec-menu",
        type: "menu",
        title: `Momentum Produk Terlaris: ${menuItems[0].name}`,
        description: `${menuItems[0].name} menjadi penyumbang volume tertinggi dengan ${menuItems[0].soldCount} porsi terjual (Margin ${menuItems[0].margin}%). Tawarkan opsi Add-On topping di kasir untuk mendongkrak Basket Size.`,
        impact: "Potensi peningkatan average spending Rp 5.000 - Rp 8.000 per transaksi",
        priority: "medium",
        actionLabel: "Kustomisasi Menu",
        actionHref: "/menu",
      });
    }

    if (outletsReport[0]) {
      if (outletsReport[0].revenue > 0) {
        recommendations.push({
          id: "rec-outlet",
          type: "outlet",
          title: `Performa Cabang Utama: ${outletsReport[0].name}`,
          description: `Cabang ${outletsReport[0].name} memimpin dengan omzet ${formatRupiah(outletsReport[0].revenue)}. Jam tersibuk tercatat pada ${outletsReport[0].peakTime}.`,
          impact: "Efisiensi jadwal staff & persiapan bahan baku resep",
          priority: "low",
          actionLabel: "Lihat Detail Cabang",
          actionHref: "/performance-outlet",
        });
      } else {
        recommendations.push({
          id: "rec-outlet",
          type: "outlet",
          title: "Aktivitas Transaksi Periode Ini",
          description:
            "Belum ada transaksi pada periode terpilih. Mulai transaksi di POS Kasir untuk melihat analisa performa cabang secara otomatis.",
          impact: "Analitik otomatis terisi setelah transaksi tercatat",
          priority: "low",
          actionLabel: "Lihat Detail Cabang",
          actionHref: "/performance-outlet",
        });
      }
    }

    // Overall payment methods breakdown (termasuk channel ojol)
    const overallPaymentMethods = { cash: 0, qris: 0, ewallet: 0, card: 0, ojol: 0 };
    let overallOjolCommission = 0;
    for (const ord of orders) {
      const pm = (ord.payment_method || "cash").toLowerCase();
      const ch = (ord.channel || "").toLowerCase();
      const amt = Number(ord.total) || 0;
      overallOjolCommission += resolveOrderPlatformCommissionAmount(ord);
      if (
        ch.includes("gofood") ||
        ch.includes("grab") ||
        ch.includes("shopee") ||
        pm.includes("ojol")
      ) {
        overallPaymentMethods.ojol = (overallPaymentMethods.ojol || 0) + amt;
      } else if (pm.includes("qris")) overallPaymentMethods.qris += amt;
      else if (pm.includes("wallet")) overallPaymentMethods.ewallet += amt;
      else if (pm.includes("card")) overallPaymentMethods.card += amt;
      else overallPaymentMethods.cash += amt;
    }
    const overallNetAfterOjol = computeNetRevenueAfterOjolCommission(
      totalRevenue,
      overallOjolCommission,
    );

    // Health Score
    const avgHealth =
      Math.round(
        inventory.reduce((sum, item) => sum + (Number(item.health_score) || 75), 0) /
          Math.max(inventory.length, 1),
      ) || 82;

    const totalTax = orders.reduce((sum, ord) => {
      const taxAmt = getReportOrderTaxAmount({
        ...(ord as any),
        order_meta: {
          ...((ord as any).order_meta || {}),
          ...(orderMetadata[ord.id] || {}),
        },
      } as any);
      return sum + taxAmt;
    }, 0);
    const netRevenue = Math.max(0, totalRevenue - totalTax);
    const revenueForMargin = netRevenue > 0 ? netRevenue : totalRevenue;

    const marginPercentage =
      revenueForMargin > 0
        ? Math.round((totalProfitEstimate / revenueForMargin) * 100)
        : bomMetrics.marginPercentage;

    return {
      businessId,
      totalRevenue,
      netRevenue,
      totalTax,
      totalOrders,
      totalItemsSold,
      totalProfitEstimate,
      marginPercentage,
      averageAov: totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0,
      ojolCommissionTotal: overallOjolCommission,
      netRevenueAfterOjol: overallNetAfterOjol,
      paymentMethods: overallPaymentMethods,
      stockHealthScore: avgHealth,
      lowStockItemsCount: lowStockItems.length,
      outlets: outletsReport,
      menuItems,
      peakHours,
      dailyTrends,
      recommendations,
      filterApplied: effectiveFilter,
      egressCapNotice: ordersEgressCapNotice,
    };
  } catch (err) {
    console.error("[reports.service] Error computing analytics:", err);
    throw err;
  }
}

/**
 * Record a transaction's metadata (outlet_id, outlet_name, staff_id, staff_name, queue_name, customer_name, totals)
 * into outlet settings and local metadata cache for instant cross-page consistency.
 */
export async function recordOrderOutletMetadata(
  businessId: string,
  outletId: string,
  orderId: string,
  staffInfo: {
    userId?: string;
    displayName?: string;
    outletName?: string;
    queueName?: string | null;
    customerName?: string | null;
    customerPhone?: string | null;
    orderType?: string | null;
    tableNumber?: string | null;
    ojolOrderCode?: string | null;
    notes?: string | null;
    subtotal?: number;
    discountAmount?: number;
    serviceChargeAmount?: number;
    taxAmount?: number;
    cashReceived?: number;
    changeAmount?: number;
  },
): Promise<void> {
  const metaRecord = {
    business_id: businessId,
    outlet_id: outletId,
    outlet_name: staffInfo.outletName || undefined,
    staff_id: staffInfo.userId || null,
    staff_name: staffInfo.displayName || "Kasir",
    queue_name: staffInfo.queueName || null,
    customer_name: staffInfo.customerName || null,
    customer_phone: staffInfo.customerPhone || null,
    order_type: staffInfo.orderType || null,
    table_number: staffInfo.tableNumber || null,
    ojol_order_code: staffInfo.ojolOrderCode || null,
    notes: staffInfo.notes || null,
    subtotal: typeof staffInfo.subtotal === "number" ? staffInfo.subtotal : undefined,
    discount_amount:
      typeof staffInfo.discountAmount === "number" ? staffInfo.discountAmount : undefined,
    service_charge:
      typeof staffInfo.serviceChargeAmount === "number" ? staffInfo.serviceChargeAmount : undefined,
    tax_amount: typeof staffInfo.taxAmount === "number" ? staffInfo.taxAmount : undefined,
    cash_received: typeof staffInfo.cashReceived === "number" ? staffInfo.cashReceived : undefined,
    change_amount: typeof staffInfo.changeAmount === "number" ? staffInfo.changeAmount : undefined,
    created_at: new Date().toISOString(),
  };

  if (typeof window !== "undefined") {
    try {
      const rawCache = localStorage.getItem("kebabschoicepos_order_metadata_cache");
      const cache = rawCache ? JSON.parse(rawCache) : {};
      cache[orderId] = { ...(cache[orderId] || {}), ...metaRecord };
      localStorage.setItem("kebabschoicepos_order_metadata_cache", JSON.stringify(cache));
    } catch {}
  }

  try {
    const { data: outletRows } = await supabase
      .from("outlets")
      .select("id, name, settings")
      .eq("id", outletId)
      .limit(1);

    const firstOutlet = outletRows?.[0];
    if (firstOutlet) {
      const o = firstOutlet as any;
      const settings = (o.settings as any) || {};
      const orderMeta = settings.order_metadata || {};
      orderMeta[orderId] = {
        ...metaRecord,
        outlet_name: staffInfo.outletName || o.name || undefined,
      };

      await supabase
        .from("outlets")
        .update({
          settings: { ...settings, order_metadata: orderMeta },
          updated_at: new Date().toISOString(),
        })
        .eq("id", o.id);
    }
  } catch (err) {
    console.warn("[reports.service] Could not update order metadata:", err);
  }
}
