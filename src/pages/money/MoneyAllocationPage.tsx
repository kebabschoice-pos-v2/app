import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Wallet,
  Coins,
  TrendingUp,
  Receipt,
  ShoppingCart,
  DollarSign,
  ArrowDownRight,
  ArrowUpRight,
  Store,
  RefreshCw,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  PiggyBank,
  Boxes,
  Zap,
  Building,
  History,
  FileSpreadsheet,
  Settings,
  PackagePlus,
  Users,
  Banknote,
  ArrowDownLeft,
  Calendar,
  ChevronDown,
  ChevronRight,
  ReceiptText,
} from "lucide-react";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatRupiah, type Snapshot } from "@/components/kebabschoicepos/data";
import {
  getComprehensiveAnalytics,
  isDateWithinFilter,
  resolveAllReportBusinessIds,
  resolveFilterDateBounds,
  type BusinessAnalyticsSummary,
  type DateRangePreset,
} from "@/services/reports.service";
import { fetchInChunks, DEFAULT_CHUNK_SIZE } from "@/lib/supabase-pagination";
import {
  deduplicateSalesOrders,
  normalizeSalesOrderNumberKey,
} from "@/lib/sales-order-dedupe";
import {
  fetchSalesOrdersForAccessibleBusinesses,
  resolveSalesOrderBusinessId,
} from "@/services/sales-orders.service";
import { getOutletList } from "@/services/outlet.service";
import {
  buildOrderMetadataFromItemRows,
  filterRevenueOrders,
  filterReportOrdersByOutlet,
  getOrderReportTimestamp,
  getReportOrderTaxAmount,
  isRevenueOrderStatus,
  enrichReportOrderWithMergedMetadata,
  mergeReportOrderMetadataMaps,
  sumReportOrderRevenue,
} from "@/lib/order-reporting";
import {
  getManagerPermissions,
  type ManagerPermissions,
} from "@/services/manager-permissions.service";
import {
  getInventoryItems,
  getStockMovements,
  createInventoryItem,
  recordStockIn,
  loadBranchMoneyLedger,
  saveBranchMoneyLedger,
  type InventoryItemDetail,
  type StockMovementRecord,
} from "@/services/inventory.service";
import { getHRStaffProfiles, type StaffProfile, type StaffPayroll } from "@/services/hr.service";
import { isOwnerAccount, isOutletDeviceAccount } from "@/services/staff.service";
import {
  convertRecipeToInventoryQuantity,
  convertStockMovementToInventoryQuantity,
  getMenuItems,
  resolveActiveBusinessId,
} from "@/services/menu.service";
import {
  accumulatePerInventoryBomFromOrders,
  estimateOrdersBomMetrics,
  normalizeOrderOutletId,
  resolveInventoryIngredientParams,
  resolvePrimaryOutletId,
} from "@/lib/bom-analytics";
import { computeStockYieldEquivalent } from "@/lib/inventory-yield-display";
import { sumReportOrderNetRevenue } from "@/lib/order-reporting";
import {
  applyManualTopUpToPocket,
  buildOperationalDaysByOutlet,
  computeLabaBersihRiilWaterfall,
  computeOperationalPockets,
  getOperationalDaysForOutlet,
  matchOpPocket,
  type OpPocketLike,
} from "@/lib/money/operationalPockets";

export interface PackConfig {
  pack_size: number;
  pack_price: number;
}

export interface BranchAllocationRatio {
  operationalPct: number; // default 30
  ownerPct: number; // default 70
}

export interface OperationalExpensePocket {
  id: string;
  outlet_id?: string;
  outlet_name?: string;
  name: string;
  category: "kios" | "listrik" | "parkir" | "operasional_lain";
  target_monthly?: number; // target nominal bulanan (misal Rp 1.000.000)
  daily_allocation: number; // alokasi target per hari (misal 50.000)
  days_collected?: number; // jumlah hari terkumpul
  accumulated_balance: number; // saldo tabungan terkumpul
  last_paid_date?: string;
  total_paid: number;
  manual_stash?: number; // penambahan manual (legacy)
  manualTopUpAmount?: number; // sisihkan manual per pos
  last_daily_stash_date?: string;
}

export interface CashMovementRecord {
  id: string;
  shiftId?: string;
  type: "in" | "out";
  amount: number;
  notes?: string;
  timestamp: string;
  outlet_id?: string;
  outlet_name?: string;
}

export interface MoneyAllocationHistoryItem {
  id: string;
  outlet_id: string;
  outlet_name: string;
  type: "belanja_bahan" | "bayar_operasional" | "bayar_gaji" | "suntik_saldo" | "belanja_po";
  title: string;
  amount: number;
  timestamp: string;
  note?: string;
  /** Referensi Purchase Order untuk potongan celengan dari PO. */
  po_id?: string | null;
  po_number?: string | null;
  reference_id?: string | null;
  /** Selisih yang ditutup dari kas/modal saat saldo celengan tidak cukup. */
  cash_shortfall?: number;
}

interface MoneyAllocationSettings {
  pack_configs?: Record<string, PackConfig>;
  spent_amounts?: Record<string, number>;
  manual_added?: Record<string, number>;
  opPockets?: OperationalExpensePocket[];
  salary_paid?: Record<string, number>;
  history?: MoneyAllocationHistoryItem[];
}

const STORAGE_KEY = "kebabschoicepos_money_allocation";

/**
 * Batas waktu rilis spinner. Timer ini hanya boleh mematikan loading; seluruh state
 * omzet/transaksi tetap di-commit oleh loadData setelah Promise.allSettled selesai.
 */
const MONEY_ALLOCATION_SAFETY_TIMEOUT_MS = 5000;

function withTimeout<T>(promise: PromiseLike<T>, ms = 5000, fallback: T): Promise<T> {
  const safeMs = Math.min(Math.max(500, ms), 5000);
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, safeMs);
    Promise.resolve(promise)
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

function getSettledValue<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === "fulfilled" && result.value !== undefined ? result.value : fallback;
}

export function MoneyAllocationPage({
  snapshot,
  onRefresh,
}: {
  snapshot?: Snapshot;
  onRefresh?: () => Promise<void> | void;
}) {
  const [selectedOutletId, setSelectedOutletId] = useState<string>("all");
  const [dateRange, setDateRange] = useState<DateRangePreset>("today");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [bomCelenganOpen, setBomCelenganOpen] = useState(false);
  const [opCelenganOpen, setOpCelenganOpen] = useState(false);
  const [salaryCelenganOpen, setSalaryCelenganOpen] = useState(false);

  const moneyPeriodFilter = useMemo(
    () => ({
      dateRange,
      outletId: selectedOutletId,
      ...(dateRange === "custom"
        ? { startDate: startDate || undefined, endDate: endDate || undefined }
        : {}),
    }),
    [dateRange, selectedOutletId, startDate, endDate],
  );
  const [managerPermissions, setManagerPermissions] = useState<ManagerPermissions | null>(null);
  const [userRole, setUserRole] = useState<string>("owner");
  const [loading, setLoading] = useState(true);
  const [hasLoadedData, setHasLoadedData] = useState(false);
  const [analytics, setAnalytics] = useState<BusinessAnalyticsSummary | null>(null);

  // Real Inventory & Movement Data
  const [inventoryList, setInventoryList] = useState<InventoryItemDetail[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);

  // Dual-Engine: Sales orders & Menu Recipes (seeded from snapshot so initial render is never empty when snapshot exists)
  const [salesOrders, setSalesOrders] = useState<any[]>(() =>
    (snapshot?.orders || []).filter(
      (o: any) =>
        (!o?.business_id || !snapshot?.businessId || o.business_id === snapshot.businessId) &&
        isRevenueOrderStatus(o?.status),
    ),
  );

  useEffect(() => {
    if (salesOrders.length === 0 && snapshot?.orders && snapshot.orders.length > 0) {
      const seeded = snapshot.orders.filter(
        (o: any) =>
          (!o?.business_id || !snapshot?.businessId || o.business_id === snapshot.businessId) &&
          isRevenueOrderStatus(o?.status),
      );
      if (seeded.length > 0) {
        setSalesOrders(seeded);
      }
    }
  }, [snapshot?.orders, snapshot?.businessId, salesOrders.length]);
  const [menuProducts, setMenuProducts] = useState<any[]>([]);
  const [orderMetaMap, setOrderMetaMap] = useState<Record<string, any>>({});
  const [menuRecipes, setMenuRecipes] = useState<Record<string, any>>({});

  // Staff HR & Cash Movements
  const [staffProfiles, setStaffProfiles] = useState<StaffProfile[]>([]);
  const [salaryPaid, setSalaryPaid] = useState<Record<string, number>>({});
  const [cashMovements, setCashMovements] = useState<CashMovementRecord[]>([]);

  // Persistent settings (Pack configs & expenses)
  const [packConfigs, setPackConfigs] = useState<Record<string, PackConfig>>({});
  const [spentAmounts, setSpentAmounts] = useState<Record<string, number>>({});
  const [manualAdded, setManualAdded] = useState<Record<string, number>>({});
  const [opPockets, setOpPockets] = useState<OperationalExpensePocket[]>([]);
  const [history, setHistory] = useState<MoneyAllocationHistoryItem[]>([]);

  // Modals
  const [isAddingItemModal, setIsAddingItemModal] = useState(false);
  const [newItemName, setNewItemName] = useState("");
  const [newItemCategory, setNewItemCategory] = useState("Bahan Baku Kebab");
  const [newItemUnit, setNewItemUnit] = useState("pcs");
  const [newItemInitialStock, setNewItemInitialStock] = useState<number>(0);
  const [newItemPackSize, setNewItemPackSize] = useState<number>(20);
  const [newItemPackPrice, setNewItemPackPrice] = useState<number>(20000);
  const [savingNewItem, setSavingNewItem] = useState(false);

  // Pack Config Edit Modal
  const [editingPackItem, setEditingPackItem] = useState<InventoryItemDetail | null>(null);
  const [editPackSize, setEditPackSize] = useState<number>(1);
  const [editPackPrice, setEditPackPrice] = useState<number>(0);

  // Spend Modal (Belanja Bahan)
  const [spendingItem, setSpendingItem] = useState<{
    item: InventoryItemDetail;
    pack_size: number;
    pack_price: number;
    unit_cost: number;
    accumulated_balance: number;
    canBuyPacks: number;
  } | null>(null);
  const [spendPacks, setSpendPacks] = useState<number>(1);
  const [spendNote, setSpendNote] = useState<string>("");
  const [spendingLoading, setSpendingLoading] = useState(false);

  // Top-Up / Suntik Saldo Modal (Owner Capital Injection)
  const [topUpModalOpen, setTopUpModalOpen] = useState(false);
  const [topUpItem, setTopUpItem] = useState<{
    item: InventoryItemDetail;
    accumulated_balance: number;
    totalEarned: number;
    spent: number;
    added: number;
    unit_cost: number;
    pack_price: number;
  } | null>(null);
  const [topUpAmount, setTopUpAmount] = useState<number>(100000);
  const [topUpSource, setTopUpSource] = useState<
    "owner_capital" | "branch_profit" | "owner_profit" | "emergency_fund"
  >("owner_capital");
  const [topUpNote, setTopUpNote] = useState<string>("");
  const [topUpLoading, setTopUpLoading] = useState(false);

  // Pay Op Modal
  const [payOpModal, setPayOpModal] = useState<OperationalExpensePocket | null>(null);
  const [payOpAmount, setPayOpAmount] = useState<number>(0);
  const [payOpNote, setPayOpNote] = useState<string>("");
  const [payOpLoading, setPayOpLoading] = useState(false);
  const payOpSubmittingRef = useRef(false);

  const [opTopUpModal, setOpTopUpModal] = useState<OperationalExpensePocket | null>(null);
  const [opTopUpAmount, setOpTopUpAmount] = useState<number>(0);
  const [opTopUpLoading, setOpTopUpLoading] = useState(false);

  // Pay Salary Modal
  const [paySalaryModal, setPaySalaryModal] = useState(false);
  const [paySalaryAmount, setPaySalaryAmount] = useState<number>(0);
  const [paySalaryNote, setPaySalaryNote] = useState<string>("");
  const [payingSalaryLoading, setPayingSalaryLoading] = useState(false);

  // Add Op Pocket
  const [isAddingOp, setIsAddingOp] = useState(false);
  const [newOpOutletId, setNewOpOutletId] = useState<string>("");
  const [newOpName, setNewOpName] = useState("");
  const [newOpCategory, setNewOpCategory] = useState<OperationalExpensePocket["category"]>("kios");
  const [newOpMonthly, setNewOpMonthly] = useState<number>(1000000);
  const [newOpDaily, setNewOpDaily] = useState<number>(50000);

  // Per-Branch Operational vs Owner Allocation Ratio (default 30% / 70%)
  const [branchRatios, setBranchRatios] = useState<Record<string, BranchAllocationRatio>>({});
  const [isRatioModalOpen, setIsRatioModalOpen] = useState(false);
  const [ratioModalOutletId, setRatioModalOutletId] = useState<string>("");
  const [editOpRatioPct, setEditOpRatioPct] = useState<number>(30);
  const [savingRatio, setSavingRatio] = useState(false);

  const [fetchedOutlets, setFetchedOutlets] = useState<
    Array<{
      id: string;
      name: string;
      code?: string;
      address?: string;
      active?: boolean;
      settings?: any;
    }>
  >([]);

  const outletsList = useMemo(() => {
    const map = new Map<string, any>();
    for (const o of fetchedOutlets) {
      if (o?.id) map.set(o.id, o);
    }
    for (const o of snapshot?.outlets || []) {
      if (o?.id && !map.has(o.id)) {
        const s = (
          (o as any).settings && typeof (o as any).settings === "object" ? (o as any).settings : {}
        ) as any;
        if (s.archived === true || s.deleted_at) continue;
        map.set(o.id, o);
      }
    }
    return Array.from(map.values());
  }, [fetchedOutlets, snapshot?.outlets]);

  useEffect(() => {
    const defaultOutId =
      selectedOutletId !== "all"
        ? selectedOutletId
        : resolvePrimaryOutletId(outletsList) || outletsList[0]?.id || "";
    if (defaultOutId) {
      setNewOpOutletId(defaultOutId);
      if (!ratioModalOutletId) {
        setRatioModalOutletId(defaultOutId);
      }
    }
  }, [selectedOutletId, outletsList, ratioModalOutletId]);

  // Clean old dummy data from localStorage if found
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          // If contains legacy dummy bomPockets with hardcoded dummy items, clean them
          if (
            parsed &&
            Array.isArray(parsed.bomPockets) &&
            parsed.bomPockets.some((b: any) => b.id?.startsWith("bom-"))
          ) {
            delete parsed.bomPockets;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          }
        }
      } catch {}
    }
  }, []);

  const loadRequestIdRef = useRef(0);
  // Tracks whether loadData already committed the real omzet/transaksi state for this page.
  // The safety timer must never publish an "empty" KPI view before this turns true.
  const moneyAllocationCommittedRef = useRef(false);

  const loadData = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    moneyAllocationCommittedRef.current = false;
    try {
      setLoading(true);

      // Resolve businessId via the shared resolver (identical to Dashboard / Orders / Insight).
      // Sesi sebelumnya sempat memakai getSession() mentah yang tidak divalidasi, sehingga
      // businessId bisa kosong/salah dan omzet tampil Rp 0.
      let bId = snapshot?.businessId || "";
      if (!bId) {
        bId = await withTimeout(resolveSalesOrderBusinessId(snapshot?.businessId), 3000, "");
      }
      if (!bId) {
        bId = await withTimeout(resolveActiveBusinessId(), 3000, "");
      }

      if (bId && typeof window !== "undefined") {
        try {
          localStorage.setItem("kebabschoicepos_active_business_id", bId);
        } catch {}
      }

      const activeRole =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_user_role") || "owner"
          : "owner";

      const allBizIds = await withTimeout(
        resolveAllReportBusinessIds(bId || undefined),
        3000,
        bId ? [bId] : [],
      );
      const targetBizIds = bId ? [bId] : allBizIds;
      if (!bId && targetBizIds[0]) {
        bId = targetBizIds[0];
      }

      if (!bId || targetBizIds.length === 0) {
        if (requestId === loadRequestIdRef.current) {
          setHasLoadedData(true);
          setLoading(false);
        }
        return;
      }

      const periodFilter = moneyPeriodFilter;
      const { startIso: periodStartIso, endIso: periodEndIso } =
        resolveFilterDateBounds(periodFilter);
      const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
      const scopedSnapshotOrders = (snapshot?.orders || []).filter(
        (o: any) => !o?.business_id || targetBizIds.includes(o.business_id),
      );

      const fetchPeriodOrders = async () => {
        if (isOffline) {
          return {
            data: scopedSnapshotOrders,
            error: null,
            pages: 0,
            truncated: false,
          };
        }
        const result = await fetchSalesOrdersForAccessibleBusinesses(bId, {
          filter: periodFilter,
          includeFinancialMetadata: true,
        });
        if (!result.error) return result;
        console.error(
          "[MoneyAllocationPage] fetchSalesOrdersForAccessibleBusinesses failed, falling back to snapshot orders:",
          result.error,
        );
        return { data: scopedSnapshotOrders, error: null, pages: 0, truncated: false };
      };

      let cmQuery = supabase
        .from("cash_movements" as any)
        .select("*")
        .in("business_id", targetBizIds);
      if (periodStartIso) {
        cmQuery = cmQuery.gte("created_at", periodStartIso);
      }
      if (periodEndIso) {
        cmQuery = cmQuery.lte("created_at", periodEndIso);
      }

      let payrollQuery = supabase
        .from("staff_payrolls" as any)
        .select("*")
        .in("business_id", targetBizIds);

      let directInvQuery = supabase
        .from("inventory_items")
        .select("*")
        .in("business_id", targetBizIds)
        .order("name", { ascending: true });

      let posShiftsQuery = supabase
        .from("pos_shifts" as any)
        .select("id, outlet_id, status")
        .in("business_id", targetBizIds);

      let directStaffProfilesQuery = supabase
        .from("staff_profiles" as any)
        .select("*")
        .in("business_id", targetBizIds);

      // 1. Fetch independent resources in parallel; period sales queries must finish completely.
      const [
        permsSettled,
        resAnalyticsSettled,
        invItemsSettled,
        movementsSettled,
        hrProfilesSettled,
        dbCmSettled,
        dbOrdersSettled,
        outletDataSettled,
        menuItemsSettled,
        branchLedgerSettled,
        dbPayrollsSettled,
        unifiedOutletsSettled,
        directInvSettled,
        _posShiftsSettled,
        directStaffProfilesSettled,
      ] = await Promise.allSettled([
        withTimeout(getManagerPermissions(bId, selectedOutletId), 4000, null),
        isOffline
          ? Promise.resolve(null)
          : withTimeout(
              getComprehensiveAnalytics(bId, {
                outletId: selectedOutletId,
                dateRange,
                startDate: dateRange === "custom" ? startDate || undefined : undefined,
                endDate: dateRange === "custom" ? endDate || undefined : undefined,
              }),
              4500,
              null,
            ),
        withTimeout(getInventoryItems(bId), 4500, [] as InventoryItemDetail[]),
        withTimeout(getStockMovements(bId), 4500, [] as StockMovementRecord[]),
        withTimeout(getHRStaffProfiles(bId), 4500, [] as StaffProfile[]),
        withTimeout(Promise.resolve(cmQuery), 4000, { data: [] as any[] } as any),
        withTimeout(
          fetchPeriodOrders().then((res) => ({
            data: res.data,
            error: res.error,
          })),
          4500,
          { data: scopedSnapshotOrders, error: null },
        ),
        withTimeout(
          Promise.resolve(
            supabase
              .from("outlets")
              .select("id, name, code, address, is_active, settings")
              .in("business_id", targetBizIds),
          ),
          4000,
          { data: [] as any[] } as any,
        ),
        withTimeout(getMenuItems({ businessId: bId }), 4500, [] as any[]),
        withTimeout(loadBranchMoneyLedger(selectedOutletId), 4000, null),
        withTimeout(Promise.resolve(payrollQuery), 4000, { data: [] as any[] } as any),
        withTimeout(getOutletList(bId), 4000, []),
        withTimeout(Promise.resolve(directInvQuery), 4000, { data: [] as any[] } as any),
        withTimeout(Promise.resolve(posShiftsQuery), 4000, { data: [] as any[] } as any),
        withTimeout(Promise.resolve(directStaffProfilesQuery), 4000, { data: [] as any[] } as any),
      ]);

      const perms = getSettledValue(permsSettled, null);
      const resAnalytics = getSettledValue(resAnalyticsSettled, null);
      const invItemsFromApi = getSettledValue(invItemsSettled, [] as InventoryItemDetail[]);
      const movements = getSettledValue(movementsSettled, [] as StockMovementRecord[]);
      const hrProfiles = getSettledValue(hrProfilesSettled, [] as StaffProfile[]);
      const dbCmResponse = getSettledValue(dbCmSettled, { data: [] as any[] });
      const dbOrdersResponse = getSettledValue(dbOrdersSettled, {
        data: [] as any[],
        error: null,
      });
      if (!isOffline && dbOrdersSettled.status === "rejected") {
        console.warn(
          "[MoneyAllocationPage] period sales_orders fetch rejected; using snapshot orders:",
          dbOrdersSettled.reason,
        );
      }
      const outletDataResponse = getSettledValue(outletDataSettled, { data: [] as any[] });
      const menuItemsFromApi = getSettledValue(menuItemsSettled, [] as any[]);
      const branchLedgerData = getSettledValue(branchLedgerSettled, null);
      const dbPayrollsResponse = getSettledValue(dbPayrollsSettled, { data: [] as any[] });
      const unifiedOutlets = getSettledValue(unifiedOutletsSettled, []);
      const directInvResponse = getSettledValue(directInvSettled, { data: [] as any[] });
      const directStaffProfilesResponse = getSettledValue(directStaffProfilesSettled, {
        data: [] as any[],
      });

      // Build resolvedOutlets locally WITHOUT mutating fetchedOutlets mid-flight
      let nextFetchedOutlets: Array<{
        id: string;
        name: string;
        code?: string;
        address?: string;
        active?: boolean;
        settings?: any;
      }> = [];
      if (unifiedOutlets && unifiedOutlets.length > 0) {
        nextFetchedOutlets = unifiedOutlets.map((o) => ({
          id: o.id,
          name: o.name || o.outlet_name,
          code: o.code,
          address: o.address,
          active: o.active,
          settings: (o as any).settings || {},
        }));
      } else if (Array.isArray(outletDataResponse?.data) && outletDataResponse.data.length > 0) {
        nextFetchedOutlets = (outletDataResponse.data as any[])
          .filter((o) => !(o.settings as any)?.archived && !(o.settings as any)?.deleted_at)
          .map((o) => ({
            id: o.id,
            name: o.name,
            code: o.code,
            address: o.address,
            active: o.active !== false,
            settings: o.settings || {},
          }));
      }
      const effectiveOutletsForLoad =
        nextFetchedOutlets.length > 0 ? nextFetchedOutlets : snapshot?.outlets || [];

      // Fast direct Supabase inventory_items fallback if /api/inventory timed out or returned empty
      let invItems: InventoryItemDetail[] = invItemsFromApi;
      if (invItems.length === 0) {
        const rawDirectRows: any[] =
          Array.isArray(directInvResponse?.data) && directInvResponse.data.length > 0
            ? directInvResponse.data
            : Array.isArray((snapshot as any)?.inventory)
              ? (snapshot as any).inventory
              : [];

        const archivedOutletIds = new Set<string>();
        const activeOutletMap = new Map<string, string>();
        const mergedItemMeta: Record<string, any> = {};
        for (const o of (outletDataResponse?.data || effectiveOutletsForLoad || []) as any[]) {
          const s = (o?.settings && typeof o.settings === "object" ? o.settings : {}) as any;
          if (s.archived === true || s.deleted_at) {
            if (o?.id) archivedOutletIds.add(o.id);
          } else if (o?.id) {
            activeOutletMap.set(o.id, o.name || o.outlet_name || "Cabang");
          }
          if (s.procurement?.item_meta && typeof s.procurement.item_meta === "object") {
            Object.assign(mergedItemMeta, s.procurement.item_meta);
          }
        }

        const primaryOutId = resolvePrimaryOutletId(effectiveOutletsForLoad);
        const primaryOutName =
          (primaryOutId ? activeOutletMap.get(primaryOutId) : null) ||
          effectiveOutletsForLoad[0]?.name ||
          "Cabang";

        const seenDirect = new Map<string, InventoryItemDetail>();
        for (const row of rawDirectRows) {
          if (!row?.id || !row?.name) continue;
          const meta = mergedItemMeta[row.id] || {};
          const rowOutletId = row.outlet_id || meta.outlet_id || primaryOutId || null;
          if (rowOutletId && archivedOutletIds.has(rowOutletId)) continue;

          const stockVal = Number(row.stock) || 0;
          const minVal = Number(row.minimum_stock) || 0;
          const dbCost = Number(row.cost_price) || 0;
          const metaCost = Number(meta.cost_price) || 0;
          let costPrice =
            metaCost > 0 && (dbCost <= 0 || (dbCost === 1000 && metaCost !== 1000))
              ? metaCost
              : dbCost > 0
                ? dbCost
                : metaCost;
          const lowerName = String(row.name || "")
            .toLowerCase()
            .trim();
          let yieldPerUnit =
            Number(row.yield_per_unit ?? meta.yield_per_unit ?? meta.pack_size ?? 0) || null;
          let yieldUnit =
            row.yield_unit ||
            meta.yield_unit ||
            (row.unit === "pcs" || row.unit === "pack" || row.unit === "tiang" ? "gram" : null);

          if (lowerName.includes("daging") || lowerName.includes("beef")) {
            if (costPrice <= 0 || costPrice === 1000) costPrice = 120000;
            if ((!yieldPerUnit || yieldPerUnit <= 1) && costPrice > 1000) {
              yieldPerUnit = 2000;
              yieldUnit = yieldUnit || "tiang";
            }
          } else if (lowerName.includes("tortilla") || lowerName.includes("kulit")) {
            if (costPrice <= 0 || costPrice === 1000) costPrice = 25000;
            if ((!yieldPerUnit || yieldPerUnit <= 1) && costPrice > 5000) {
              yieldPerUnit = 20;
              yieldUnit = yieldUnit || "pack";
            }
          }

          let status: "aman" | "menipis" | "habis" = "aman";
          if (stockVal <= 0) status = "habis";
          else if (stockVal <= minVal) status = "menipis";

          const candidate: InventoryItemDetail = {
            id: row.id,
            business_id: row.business_id || bId,
            outlet_id: rowOutletId,
            outlet_name:
              (rowOutletId ? activeOutletMap.get(rowOutletId) : null) ||
              meta.outlet_name ||
              primaryOutName,
            name: row.name,
            category: row.category || "Bahan Baku",
            unit: row.unit || "pcs",
            stock: stockVal,
            minimum_stock: minVal,
            cost_price: costPrice,
            supplier_id: meta.supplier_id || null,
            supplier_name: meta.supplier_name || null,
            health_score: Number(row.health_score) || 100,
            ai_alert: row.ai_alert || null,
            updated_at: row.updated_at,
            yield_per_unit: yieldPerUnit,
            yield_unit: yieldUnit,
            status,
          };

          const dedupKey = `${(rowOutletId || "hq").toLowerCase()}___${lowerName}`;
          const existing = seenDirect.get(dedupKey);
          if (!existing || (candidate.cost_price || 0) >= (existing.cost_price || 0)) {
            seenDirect.set(dedupKey, candidate);
          }
        }
        invItems = Array.from(seenDirect.values());
      }

      // Normalize yield_per_unit & yield_unit on all invItems (whether from API or direct fallback)
      invItems = invItems.map((it) => {
        const lowerName = String(it.name || "")
          .toLowerCase()
          .trim();
        let costPrice = Number(it.cost_price) || 0;
        let yieldPerUnit = Number(it.yield_per_unit) || null;
        let yieldUnit = it.yield_unit || null;
        if (lowerName.includes("daging") || lowerName.includes("beef")) {
          if (costPrice <= 0 || costPrice === 1000) costPrice = 120000;
          if ((!yieldPerUnit || yieldPerUnit <= 1) && costPrice > 1000) {
            yieldPerUnit = 2000;
            yieldUnit = yieldUnit || "tiang";
          }
        } else if (lowerName.includes("tortilla") || lowerName.includes("kulit")) {
          if (costPrice <= 0 || costPrice === 1000) costPrice = 25000;
          if ((!yieldPerUnit || yieldPerUnit <= 1) && costPrice > 5000) {
            yieldPerUnit = 20;
            yieldUnit = yieldUnit || "pack";
          }
        }
        return {
          ...it,
          cost_price: costPrice,
          yield_per_unit: yieldPerUnit,
          yield_unit: yieldUnit,
        };
      });

      const menuItemsList =
        Array.isArray(menuItemsFromApi) && menuItemsFromApi.length > 0
          ? menuItemsFromApi
          : snapshot?.products || [];

      // Fetch sales_order_items strictly for this business's orders (non-fatal & bounded <= 4000ms)
      const rawOrdersRows: any[] =
        Array.isArray(dbOrdersResponse?.data) && dbOrdersResponse.data.length > 0
          ? (dbOrdersResponse.data as any[])
          : scopedSnapshotOrders;

      const businessOrderIds = rawOrdersRows.map((o: any) => o.id).filter(Boolean);
      const dbItemsResponse =
        businessOrderIds.length > 0 && !isOffline
          ? await withTimeout(
              fetchInChunks(
                businessOrderIds,
                (chunk) =>
                  supabase
                    .from("sales_order_items")
                    .select("order_id, product_id, name, quantity, selected_options")
                    .in("order_id", chunk),
                { chunkSize: DEFAULT_CHUNK_SIZE, label: "money.sales_order_items" },
              ).then((result) => ({ data: result.data || [] })),
              4000,
              { data: snapshot?.orderItems || [] },
            )
          : { data: isOffline ? snapshot?.orderItems || [] : [] };

      const branchItems =
        selectedOutletId === "all"
          ? invItems
          : invItems.filter((i: any) => {
              if (i.outlet_id) return i.outlet_id === selectedOutletId;
              const fallbackPrimary = resolvePrimaryOutletId(effectiveOutletsForLoad);
              return !fallbackPrimary || fallbackPrimary === selectedOutletId;
            });

      // Cash movements parsing
      let cmList: CashMovementRecord[] = [];
      const dbCm = dbCmResponse?.data;
      if (dbCm && Array.isArray(dbCm)) {
        cmList = dbCm.map((m: any) => ({
          id: m.id,
          shiftId: m.shift_id,
          type: m.type === "in" || m.movement_type === "in" ? "in" : "out",
          amount: Number(m.amount || 0),
          notes: m.notes || m.description || m.reason || "",
          timestamp: m.created_at || m.timestamp || new Date().toISOString(),
          outlet_id: m.outlet_id,
          outlet_name: m.outlet_name,
        }));
      }

      if (typeof window !== "undefined") {
        try {
          const rawCm = localStorage.getItem("kebabschoicepos_cash_movements");
          if (rawCm) {
            const parsedCm = JSON.parse(rawCm);
            if (Array.isArray(parsedCm)) {
              for (const c of parsedCm) {
                if (!cmList.some((existing) => existing.id === c.id)) {
                  cmList.push({
                    id: c.id,
                    shiftId: c.shiftId,
                    type: c.type || "out",
                    amount: Number(c.amount || 0),
                    notes: c.notes || "",
                    timestamp: c.timestamp || new Date().toISOString(),
                    outlet_id: c.outletId || c.outlet_id,
                    outlet_name: c.outletName || c.outlet_name,
                  });
                }
              }
            }
          }
        } catch {}
      }

      // Sales orders and items pairing
      const validOrders: any[] = [];
      const dbOrders = rawOrdersRows;
      const dbItems =
        Array.isArray(dbItemsResponse?.data) && dbItemsResponse.data.length > 0
          ? dbItemsResponse.data
          : (snapshot as any)?.orderItems || [];

      const itemsByOrder = new Map<string, any[]>();
      for (const it of dbItems) {
        if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
        itemsByOrder.get(it.order_id)!.push(it);
      }

      for (const ord of dbOrders) {
        validOrders.push({
          ...ord,
          items:
            Array.isArray(ord.items) && ord.items.length > 0
              ? ord.items
              : itemsByOrder.get(ord.id) || [],
        });
      }

      if (typeof window !== "undefined") {
        try {
          const rawRecent = localStorage.getItem("kebabschoicepos_recent_orders");
          if (rawRecent) {
            const recent = JSON.parse(rawRecent);
            if (Array.isArray(recent)) {
              for (const r of recent) {
                if (!r || (!r.id && !r.order_number)) continue;
                if (r.business_id && !targetBizIds.includes(r.business_id)) continue;
                // Identitas transaksi = id (UUID), lalu fallback outlet + tanggal WIB + order_number.
                // order_number pendek (#PJ-001) bisa sama lintas tanggal, jadi tidak boleh dipakai sendirian.
                const duplicateByScopedNumber =
                  normalizeSalesOrderNumberKey(r.order_number) &&
                  !r.id &&
                  validOrders.some(
                    (v) =>
                      normalizeSalesOrderNumberKey(v.order_number) ===
                        normalizeSalesOrderNumberKey(r.order_number) &&
                      String(v.outlet_id || "") === String(r.outlet_id || "") &&
                      String(v.created_at || "").slice(0, 10) ===
                        String(r.created_at || "").slice(0, 10),
                  );
                const duplicateById = Boolean(r.id && validOrders.some((v) => v.id === r.id));
                if (!duplicateByScopedNumber && !duplicateById) {
                  validOrders.push(r);
                }
              }
            }
          }
        } catch {}
      }

      const dedupedValidOrders = deduplicateSalesOrders(validOrders);
      const cleanOrders = filterRevenueOrders(dedupedValidOrders);

      // Recipe maps and metadata
      const recipes: Record<string, any> = {
        ...((snapshot as any)?.menuRecipes && typeof (snapshot as any).menuRecipes === "object"
          ? (snapshot as any).menuRecipes
          : {}),
      };
      const extractedOrderMeta: Record<string, any> = {};
      const outletData = outletDataResponse?.data;
      if (outletData && Array.isArray(outletData)) {
        for (const o of outletData) {
          const s = (o.settings as any) || {};
          if (s.menu_recipes) Object.assign(recipes, s.menu_recipes);
          if (s.order_metadata) Object.assign(extractedOrderMeta, s.order_metadata);
        }
      }

      // PB1 dari baris sales_order_items: POS menyalin pajak order ke
      // selected_options.order_meta.tax_amount tiap item. Live schema sales_orders
      // tidak punya kolom tax_amount/metadata, jadi ini sumber utama PB1.
      const itemOrderMeta = buildOrderMetadataFromItemRows(dbItems);

      // Cache metadata order dari perangkat POS (instant POS -> HQ sync)
      const cachedOrderMeta: Record<string, any> = {};
      if (typeof window !== "undefined") {
        try {
          const rawCache = localStorage.getItem("kebabschoicepos_order_metadata_cache");
          if (rawCache) {
            const parsedCache = JSON.parse(rawCache);
            if (parsedCache && typeof parsedCache === "object") {
              Object.assign(cachedOrderMeta, parsedCache);
            }
          }
        } catch {}
      }

      const mergedOrderMeta = mergeReportOrderMetadataMaps(
        extractedOrderMeta,
        cachedOrderMeta,
        itemOrderMeta,
      );

      for (const m of menuItemsList || []) {
        const rec =
          m.recipe ||
          (m.recipe_items && m.recipe_items.length > 0 ? { items: m.recipe_items } : null);
        if (rec) {
          recipes[m.id] = rec;
          if (m.name) {
            recipes[m.name] = rec;
            recipes[m.name.toLowerCase().trim()] = rec;
          }
        }
      }

      // Enrich tiap order: gabungkan metadata (outlet settings + cache POS + item order_meta)
      // lalu hitung PB1 lewat helper shared (termasuk fallback ke item.items / order_meta).
      const cleanOrdersWithTax = cleanOrders.map((ord) =>
        enrichReportOrderWithMergedMetadata(ord, mergedOrderMeta),
      );

      // Unify active operational branch staff (non-OWNER) from hrProfiles + direct staff_profiles + outlets.settings.outlet_staff_roster
      const unifiedStaffMap = new Map<string, StaffProfile>();
      const seenStaffNames = new Set<string>();
      const primaryActiveOutId = resolvePrimaryOutletId(effectiveOutletsForLoad);
      const primaryActiveOutName =
        effectiveOutletsForLoad.find((o) => o.id === primaryActiveOutId)?.name ||
        effectiveOutletsForLoad[0]?.name ||
        "Cabang";

      const addResolvedStaffProfile = (
        p: any,
        fallbackOutId?: string | null,
        fallbackOutName?: string,
      ) => {
        if (!p || isOwnerAccount(p) || isOutletDeviceAccount(p, effectiveOutletsForLoad)) return;
        const fullName = String(p.full_name || p.name || "").trim();
        if (!fullName || fullName.toLowerCase() === "iky") return;
        const key = String(
          p.user_id ||
            p.id ||
            `emp-${fallbackOutId || "hq"}-${fullName.toLowerCase().replace(/[^a-z0-9]/g, "_")}`,
        );
        const nameLower = fullName.toLowerCase();
        if (unifiedStaffMap.has(key) || seenStaffNames.has(nameLower)) return;
        seenStaffNames.add(nameLower);
        const resolvedOutId = p.outlet_id || fallbackOutId || primaryActiveOutId || null;
        const resolvedOutName =
          p.outlet_name ||
          (resolvedOutId
            ? effectiveOutletsForLoad.find((o) => o.id === resolvedOutId)?.name
            : null) ||
          fallbackOutName ||
          primaryActiveOutName;

        unifiedStaffMap.set(key, {
          id: p.id || `hr-prof-${key}`,
          user_id: key,
          business_id: p.business_id || bId,
          outlet_id: resolvedOutId,
          outlet_name: resolvedOutName,
          full_name: fullName,
          phone: p.phone || "-",
          address: p.address || "-",
          avatar_url: p.avatar_url || null,
          job_title:
            p.job_title ||
            (String(p.role || "").toLowerCase() === "manager" ? "Store Manager" : "Kasir POS"),
          role: (p.role as any) || "cashier",
          gender: p.gender || "male",
          employment_status: p.employment_status || "Tetap",
          join_date: p.join_date || p.created_at || "2026-01-01",
          base_salary: Number(p.base_salary) > 0 ? Number(p.base_salary) : 2000000,
          daily_allowance: Number(p.daily_allowance) >= 0 ? Number(p.daily_allowance) : 25000,
          late_deduction: Number(p.late_deduction) >= 0 ? Number(p.late_deduction) : 20000,
          absence_deduction: Number(p.absence_deduction) >= 0 ? Number(p.absence_deduction) : 80000,
        });
      };

      for (const hp of hrProfiles || []) {
        addResolvedStaffProfile(hp);
      }
      for (const dsp of (directStaffProfilesResponse?.data as any[]) || []) {
        addResolvedStaffProfile(dsp);
      }
      for (const out of effectiveOutletsForLoad) {
        const s = (out?.settings && typeof out.settings === "object" ? out.settings : {}) as any;
        if (s.archived === true || s.deleted_at) continue;
        const hrProfsMap = s.hr_profiles && typeof s.hr_profiles === "object" ? s.hr_profiles : {};
        const rosterArr: any[] = Array.isArray(s.outlet_staff_roster) ? s.outlet_staff_roster : [];
        for (const emp of rosterArr) {
          const empKey = emp?.user_id || emp?.id;
          const extraHr = empKey && hrProfsMap[empKey] ? hrProfsMap[empKey] : {};
          addResolvedStaffProfile({ ...emp, ...extraHr }, out.id, out.name);
        }
        for (const [uid, hp] of Object.entries(hrProfsMap)) {
          addResolvedStaffProfile({ ...(hp as any), user_id: uid }, out.id, out.name);
        }
      }
      const resolvedStaffProfiles = Array.from(unifiedStaffMap.values());

      // Build unified Money Ledger, Per-Branch Operational Pockets & Allocation Ratios across active outlets
      const mergedPackConfigs: Record<string, PackConfig> = {};
      const mergedSpentAmounts: Record<string, number> = {};
      const mergedManualAdded: Record<string, number> = {};
      const mergedSalaryPaid: Record<string, number> = {};
      const mergedHistory: MoneyAllocationHistoryItem[] = [];
      const seenHistoryIds = new Set<string>();
      const mergedOpPockets: OperationalExpensePocket[] = [];
      const seenOpPocketKeys = new Set<string>();
      const loadedBranchRatios: Record<string, BranchAllocationRatio> = {};

      const mergeLedgerIntoAccumulator = (
        ledger: any,
        defaultOutletId?: string | null,
        defaultOutletName?: string | null,
      ) => {
        if (!ledger || typeof ledger !== "object") return;
        if (ledger.pack_configs && typeof ledger.pack_configs === "object") {
          Object.assign(mergedPackConfigs, ledger.pack_configs);
        }
        for (const [k, v] of Object.entries(ledger.spent_amounts || {})) {
          mergedSpentAmounts[k] = Math.max(Number(mergedSpentAmounts[k] || 0), Number(v) || 0);
        }
        for (const [k, v] of Object.entries(ledger.manual_added || {})) {
          mergedManualAdded[k] = Math.max(Number(mergedManualAdded[k] || 0), Number(v) || 0);
        }
        for (const [k, v] of Object.entries(ledger.salary_paid || {})) {
          mergedSalaryPaid[k] = Math.max(Number(mergedSalaryPaid[k] || 0), Number(v) || 0);
        }
        for (const h of Array.isArray(ledger.history) ? ledger.history : []) {
          if (h?.id && !seenHistoryIds.has(h.id)) {
            seenHistoryIds.add(h.id);
            mergedHistory.push(h);
          }
        }
        for (const op of Array.isArray(ledger.opPockets) ? ledger.opPockets : []) {
          if (!op?.id) continue;
          const opOutId = op.outlet_id || defaultOutletId || primaryActiveOutId || "all";
          const opOutName =
            op.outlet_name ||
            effectiveOutletsForLoad.find((o) => o.id === opOutId)?.name ||
            defaultOutletName ||
            primaryActiveOutName;
          const dedupKey = `${opOutId}__${op.id}`;
          if (!seenOpPocketKeys.has(dedupKey)) {
            seenOpPocketKeys.add(dedupKey);
            const monthlyTarget = Number(op.target_monthly) || 0;
            const dailyAlloc = Number(op.daily_allocation) || 0;
            const syncedMonthly =
              monthlyTarget > 0 ? monthlyTarget : dailyAlloc > 0 ? Math.round(dailyAlloc * 30) : 0;
            const syncedDaily =
              dailyAlloc > 0
                ? dailyAlloc
                : syncedMonthly > 0
                  ? Math.round(syncedMonthly / 30)
                  : 0;
            mergedOpPockets.push({
              ...op,
              outlet_id: opOutId,
              outlet_name: opOutName,
              target_monthly: syncedMonthly || op.target_monthly,
              daily_allocation: syncedDaily || op.daily_allocation,
            });
          }
        }
      };

      if (typeof window !== "undefined") {
        try {
          const rawGlobal = localStorage.getItem(STORAGE_KEY);
          if (rawGlobal) {
            mergeLedgerIntoAccumulator(
              JSON.parse(rawGlobal),
              primaryActiveOutId,
              primaryActiveOutName,
            );
          }
        } catch {}
      }

      if (branchLedgerData) {
        mergeLedgerIntoAccumulator(
          branchLedgerData,
          selectedOutletId !== "all" ? selectedOutletId : primaryActiveOutId,
          selectedOutletId !== "all"
            ? effectiveOutletsForLoad.find((o) => o.id === selectedOutletId)?.name
            : primaryActiveOutName,
        );
      }

      for (const out of effectiveOutletsForLoad) {
        const s = (out?.settings && typeof out.settings === "object" ? out.settings : {}) as any;
        if (s.archived === true || s.deleted_at) continue;

        // Per-branch allocation ratio (default 30% Operasional / 70% Owner)
        let opPct = 30;
        if (
          s.allocation_ratio &&
          typeof s.allocation_ratio.operationalPct === "number" &&
          s.allocation_ratio.operationalPct >= 0 &&
          s.allocation_ratio.operationalPct <= 100
        ) {
          opPct = Math.round(s.allocation_ratio.operationalPct);
        } else if (typeof window !== "undefined") {
          try {
            const rawRatio = localStorage.getItem(`kebabschoicepos_allocation_ratio_${out.id}`);
            if (rawRatio) {
              const parsedRatio = JSON.parse(rawRatio);
              if (typeof parsedRatio?.operationalPct === "number") {
                opPct = Math.round(parsedRatio.operationalPct);
              }
            }
          } catch {}
        }
        loadedBranchRatios[out.id] = {
          operationalPct: opPct,
          ownerPct: Math.max(0, 100 - opPct),
        };

        // Per-branch operational_pots from outlets.settings.operational_pots or localStorage
        let branchOpPots: any[] = Array.isArray(s.operational_pots) ? s.operational_pots : [];
        if (branchOpPots.length === 0 && typeof window !== "undefined") {
          try {
            const rawBranchOp = localStorage.getItem(`kebabschoicepos_operational_pots_${out.id}`);
            if (rawBranchOp) {
              const parsedOp = JSON.parse(rawBranchOp);
              if (Array.isArray(parsedOp)) branchOpPots = parsedOp;
            }
          } catch {}
        }
        for (const op of branchOpPots) {
          if (!op?.id) continue;
          const dedupKey = `${out.id}__${op.id}`;
          if (!seenOpPocketKeys.has(dedupKey)) {
            seenOpPocketKeys.add(dedupKey);
            mergedOpPockets.push({
              ...op,
              outlet_id: out.id,
              outlet_name: out.name,
            });
          }
        }

        const outLedger = s.money_allocation_ledger || s.money_allocation;
        if (outLedger) {
          mergeLedgerIntoAccumulator(outLedger, out.id, out.name);
        }
      }

      // Reconcile paid payrolls from Supabase staff_payrolls table with branch ledger salary_paid
      const dbPayrolls = ((dbPayrollsResponse?.data as unknown as StaffPayroll[]) || []).filter(
        (pr) => pr && pr.status === "paid",
      );
      const dbPaidByOutlet: Record<string, number> = {};
      for (const pr of dbPayrolls) {
        if (!isDateWithinFilter(pr.payment_date || pr.created_at, periodFilter)) continue;
        const outKey = normalizeOrderOutletId(pr.outlet_id, effectiveOutletsForLoad) || "all";
        dbPaidByOutlet[outKey] = (dbPaidByOutlet[outKey] || 0) + (Number(pr.net_salary) || 0);
      }
      for (const [outKey, paidSum] of Object.entries(dbPaidByOutlet)) {
        mergedSalaryPaid[outKey] = Math.max(Number(mergedSalaryPaid[outKey] || 0), paidSum);
      }

      // Ensure at least primary active outlet has default operational pockets if none exist yet
      if (mergedOpPockets.length === 0) {
        const defaultOutId = primaryActiveOutId || effectiveOutletsForLoad[0]?.id || "all";
        const defaultOutName = primaryActiveOutName || "Cabang Utama";
        mergedOpPockets.push(
          {
            id: "op-sewa-kios",
            outlet_id: defaultOutId,
            outlet_name: defaultOutName,
            name: "Sewa Tempat / Kios Cabang",
            category: "kios",
            target_monthly: 1000000,
            daily_allocation: 50000,
            days_collected: 0,
            accumulated_balance: 0,
            total_paid: 0,
          },
          {
            id: "op-listrik",
            outlet_id: defaultOutId,
            outlet_name: defaultOutName,
            name: "Listrik & Air Cabang",
            category: "listrik",
            target_monthly: 300000,
            daily_allocation: 10000,
            days_collected: 0,
            accumulated_balance: 0,
            total_paid: 0,
          },
          {
            id: "op-parkir-sampah",
            outlet_id: defaultOutId,
            outlet_name: defaultOutName,
            name: "Iuran Kebersihan & Parkiran",
            category: "parkir",
            target_monthly: 300000,
            daily_allocation: 10000,
            days_collected: 0,
            accumulated_balance: 0,
            total_paid: 0,
          },
        );
      }

      if (requestId !== loadRequestIdRef.current) {
        return;
      }

      // Mark the real data as committed BEFORE queuing the state updates so the safety
      // timer can no longer blank the omzet/transaksi that are about to render.
      moneyAllocationCommittedRef.current = true;

      // Single batched state commit: All states update synchronously together
      if (nextFetchedOutlets.length > 0) {
        setFetchedOutlets(nextFetchedOutlets);
      }
      setBranchRatios(loadedBranchRatios);
      setUserRole(activeRole);
      if (perms) setManagerPermissions(perms);
      if (resAnalytics) setAnalytics(resAnalytics);
      setInventoryList(branchItems);
      setStockMovements(movements || []);
      setStaffProfiles(resolvedStaffProfiles);
      setCashMovements(cmList);
      setSalesOrders(cleanOrdersWithTax);
      setOrderMetaMap(mergedOrderMeta);
      setMenuProducts(menuItemsList || []);
      setMenuRecipes(recipes);
      setPackConfigs(mergedPackConfigs);
      setSpentAmounts(mergedSpentAmounts);
      setManualAdded(mergedManualAdded);
      setSalaryPaid(mergedSalaryPaid);
      setHistory(mergedHistory);
      setOpPockets(mergedOpPockets);

      // Commit hasLoadedData after all ledger/pocket/payroll state updates are queued
      setHasLoadedData(true);
    } catch (err) {
      console.error("[MoneyAllocationPage] Load error:", err);
      if (requestId === loadRequestIdRef.current) {
        setHasLoadedData(true);
      }
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setHasLoadedData(true);
        setLoading(false);
      }
    }
  }, [snapshot?.businessId, selectedOutletId, moneyPeriodFilter, dateRange, startDate, endDate]);

  useEffect(() => {
    // SAFETY TIMER (v2.0.132): unlock KPI when loadData stalls. Never blank omzet — keep seeded
    // snapshot salesOrders / existing state; only end the skeleton.
    const safetyTimer = setTimeout(() => {
      if (!moneyAllocationCommittedRef.current) {
        console.warn(
          "[MoneyAllocationPage] safetyTimer: loadData belum commit; tampilkan KPI dari snapshot/seed yang ada",
        );
      } else {
        console.warn("[MoneyAllocationPage] safetyTimer released the spinner after data commit");
      }
      setHasLoadedData(true);
      setLoading(false);
    }, MONEY_ALLOCATION_SAFETY_TIMEOUT_MS);
    loadData();
    const handleInvUpdate = () => loadData();
    window.addEventListener("inventory:updated", handleInvUpdate);
    window.addEventListener("money-allocation:updated", handleInvUpdate);
    window.addEventListener("app:snapshot-ready", handleInvUpdate);
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") {
        loadData();
      }
    });
    return () => {
      clearTimeout(safetyTimer);
      window.removeEventListener("inventory:updated", handleInvUpdate);
      window.removeEventListener("money-allocation:updated", handleInvUpdate);
      window.removeEventListener("app:snapshot-ready", handleInvUpdate);
      subscription.unsubscribe();
    };
  }, [loadData]);

  // Persist Helper (Supabase-authoritative via saveBranchMoneyLedger + per-outlet operational_pots)
  async function persistSettings(
    newConfigs = packConfigs,
    newSpent = spentAmounts,
    newManual = manualAdded,
    newOp = opPockets,
    newHist = history,
    newSalaryPaid = salaryPaid,
  ) {
    const payload: MoneyAllocationSettings = {
      pack_configs: newConfigs,
      spent_amounts: newSpent,
      manual_added: newManual,
      opPockets: newOp,
      history: newHist,
      salary_paid: newSalaryPaid,
    };

    const primaryOutId = resolvePrimaryOutletId(outletsList) || outletsList[0]?.id || "";

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        for (const out of outletsList) {
          const branchOps = newOp.filter((p) => (p.outlet_id || primaryOutId) === out.id);
          localStorage.setItem(
            `kebabschoicepos_operational_pots_${out.id}`,
            JSON.stringify(branchOps),
          );
        }
      } catch {}
    }

    try {
      await saveBranchMoneyLedger(selectedOutletId, payload);
      // Persist operational_pots per outlet in outlets.settings.operational_pots
      for (const out of outletsList) {
        const branchOps = newOp.filter((p) => (p.outlet_id || primaryOutId) === out.id);
        const curSettings = (
          out.settings && typeof out.settings === "object" ? out.settings : {}
        ) as any;
        const curLedger = curSettings.money_allocation_ledger || curSettings.money_allocation || {};
        const nextSettings = {
          ...curSettings,
          operational_pots: branchOps,
          money_allocation_ledger: {
            ...curLedger,
            pack_configs: { ...(curLedger.pack_configs || {}), ...newConfigs },
            spent_amounts: { ...(curLedger.spent_amounts || {}), ...newSpent },
            manual_added: { ...(curLedger.manual_added || {}), ...newManual },
            salary_paid: { ...(curLedger.salary_paid || {}), ...newSalaryPaid },
            opPockets: branchOps,
            history: newHist,
          },
        };
        const { error } = await supabase
          .from("outlets")
          .update({ settings: nextSettings, updated_at: new Date().toISOString() })
          .eq("id", out.id);
        if (error) throw new Error(error.message);
      }
    } catch (e) {
      console.warn("[persistSettings] saveBranchMoneyLedger warning:", e);
      throw e;
    }
  }

  async function handleSaveAllocationRatio() {
    const targetOutId =
      ratioModalOutletId ||
      (selectedOutletId !== "all"
        ? selectedOutletId
        : resolvePrimaryOutletId(outletsList) || outletsList[0]?.id || "");
    if (!targetOutId) {
      toast.error("Pilih cabang terlebih dahulu");
      return;
    }
    const clampedOp = Math.min(100, Math.max(0, Math.round(Number(editOpRatioPct) || 0)));
    const nextRatio: BranchAllocationRatio = {
      operationalPct: clampedOp,
      ownerPct: 100 - clampedOp,
    };
    setSavingRatio(true);
    try {
      setBranchRatios((prev) => ({ ...prev, [targetOutId]: nextRatio }));
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(
            `kebabschoicepos_allocation_ratio_${targetOutId}`,
            JSON.stringify(nextRatio),
          );
        } catch {}
      }
      const targetOut = outletsList.find((o) => o.id === targetOutId);
      const curSettings =
        targetOut?.settings && typeof targetOut.settings === "object"
          ? { ...targetOut.settings }
          : {};
      await supabase
        .from("outlets")
        .update({
          settings: {
            ...curSettings,
            allocation_ratio: nextRatio,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetOutId);

      setFetchedOutlets((prev) =>
        prev.map((o) =>
          o.id === targetOutId
            ? { ...o, settings: { ...(o.settings || {}), allocation_ratio: nextRatio } }
            : o,
        ),
      );
      setIsRatioModalOpen(false);
      toast.success(
        `Rasio alokasi ${targetOut?.name || "Cabang"} disimpan: ${nextRatio.operationalPct}% Operasional / ${nextRatio.ownerPct}% Owner`,
      );
    } catch (err: any) {
      toast.error("Gagal menyimpan rasio alokasi", { description: err?.message });
    } finally {
      setSavingRatio(false);
    }
  }

  // 1. Compute Real Sales Days for Operational Allocation (Strict Non-Void & Consistently Filtered by Period)
  // Normalize order outlet_ids so null/orphaned historical transactions attribute to primary active outlet
  const normalizedSalesOrders = useMemo(() => {
    const periodFilter = moneyPeriodFilter;
    return filterRevenueOrders(salesOrders, (ord) =>
      isDateWithinFilter(getOrderReportTimestamp(ord), periodFilter),
    ).map((ord) => ({
      ...ord,
      outlet_id: normalizeOrderOutletId(
        ord.outlet_id,
        outletsList,
        orderMetaMap[ord.id]?.outlet_id,
      ),
    }));
  }, [salesOrders, outletsList, orderMetaMap, moneyPeriodFilter]);

  const periodFilteredStockMovements = useMemo(() => {
    return stockMovements.filter((m) => isDateWithinFilter(m.created_at, moneyPeriodFilter));
  }, [stockMovements, moneyPeriodFilter]);

  const operationalDaysWithSales = useMemo(() => {
    return getOperationalDaysForOutlet(
      normalizedSalesOrders.map((ord) => ({
        outlet_id: ord.outlet_id,
        created_at: ord.created_at,
        paid_at: ord.paid_at,
      })),
      selectedOutletId || "all",
    );
  }, [normalizedSalesOrders, selectedOutletId]);

  const operationalDaysByOutlet = useMemo(
    () =>
      buildOperationalDaysByOutlet(
        normalizedSalesOrders.map((ord) => ({
          outlet_id: ord.outlet_id,
          created_at: ord.created_at,
          paid_at: ord.paid_at,
        })),
        outletsList.map((o) => o.id),
      ),
    [normalizedSalesOrders, outletsList],
  );

  // 2. Computed BOM Pockets from Real Inventory Items (DUAL-ENGINE CALCULATION, STRICT BRANCH ISOLATION + HQ MERGE + BOM-ANALYTICS SYNC)
  const computedBomPockets = useMemo(() => {
    const primaryOutletId = resolvePrimaryOutletId(outletsList);
    const scopedOrdersForBom = normalizedSalesOrders.filter(
      (ord) => selectedOutletId === "all" || ord.outlet_id === selectedOutletId,
    );
    const validOrderIdByRef = new Map<string, string>();
    for (const ord of scopedOrdersForBom) {
      if (!ord.id) continue;
      validOrderIdByRef.set(String(ord.id), String(ord.id));
      // Hanya nomor baku bertanggal (PJ-YYYYMMDD-NNN) yang unik untuk fallback ref;
      // kode pendek #PJ-001 lintas tanggal tidak boleh menimpa pemetaan id transaksi lain.
      const refNumber = String(ord.order_number || "").trim();
      if (/^#?[A-Z]{2}-\d{8}-\d{3,}(?:-[A-Z0-9]{2,8})?$/i.test(refNumber)) {
        validOrderIdByRef.set(refNumber, String(ord.id));
      }
    }

    const authoritativeIngredientBom = accumulatePerInventoryBomFromOrders({
      orders: scopedOrdersForBom,
      menuRecipes,
      inventoryItems: inventoryList,
      products: menuProducts.length > 0 ? menuProducts : snapshot?.products || [],
    });

    const perItemPockets = inventoryList.map((item) => {
      const itemOutletId = item.outlet_id
        ? normalizeOrderOutletId(item.outlet_id, outletsList)
        : primaryOutletId;

      const ingParams = resolveInventoryIngredientParams(item);
      const unit_cost = ingParams.costPrice;
      const defaultPackSize =
        ingParams.yieldPerUnit && ingParams.yieldPerUnit > 1 ? ingParams.yieldPerUnit : 1;
      const defaultPackPrice =
        unit_cost > 0 ? Math.round(unit_cost * defaultPackSize) : defaultPackSize > 1 ? 20000 : 0;

      const config = packConfigs[item.id] || {
        pack_size: defaultPackSize,
        pack_price: defaultPackPrice,
      };

      const pack_size = Number(config.pack_size) > 0 ? Number(config.pack_size) : defaultPackSize;
      const pack_price =
        Number(config.pack_price) > 0
          ? Number(config.pack_price)
          : unit_cost > 0 && pack_size > 0
            ? Math.round(unit_cost * pack_size)
            : defaultPackPrice;

      // Engine 1: Real movements of type pos_sale or stock_out tied to a valid paid order in period (avoiding double-count with Engine 2)
      const itemMovements = periodFilteredStockMovements.filter((m) => {
        if (m.inventory_item_id !== item.id) return false;
        const movOutletId = normalizeOrderOutletId(m.outlet_id, outletsList);
        if (selectedOutletId !== "all" && movOutletId !== selectedOutletId) {
          return false;
        }
        if (itemOutletId && movOutletId && movOutletId !== itemOutletId) {
          return false;
        }
        const refKey = String(m.order_id || (m as any).reference_id || "").trim();
        if (!refKey || !validOrderIdByRef.has(refKey)) {
          return false;
        }
        const mType = (m.movement_type as string) || (m as any).type || "";
        return (
          mType === "pos_sale" ||
          mType === "stock_out" ||
          mType === "void_restore" ||
          mType === "void_reversal" ||
          mType === "refund_reversal"
        );
      });

      // Collect order IDs already captured by physical stock movements to avoid double-counting in Engine 2
      const movedOrderIds = new Set(
        itemMovements
          .map((m) => {
            const rawRef = String(m.order_id || (m as any).reference_id || "").trim();
            return validOrderIdByRef.get(rawRef) || rawRef;
          })
          .filter(Boolean),
      );

      // Snapshot-aware cost calculation for Engine 1 (Movement Engine):
      let movementUsedQty = 0;
      let movementHistoricCost = 0;

      for (const m of itemMovements) {
        const rawQ = Math.abs(Number(m.quantity) || 0);
        if (rawQ === 0) continue;

        const convertedQ = convertStockMovementToInventoryQuantity(
          rawQ,
          m.unit,
          ingParams.unit || item.unit || "pcs",
          ingParams.yieldPerUnit,
          ingParams.yieldUnit,
        );

        // Historic cost snapshot priority:
        // 1. unit_cost / cost_per_unit / cost_price recorded on stock_movement at transaction time
        // 2. fallback to current item unit_cost if snapshot is missing
        const historicUnitCost = Number(
          (m as any).unit_cost ?? (m as any).cost_per_unit ?? (m as any).cost_price ?? unit_cost,
        );
        const effectiveUnitCost = historicUnitCost > 0 ? historicUnitCost : unit_cost;

        const mType = (m.movement_type as string) || (m as any).type || "";
        const isReversal =
          mType === "void_restore" || mType === "void_reversal" || mType === "refund_reversal";

        if (isReversal) {
          movementUsedQty = Math.max(0, movementUsedQty - convertedQ);
          movementHistoricCost = Math.max(0, movementHistoricCost - convertedQ * effectiveUnitCost);
        } else {
          movementUsedQty += convertedQ;
          movementHistoricCost += convertedQ * effectiveUnitCost;
        }
      }

      // Engine 2: Fallback from valid non-void sales orders * menu_recipes (strictly matching this item's outlet)
      let recipeBomUsedQty = 0;
      for (const ord of normalizedSalesOrders) {
        if (selectedOutletId !== "all" && ord.outlet_id !== selectedOutletId) {
          continue;
        }
        // Prevent double-counting across branches: only orders belonging to this item's branch apply
        if (itemOutletId && ord.outlet_id && ord.outlet_id !== itemOutletId) {
          continue;
        }
        // Avoid double-counting orders that already generated stock movements
        if (ord.id && movedOrderIds.has(ord.id)) {
          continue;
        }
        const hasLineItems = Array.isArray(ord.items) && ord.items.length > 0;
        if (hasLineItems) {
          for (const line of ord.items) {
            const lineQty = Number(line.quantity) || 1;
            const lineNameClean = (line.name || "").toLowerCase().trim();
            let recipe =
              line.recipe ||
              menuRecipes[line.id] ||
              menuRecipes[line.product_id] ||
              menuRecipes[line.name] ||
              (lineNameClean ? menuRecipes[lineNameClean] : null);

            // Fuzzy/loose match if lineNameClean is e.g. "Original" or "Kebab Original"
            if (!recipe && lineNameClean) {
              for (const [recKey, recVal] of Object.entries(menuRecipes)) {
                const kClean = recKey.toLowerCase().trim();
                if (kClean && (lineNameClean.includes(kClean) || kClean.includes(lineNameClean))) {
                  recipe = recVal;
                  break;
                }
              }
            }

            const recipeItems = (recipe && (recipe.items || recipe.recipe_items)) || [];
            if (Array.isArray(recipeItems) && recipeItems.length > 0) {
              for (const ing of recipeItems) {
                const ingNameClean = (ing.ingredient_name || ing.name || "").toLowerCase().trim();
                const itemNameClean = (item.name || "").toLowerCase().trim();
                const isMatch =
                  ing.inventory_item_id === item.id ||
                  ing.id === item.id ||
                  (ingNameClean &&
                    itemNameClean &&
                    (ingNameClean === itemNameClean ||
                      ingNameClean.includes(itemNameClean) ||
                      itemNameClean.includes(ingNameClean)));
                if (isMatch) {
                  const ingConverted = convertRecipeToInventoryQuantity(
                    Number(ing.quantity) || 1,
                    ing.unit || ingParams.yieldUnit || ingParams.unit,
                    ingParams.unit,
                    ingParams.yieldPerUnit,
                    ingParams.yieldUnit,
                  );
                  recipeBomUsedQty += ingConverted * lineQty;
                }
              }
            }
          }
        } else {
          // Smart Fallback: Orders without sales_order_items rows (e.g. historical orders)
          // Estimate portion count based on main menu "Original" (@ Rp 9.000)
          const ordTotal = Number(ord.total_amount || ord.total || ord.final_amount) || 0;
          if (ordTotal > 0) {
            const estimatedQty = Math.max(1, Math.round(ordTotal / 9000));
            const itemNameClean = (item.name || "").toLowerCase().trim();

            // Try matching configured "Original" recipe first
            let origRecipe = menuRecipes["original"] || menuRecipes["kebab original"] || null;
            if (!origRecipe) {
              for (const [recKey, recVal] of Object.entries(menuRecipes)) {
                if (/original/i.test(recKey)) {
                  origRecipe = recVal;
                  break;
                }
              }
            }

            let matchedInRecipe = false;
            const recItems = (origRecipe && (origRecipe.items || origRecipe.recipe_items)) || [];
            if (Array.isArray(recItems) && recItems.length > 0) {
              for (const ing of recItems) {
                const ingNameClean = (ing.ingredient_name || ing.name || "").toLowerCase().trim();
                const isMatch =
                  ing.inventory_item_id === item.id ||
                  ing.id === item.id ||
                  (ingNameClean &&
                    itemNameClean &&
                    (ingNameClean === itemNameClean ||
                      ingNameClean.includes(itemNameClean) ||
                      itemNameClean.includes(ingNameClean)));
                if (isMatch) {
                  const ingConverted = convertRecipeToInventoryQuantity(
                    Number(ing.quantity) || 1,
                    ing.unit || ingParams.yieldUnit || ingParams.unit,
                    ingParams.unit,
                    ingParams.yieldPerUnit,
                    ingParams.yieldUnit,
                  );
                  recipeBomUsedQty += ingConverted * estimatedQty;
                  matchedInRecipe = true;
                }
              }
            }

            // Standard fallback if recipe items didn't match:
            // Tortilla: 1 pcs / 0.05 pack (@ 20 pcs/pack)
            // Daging: 20 gram / 0.01 pcs (@ 2000g/pcs)
            if (!matchedInRecipe) {
              if (itemNameClean.includes("tortilla") || itemNameClean.includes("kulit")) {
                const ingConverted = convertRecipeToInventoryQuantity(
                  1,
                  "pcs",
                  ingParams.unit,
                  ingParams.yieldPerUnit,
                  ingParams.yieldUnit,
                );
                recipeBomUsedQty += ingConverted * estimatedQty;
              } else if (itemNameClean.includes("daging") || itemNameClean.includes("beef")) {
                const ingConverted = convertRecipeToInventoryQuantity(
                  125,
                  "gram",
                  ingParams.unit,
                  ingParams.yieldPerUnit,
                  ingParams.yieldUnit,
                );
                recipeBomUsedQty += ingConverted * estimatedQty;
              }
            }
          }
        }
      }

      // Dual-Engine: Physical recorded movements (with historic cost snapshot) + un-recorded retroactive orders
      const authoritativeRow = authoritativeIngredientBom[item.id];
      let rawUsedQty = movementUsedQty + recipeBomUsedQty;
      if (authoritativeRow && authoritativeRow.usedInventoryQty > 0 && movementUsedQty <= 0) {
        rawUsedQty = authoritativeRow.usedInventoryQty;
      }
      const usedQty = Number(rawUsedQty.toFixed(3));
      // Prioritize historic snapshot cost for recorded movements + current unit_cost for retroactive recipe orders
      const retroactiveCost = recipeBomUsedQty * unit_cost;
      let totalEarned = Math.round(movementHistoricCost + retroactiveCost);
      if (authoritativeRow && authoritativeRow.totalEarned > 0) {
        totalEarned = authoritativeRow.totalEarned;
      }
      const spent = spentAmounts[item.id] || 0;
      const added = manualAdded[item.id] || 0;
      const accumulated_balance = Math.max(0, totalEarned - spent + added);

      return {
        item,
        pack_size,
        pack_price,
        unit_cost,
        usedQty,
        totalEarned,
        spent,
        added,
        accumulated_balance,
        canBuyPacks: pack_price > 0 ? Math.floor(accumulated_balance / pack_price) : 0,
        branchCount: 1,
      };
    });

    const alignedPockets =
      scopedOrdersForBom.length === 0
        ? perItemPockets.map((p) => {
            const accumulated_balance = Math.max(0, 0 - p.spent + p.added);
            return {
              ...p,
              totalEarned: 0,
              accumulated_balance,
              canBuyPacks: p.pack_price > 0 ? Math.floor(accumulated_balance / p.pack_price) : 0,
            };
          })
        : perItemPockets;

    if (selectedOutletId !== "all") {
      return alignedPockets;
    }

    // Consolidate identical ingredient names across branches into 1 HQ card (summing branch-isolated earnings/stock)
    const mergedByName = new Map<string, typeof alignedPockets>();
    for (const pocket of alignedPockets) {
      const key = (pocket.item.name || "").trim().toLowerCase() || pocket.item.id;
      const existingGroup = mergedByName.get(key) || [];
      existingGroup.push(pocket);
      mergedByName.set(key, existingGroup);
    }

    return Array.from(mergedByName.values()).flatMap((group) => {
      if (group.length === 0) return [];
      if (group.length === 1 && group[0]) return [group[0]];

      const rep =
        group.find((p) => p.item.outlet_id === primaryOutletId) ||
        group.find((p) => p.totalEarned > 0) ||
        group[0];
      if (!rep) return [];

      const mergedStock = Number(
        group.reduce((sum, p) => sum + (Number(p.item.stock) || 0), 0).toFixed(3),
      );
      const mergedUsedQty = Number(
        group.reduce((sum, p) => sum + (Number(p.usedQty) || 0), 0).toFixed(3),
      );
      const mergedEarned = group.reduce((sum, p) => sum + (Number(p.totalEarned) || 0), 0);
      const mergedSpent = group.reduce((sum, p) => sum + (Number(p.spent) || 0), 0);
      const mergedAdded = group.reduce((sum, p) => sum + (Number(p.added) || 0), 0);
      const mergedBalance = Math.max(0, mergedEarned - mergedSpent + mergedAdded);

      return [
        {
          ...rep,
          item: {
            ...rep.item,
            stock: mergedStock,
          },
          usedQty: mergedUsedQty,
          totalEarned: mergedEarned,
          spent: mergedSpent,
          added: mergedAdded,
          accumulated_balance: mergedBalance,
          canBuyPacks: rep.pack_price > 0 ? Math.floor(mergedBalance / rep.pack_price) : 0,
          branchCount: group.length,
        },
      ];
    });
  }, [
    inventoryList,
    packConfigs,
    periodFilteredStockMovements,
    selectedOutletId,
    spentAmounts,
    manualAdded,
    normalizedSalesOrders,
    outletsList,
    menuRecipes,
    menuProducts,
    snapshot?.products,
  ]);

  // 3. Financial KPI Preliminary Totals (Strictly synchronized with the active dateRange & outlet filter)
  const salesOrdersSum = useMemo(() => {
    const scopedOrders = filterReportOrdersByOutlet(normalizedSalesOrders, selectedOutletId);
    return sumReportOrderRevenue(scopedOrders);
  }, [normalizedSalesOrders, selectedOutletId]);

  const totalPb1Tax = useMemo(() => {
    const scoped = filterReportOrdersByOutlet(normalizedSalesOrders, selectedOutletId);
    return scoped.reduce((sum, ord) => sum + getReportOrderTaxAmount(ord), 0);
  }, [normalizedSalesOrders, selectedOutletId]);

  const totalOmzet = salesOrdersSum;

  const totalNetOmzet = useMemo(() => {
    const scoped = filterReportOrdersByOutlet(normalizedSalesOrders, selectedOutletId);
    const orderNet = sumReportOrderNetRevenue(scoped);
    if (orderNet > 0) return orderNet;
    return Math.max(0, totalOmzet - totalPb1Tax);
  }, [normalizedSalesOrders, selectedOutletId, totalOmzet, totalPb1Tax]);
  const totalBomSavings = computedBomPockets.reduce((sum, b) => sum + b.accumulated_balance, 0);

  // Pure BOM savings generated strictly from sales without manual injections
  const totalBomFromSales = computedBomPockets.reduce(
    (sum, b) => sum + Math.max(0, b.totalEarned - b.spent),
    0,
  );

  // 4. Celengan Gaji & Tunjangan Tim Cabang + Kas Keluar Laci Kasir Cabang (Strictly non-OWNER operational branch staff)
  const branchStaffProfiles = useMemo(() => {
    const primaryOutId = resolvePrimaryOutletId(outletsList);
    return staffProfiles.filter((p) => {
      if (isOwnerAccount(p) || p.full_name.trim().toLowerCase() === "iky") return false;
      if (selectedOutletId === "all") return true;
      const pOutletId = p.outlet_id
        ? normalizeOrderOutletId(p.outlet_id, outletsList)
        : primaryOutId;
      return !pOutletId || pOutletId === selectedOutletId;
    });
  }, [staffProfiles, selectedOutletId, outletsList]);

  const dailyStaffSalaryTotal = useMemo(() => {
    return branchStaffProfiles.reduce((sum, p) => {
      const baseDaily = Math.round((p.base_salary || 2000000) / 30);
      const allowDaily = Math.round(p.daily_allowance || 25000);
      return sum + baseDaily + allowDaily;
    }, 0);
  }, [branchStaffProfiles]);

  const currentSalaryPaid = useMemo(() => {
    if (selectedOutletId === "all") {
      return Object.values(salaryPaid).reduce((s, a) => s + Math.round(a), 0);
    }
    return Math.round(salaryPaid[selectedOutletId] || 0);
  }, [salaryPaid, selectedOutletId]);

  const totalSalarySavings = useMemo(() => {
    const totalAccumulated = Math.round(dailyStaffSalaryTotal * operationalDaysWithSales);
    return Math.max(0, Math.round(totalAccumulated - currentSalaryPaid));
  }, [dailyStaffSalaryTotal, operationalDaysWithSales, currentSalaryPaid]);

  const outletCashOutMovements = useMemo(() => {
    const periodFilter = { dateRange };
    return cashMovements.filter((m) => {
      if (m.type !== "out") return false;
      if (!isDateWithinFilter(m.timestamp, periodFilter)) return false;
      if (selectedOutletId === "all") return true;
      return normalizeOrderOutletId(m.outlet_id, outletsList) === selectedOutletId;
    });
  }, [cashMovements, selectedOutletId, outletsList, dateRange]);

  const totalCashOut = useMemo(() => {
    return outletCashOutMovements.reduce((sum, m) => sum + (Number(m.amount) || 0), 0);
  }, [outletCashOutMovements]);

  const totalExpenseAndSalaryPaid = currentSalaryPaid + totalCashOut;

  // Per-Branch Allocation Ratio Resolution (default 30% Operasional / 70% Owner)
  const getOutletOpRatioPct = useCallback(
    (outId?: string | null): number => {
      const primaryOutId = resolvePrimaryOutletId(outletsList) || outletsList[0]?.id || "";
      const key = outId && outId !== "all" ? outId : primaryOutId;
      return branchRatios[key]?.operationalPct ?? 30;
    },
    [branchRatios, outletsList],
  );

  const activeOpRatioPct = useMemo(() => {
    if (selectedOutletId !== "all") {
      return getOutletOpRatioPct(selectedOutletId);
    }
    if (outletsList.length === 1 && outletsList[0]?.id) {
      return getOutletOpRatioPct(outletsList[0].id);
    }
    if (outletsList.length > 1) {
      const sum = outletsList.reduce((acc, o) => acc + getOutletOpRatioPct(o.id), 0);
      return Math.round(sum / outletsList.length);
    }
    return 30;
  }, [selectedOutletId, outletsList, getOutletOpRatioPct]);

  const activeOwnerRatioPct = Math.max(0, 100 - activeOpRatioPct);

  // Scoped Operational Pockets per selectedOutletId
  const scopedOpPockets = useMemo(() => {
    const primaryOutId = resolvePrimaryOutletId(outletsList) || outletsList[0]?.id || "";
    const activeIds = new Set(outletsList.map((o) => o.id));
    return opPockets
      .map((op) => {
        const resolvedId =
          op.outlet_id && activeIds.has(op.outlet_id) ? op.outlet_id : primaryOutId;
        const resolvedName =
          outletsList.find((o) => o.id === resolvedId)?.name || op.outlet_name || "Cabang";
        return {
          ...op,
          outlet_id: resolvedId,
          outlet_name: resolvedName,
        };
      })
      .filter((op) => {
        if (selectedOutletId === "all") return true;
        return op.outlet_id === selectedOutletId;
      });
  }, [opPockets, outletsList, selectedOutletId]);

  // 5. Computed Operational Pockets (per-outlet sales days, capped dari omzet bersih setelah PB1)
  const computedOpPockets = useMemo(
    () =>
      computeOperationalPockets({
        pockets: scopedOpPockets,
        daysByOutlet: operationalDaysByOutlet,
        globalSalesDays: operationalDaysWithSales,
        netOmzet: totalNetOmzet,
        totalBomFromSales,
        totalExpenseAndSalaryPaid,
        activeOpRatioPct,
      }),
    [
      scopedOpPockets,
      operationalDaysByOutlet,
      operationalDaysWithSales,
      totalNetOmzet,
      totalBomFromSales,
      totalExpenseAndSalaryPaid,
      activeOpRatioPct,
    ],
  );
  const payOpAvailableBalance = payOpModal
    ? Math.max(
        0,
        Math.round(
          Number(
            computedOpPockets.find((op) => matchOpPocket(op, payOpModal))?.accumulated_balance ??
              payOpModal.accumulated_balance,
          ),
        ),
      )
    : 0;

  const totalMonthlyOpTarget = useMemo(() => {
    return computedOpPockets.reduce(
      (sum, op) =>
        sum + (Number(op.target_monthly) || Math.round((Number(op.daily_allocation) || 0) * 30)),
      0,
    );
  }, [computedOpPockets]);

  // 6. Financial KPI Totals (Honest Cash Accounting: reveals negative cash deficit when expenses exceed gross profit)
  const ownerProfitTransferDeduction = Number(spentAmounts["__owner_profit__"] || 0);
  const emergencyFundTransferDeduction = Number(spentAmounts["__emergency_fund__"] || 0);

  const rawTotalOpSavings = computedOpPockets.reduce((sum, op) => sum + op.accumulated_balance, 0);
  const totalOpSavings = Math.max(0, rawTotalOpSavings - emergencyFundTransferDeduction);
  const labaBersihRiilWaterfall = useMemo(
    () => computeLabaBersihRiilWaterfall(totalNetOmzet, totalBomFromSales, rawTotalOpSavings),
    [totalNetOmzet, totalBomFromSales, rawTotalOpSavings],
  );

  const baseProfit = Math.round(
    labaBersihRiilWaterfall - currentSalaryPaid - totalCashOut,
  );
  const labaBersihMurni = Math.round(baseProfit - ownerProfitTransferDeduction);

  // ACTION: Cairkan Gaji & Tunjangan Tim
  async function handleDisburseSalary() {
    const amt = Number(paySalaryAmount);
    if (amt <= 0) {
      toast.error("Nominal pencairan gaji harus lebih dari 0");
      return;
    }
    if (amt > totalSalarySavings) {
      toast.error(`Nominal melebihi saldo celengan gaji (${formatRupiah(totalSalarySavings)})`);
      return;
    }

    setPayingSalaryLoading(true);
    try {
      const activeOutletKey = selectedOutletId;
      const updatedSalaryPaid = {
        ...salaryPaid,
        [activeOutletKey]: (salaryPaid[activeOutletKey] || 0) + amt,
      };
      setSalaryPaid(updatedSalaryPaid);

      const activeOutletName =
        outletsList.find((o) => o.id === selectedOutletId)?.name || "Semua Cabang (HQ)";

      const newHist: MoneyAllocationHistoryItem = {
        id: `hist-sal-${Date.now()}`,
        outlet_id: selectedOutletId,
        outlet_name: activeOutletName,
        type: "bayar_gaji",
        title: `Pencairan Gaji & Tunjangan Tim (${branchStaffProfiles.length} Karyawan)`,
        amount: amt,
        timestamp: new Date().toISOString(),
        note: paySalaryNote || "Pencairan Gaji & Tunjangan Harian kru cabang",
      };

      const updatedHistory = [newHist, ...history];
      setHistory(updatedHistory);

      await persistSettings(
        packConfigs,
        spentAmounts,
        manualAdded,
        opPockets,
        updatedHistory,
        updatedSalaryPaid,
      );

      toast.success(
        `Berhasil mencairkan ${formatRupiah(amt)} untuk gaji & tunjangan tim ${activeOutletName}!`,
      );
      setPaySalaryModal(false);
      setPaySalaryAmount(0);
      setPaySalaryNote("");
    } catch (err: any) {
      toast.error("Gagal mencairkan celengan gaji", { description: err.message });
    } finally {
      setPayingSalaryLoading(false);
    }
  }

  // ACTION: Add New Inventory Item with Pack Config
  async function handleCreateNewItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newItemName.trim()) {
      toast.error("Nama bahan baku wajib diisi");
      return;
    }
    setSavingNewItem(true);
    try {
      const bId =
        snapshot?.businessId ||
        (typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
          : "");

      const calculatedUnitCost =
        newItemPackPrice > 0 && newItemPackSize > 0
          ? Math.round(newItemPackPrice / newItemPackSize)
          : 0;

      const created = await createInventoryItem(
        {
          name: newItemName.trim(),
          category: newItemCategory.trim() || "Bahan Baku Kebab",
          unit: newItemUnit.trim() || "pcs",
          stock: Number(newItemInitialStock) || 0,
          minimum_stock: 5,
          cost_price: calculatedUnitCost,
          outlet_id: selectedOutletId === "all" ? null : selectedOutletId,
        },
        bId || undefined,
      );

      // Save pack config
      const updatedConfigs = {
        ...packConfigs,
        [created.id]: {
          pack_size: Number(newItemPackSize) || 1,
          pack_price: Number(newItemPackPrice) || 0,
        },
      };

      setPackConfigs(updatedConfigs);
      await persistSettings(updatedConfigs, spentAmounts, manualAdded, opPockets, history);

      toast.success(`Bahan baku "${created.name}" berhasil ditambahkan ke Inventory & Celengan!`);
      setIsAddingItemModal(false);
      setNewItemName("");
      setNewItemInitialStock(0);
      setNewItemPackSize(20);
      setNewItemPackPrice(20000);
      await loadData();
    } catch (err) {
      console.error("[MoneyAllocationPage] Error creating item:", err);
      toast.error("Gagal menambahkan bahan baku");
    } finally {
      setSavingNewItem(false);
    }
  }

  // ACTION: Save Pack Config Edit
  async function handleSavePackConfig() {
    if (!editingPackItem) return;
    const updatedConfigs = {
      ...packConfigs,
      [editingPackItem.id]: {
        pack_size: Number(editPackSize) > 0 ? Number(editPackSize) : 1,
        pack_price: Number(editPackPrice) >= 0 ? Number(editPackPrice) : 0,
      },
    };
    setPackConfigs(updatedConfigs);
    await persistSettings(updatedConfigs, spentAmounts, manualAdded, opPockets, history);
    setEditingPackItem(null);
    toast.success(`Pengaturan kemasan untuk "${editingPackItem.name}" berhasil disimpan!`);
  }

  // ACTION: Belanja Bahan Baku (Deduct Celengan & Record Stock In)
  async function handleExecuteSpend() {
    if (!spendingItem) return;
    const packs = Number(spendPacks);
    if (packs <= 0) {
      toast.error("Jumlah pack belanja minimal 1");
      return;
    }

    const totalCost = spendingItem.pack_price * packs;
    if (spendingItem.accumulated_balance < totalCost) {
      toast.error(
        `Saldo celengan tidak mencukupi! Saldo: ${formatRupiah(spendingItem.accumulated_balance)}, Dibutuhkan: ${formatRupiah(totalCost)}`,
      );
      return;
    }

    setSpendingLoading(true);
    try {
      const addedQuantity = packs * spendingItem.pack_size;

      // 1. Record Real Stock In to Inventory
      await recordStockIn({
        inventory_item_id: spendingItem.item.id,
        quantity: addedQuantity,
        unit_cost: spendingItem.unit_cost,
        notes: `Restock ${packs} Pack dari Celengan Bahan Baku`,
      });

      // 2. Update spent amount for this item
      const updatedSpent = {
        ...spentAmounts,
        [spendingItem.item.id]: (spentAmounts[spendingItem.item.id] || 0) + totalCost,
      };

      // 3. Record History
      const activeOutletName =
        outletsList.find((o) => o.id === selectedOutletId)?.name || "Semua Cabang (HQ)";

      const newHistoryItem: MoneyAllocationHistoryItem = {
        id: `hist-spend-${Date.now()}`,
        outlet_id: selectedOutletId,
        outlet_name: activeOutletName,
        type: "belanja_bahan",
        title: `Belanja ${packs} Pack ${spendingItem.item.name}`,
        amount: totalCost,
        timestamp: new Date().toISOString(),
        note: spendNote || `Restock +${addedQuantity} ${spendingItem.item.unit} ke Inventory`,
      };

      const updatedHistory = [newHistoryItem, ...history];

      setSpentAmounts(updatedSpent);
      setHistory(updatedHistory);
      await persistSettings(packConfigs, updatedSpent, manualAdded, opPockets, updatedHistory);

      setSpendingItem(null);
      setSpendPacks(1);
      setSpendNote("");
      toast.success(
        `Berhasil belanja! Saldo terpotong ${formatRupiah(totalCost)} & Stok bertambah +${addedQuantity} ${spendingItem.item.unit}`,
      );
      await loadData();
    } catch (err) {
      console.error("[MoneyAllocationPage] Spend error:", err);
      toast.error("Gagal memproses belanja bahan baku");
    } finally {
      setSpendingLoading(false);
    }
  }

  // ACTION: Suntik / Tambah Saldo Celengan Bahan Baku (Owner Top-Up)
  async function handleExecuteTopUp() {
    if (!topUpItem) return;
    const amount = Number(topUpAmount);
    if (amount <= 0) {
      toast.error("Nominal suntik saldo harus lebih dari Rp 0");
      return;
    }

    // Zero-Sum Validation: Reject if amount exceeds source pocket balance
    if (topUpSource === "owner_profit" || topUpSource === "branch_profit") {
      if (amount > labaBersihMurni) {
        toast.error(
          `Nominal (${formatRupiah(amount)}) melebihi sisa Laba Murni Owner yang tersedia (${formatRupiah(labaBersihMurni)})!`,
        );
        return;
      }
    } else if (topUpSource === "emergency_fund") {
      if (amount > totalOpSavings) {
        toast.error(
          `Nominal (${formatRupiah(amount)}) melebihi sisa Dana Darurat/Operasional yang tersedia (${formatRupiah(totalOpSavings)})!`,
        );
        return;
      }
    }

    setTopUpLoading(true);
    try {
      let updatedSpent = { ...spentAmounts };
      if (topUpSource === "owner_profit" || topUpSource === "branch_profit") {
        updatedSpent["__owner_profit__"] = (updatedSpent["__owner_profit__"] || 0) + amount;
      } else if (topUpSource === "emergency_fund") {
        updatedSpent["__emergency_fund__"] = (updatedSpent["__emergency_fund__"] || 0) + amount;
      }

      const updatedManual = {
        ...manualAdded,
        [topUpItem.item.id]: (manualAdded[topUpItem.item.id] || 0) + amount,
      };

      const sourceLabel =
        topUpSource === "owner_capital"
          ? "Uang Pribadi / Suntikan Modal Owner"
          : topUpSource === "branch_profit" || topUpSource === "owner_profit"
            ? "Ambil dari Kantong Profit Owner Cabang Ini"
            : "Ambil dari Dana Darurat Cabang Ini";

      const activeOutletName =
        outletsList.find((o) => o.id === selectedOutletId)?.name || "Semua Cabang (HQ)";

      const newHistoryItem: MoneyAllocationHistoryItem = {
        id: `hist-topup-${Date.now()}`,
        outlet_id: selectedOutletId,
        outlet_name: activeOutletName,
        type: "suntik_saldo",
        title: `+ Tambah Saldo ${topUpItem.item.name}`,
        amount: amount,
        timestamp: new Date().toISOString(),
        note: topUpNote ? `${topUpNote} (${sourceLabel})` : `Sumber: ${sourceLabel}`,
      };

      const updatedHistory = [newHistoryItem, ...history];

      setSpentAmounts(updatedSpent);
      setManualAdded(updatedManual);
      setHistory(updatedHistory);
      await persistSettings(
        packConfigs,
        updatedSpent,
        updatedManual,
        opPockets,
        updatedHistory,
        salaryPaid,
      );

      setTopUpModalOpen(false);
      setTopUpItem(null);
      setTopUpAmount(100000);
      setTopUpNote("");
      toast.success(
        `Berhasil menambah saldo ${formatRupiah(amount)} untuk ${topUpItem.item.name} (${sourceLabel})!`,
      );
      await loadData();
    } catch (err: any) {
      toast.error("Gagal menambah saldo", { description: err.message });
    } finally {
      setTopUpLoading(false);
    }
  }

  // ACTION: Bayar Biaya Operasional
  async function handleExecutePayOp() {
    if (!payOpModal || payOpSubmittingRef.current) return;
    const amount = Math.round(Number(payOpAmount));
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      toast.error("Nominal pembayaran harus lebih dari Rp0");
      return;
    }

    const currentPocket = computedOpPockets.find((op) => matchOpPocket(op, payOpModal));
    const availableBalance = Math.max(
      0,
      Math.round(Number(currentPocket?.accumulated_balance ?? payOpModal.accumulated_balance)),
    );
    if (amount > availableBalance) {
      toast.error(`Saldo pos tidak cukup. Saldo tersedia: ${formatRupiah(availableBalance)}.`);
      return;
    }

    payOpSubmittingRef.current = true;
    setPayOpLoading(true);
    try {
      let updatedCount = 0;
      const updatedOp = opPockets.map((op) => {
        if (!matchOpPocket(op, payOpModal)) return op;
        updatedCount += 1;
        return {
          ...op,
          total_paid: (op.total_paid || 0) + amount,
          last_paid_date: new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Jakarta",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date()),
        };
      });
      if (updatedCount === 0) {
        throw new Error("Pos operasional yang akan dibayar tidak ditemukan.");
      }

      const payOutletId = payOpModal.outlet_id || selectedOutletId;
      const activeOutletName =
        payOpModal.outlet_name ||
        outletsList.find((o) => o.id === payOutletId)?.name ||
        "Semua Cabang (HQ)";

      const newHistoryItem: MoneyAllocationHistoryItem = {
        id: `hist-pay-${Date.now()}`,
        outlet_id: payOutletId,
        outlet_name: activeOutletName,
        type: "bayar_operasional",
        title: `Bayar ${payOpModal.name}`,
        amount,
        timestamp: new Date().toISOString(),
        note: payOpNote || "Pembayaran pos operasional harian",
      };

      const updatedHistory = [newHistoryItem, ...history];
      await persistSettings(packConfigs, spentAmounts, manualAdded, updatedOp, updatedHistory);

      setOpPockets(updatedOp);
      setHistory(updatedHistory);
      setPayOpModal(null);
      setPayOpAmount(0);
      setPayOpNote("");
      toast.success(
        `Pembayaran ${payOpModal.name} ${activeOutletName} sebesar ${formatRupiah(amount)} berhasil dicatat.`,
      );
    } catch (err: any) {
      toast.error("Gagal mencatat pembayaran operasional", {
        description: err?.message || "Periksa koneksi lalu coba lagi.",
      });
    } finally {
      payOpSubmittingRef.current = false;
      setPayOpLoading(false);
    }
  }

  async function handleExecuteOpTopUp() {
    if (!opTopUpModal) return;
    const amount = Math.round(Number(opTopUpAmount));
    if (amount <= 0) {
      toast.error("Nominal top-up harus lebih dari 0");
      return;
    }
    setOpTopUpLoading(true);
    try {
      const updated = applyManualTopUpToPocket(
        opPockets,
        opTopUpModal,
        amount,
      ) as OperationalExpensePocket[];
      setOpPockets(updated);
      await persistSettings(packConfigs, spentAmounts, manualAdded, updated, history);
      toast.success(`+${formatRupiah(amount)} ditambahkan khusus ke "${opTopUpModal.name}" saja.`);
      setOpTopUpModal(null);
      setOpTopUpAmount(0);
    } catch (err: any) {
      toast.error("Gagal top-up pos operasional", { description: err?.message });
    } finally {
      setOpTopUpLoading(false);
    }
  }

  // ACTION: Tambah Pos Operasional Baru (Wajib terikat ke outlet_id)
  async function handleAddOpPocket() {
    if (!newOpName.trim()) {
      toast.error("Nama pos operasional tidak boleh kosong");
      return;
    }
    const targetOutId =
      newOpOutletId ||
      (selectedOutletId !== "all"
        ? selectedOutletId
        : resolvePrimaryOutletId(outletsList) || outletsList[0]?.id || "");
    if (!targetOutId) {
      toast.error("Pilih cabang / outlet untuk pos biaya ini");
      return;
    }
    const targetOutName = outletsList.find((o) => o.id === targetOutId)?.name || "Cabang";

    const newPocket: OperationalExpensePocket = {
      id: `op-${targetOutId}-${Date.now()}`,
      outlet_id: targetOutId,
      outlet_name: targetOutName,
      name: newOpName.trim(),
      category: newOpCategory,
      target_monthly: Number(newOpMonthly) || 300000,
      daily_allocation: Number(newOpDaily) || 10000,
      days_collected: 0,
      accumulated_balance: 0,
      total_paid: 0,
    };

    const updatedOp = [...opPockets, newPocket];
    setOpPockets(updatedOp);
    await persistSettings(packConfigs, spentAmounts, manualAdded, updatedOp, history);

    setIsAddingOp(false);
    setNewOpName("");
    toast.success(`Pos biaya "${newPocket.name}" berhasil ditambahkan untuk ${targetOutName}!`);
  }

  // ACTION: Hapus Pos Operasional
  async function handleDeleteOpPocket(target: OpPocketLike) {
    const updated = opPockets.filter((p) => !matchOpPocket(p, target));
    setOpPockets(updated);
    await persistSettings(packConfigs, spentAmounts, manualAdded, updated, history);
    toast.success("Pos operasional dihapus");
  }

  return (
    <div className="space-y-6 w-full max-w-none pb-12">
      {/* 1. Header Banner & Filter Outlet */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-6 overflow-hidden min-w-0">
        <div className="flex flex-col gap-3">
          <div className="w-full min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-muted-foreground font-semibold text-xs uppercase tracking-wider mb-1">
              <PiggyBank className="w-4 h-4 shrink-0" />
              <span>HQ Smart Financial Vault</span>
            </div>
            <h1 className="text-3xl font-black tracking-normal text-foreground leading-snug">
              Alokasi &amp; Celengan
            </h1>
            <p className="mt-1 text-xs text-muted-foreground max-w-2xl leading-relaxed">
              Pembagian otomatis omzet ke modal bahan, operasional, dan laba bersih.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full">
            {/* Filter Periode Waktu */}
            <div className="flex items-center gap-2.5 rounded-2xl border border-border bg-background px-3.5 py-2 shadow-xs">
              <Calendar className="w-4 h-4 text-muted-foreground shrink-0" />
              <div className="flex flex-col items-start justify-center min-w-0">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground leading-none">
                  Periode
                </span>
                <select
                  aria-label="Pilih Periode Akumulasi"
                  value={dateRange}
                  onChange={(e) => setDateRange(e.target.value as DateRangePreset)}
                  className="p-0 m-0 pl-0 bg-transparent appearance-none leading-tight font-semibold text-sm text-foreground focus:outline-none cursor-pointer mt-0.5"
                >
                  <option value="today">Hari Ini</option>
                  <option value="yesterday">Kemarin</option>
                  <option value="last_7_days">7 Hari Terakhir</option>
                  <option value="this_month">Bulan Ini</option>
                  <option value="all">Semua Waktu (Akumulasi Aktif)</option>
                  <option value="custom">Pilih Tanggal / Rentang</option>
                </select>
              </div>
              <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 self-center pointer-events-none" />
            </div>

            {dateRange === "custom" && (
              <div className="flex items-center gap-1.5 rounded-2xl border border-border bg-background px-2.5 py-1.5 shadow-xs">
                <input
                  type="date"
                  aria-label="Tanggal mulai periode WIB"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-foreground focus:outline-none cursor-pointer"
                />
                <span className="text-muted-foreground text-xs font-bold">—</span>
                <input
                  type="date"
                  aria-label="Tanggal akhir periode WIB"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-foreground focus:outline-none cursor-pointer"
                />
              </div>
            )}

            <div className="flex items-center gap-2.5 rounded-2xl border border-border bg-background px-3.5 py-2 shadow-xs">
              <Store className="w-4 h-4 text-muted-foreground shrink-0" />
              <div className="flex flex-col items-start justify-center min-w-0">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground leading-none">
                  Cabang
                </span>
                <select
                  aria-label="Pilih Cabang Outlet"
                  value={selectedOutletId}
                  onChange={(e) => setSelectedOutletId(e.target.value)}
                  className="p-0 m-0 pl-0 bg-transparent appearance-none leading-tight font-semibold text-sm text-foreground focus:outline-none cursor-pointer mt-0.5"
                >
                  <option value="all">Semua Cabang (HQ Consolidate)</option>
                  {outletsList.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 self-center pointer-events-none" />
            </div>

            <Button
              variant="outline"
              size="icon"
              className="rounded-2xl"
              onClick={() => {
                loadData();
                if (onRefresh) onRefresh();
              }}
              title="Refresh Data Realtime"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>

        {/* 2. Top Summary KPI Cards: withhold KPI numbers (render skeleton) until full Promise.all finishes to eliminate flicker */}
        {loading || !hasLoadedData ? (
          <div
            aria-label="Memuat ringkasan KPI alokasi keuangan"
            className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-4 border-t border-border/60 pt-5"
          >
            {[0, 1, 2, 3, 4].map((skeletonIdx) => (
              <div
                key={skeletonIdx}
                className="rounded-2xl border border-border/70 bg-muted/35 p-4 shadow-xs animate-pulse space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-3.5 w-28 rounded bg-muted-foreground/20" />
                  <div className="w-8 h-8 shrink-0 rounded-xl bg-muted-foreground/15" />
                </div>
                <div className="h-6 w-32 rounded bg-muted-foreground/25" />
                <div className="h-2.5 w-24 rounded bg-muted-foreground/15" />
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-4 border-t border-border/60 pt-5">
            {/* Omzet Masuk */}
            <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <span className="text-xs font-bold text-muted-foreground leading-snug">
                  1. Total Omzet (Bersih non-PB1)
                </span>
                <div className="w-8 h-8 shrink-0 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                  <Receipt className="w-4 h-4" />
                </div>
              </div>
              <p className="mt-2 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap font-mono text-foreground">
                {formatRupiah(totalNetOmzet)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground font-medium">
                {(() => {
                  const scopedCount = filterReportOrdersByOutlet(
                    normalizedSalesOrders,
                    selectedOutletId,
                  ).length;
                  if (scopedCount <= 0) {
                    return "0 transaksi • periode & cabang aktif";
                  }
                  return totalOmzet > totalNetOmzet
                    ? `${scopedCount} transaksi • Kotor ${formatRupiah(totalOmzet)}`
                    : `${scopedCount} transaksi • periode & cabang aktif`;
                })()}
              </p>
            </div>

            {/* Tabungan BOM */}
            <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <span className="text-xs font-bold text-muted-foreground leading-snug">
                  2. Celengan Bahan (BOM)
                </span>
                <div className="w-8 h-8 shrink-0 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                  <Boxes className="w-4 h-4" />
                </div>
              </div>
              <p className="mt-2 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap font-mono text-foreground">
                {formatRupiah(totalBomSavings)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground font-medium">
                Saldo bahan tersisa (periode &amp; cabang sama)
              </p>
            </div>

            {/* Tabungan Operasional Harian */}
            <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <span className="text-xs font-bold text-muted-foreground leading-snug">
                  3. Celengan Operasional
                </span>
                <div className="w-8 h-8 shrink-0 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                  <Zap className="w-4 h-4" />
                </div>
              </div>
              <p className="mt-2 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap font-mono text-foreground">
                {formatRupiah(totalOpSavings)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground font-medium">
                {selectedOutletId === "all" && outletsList.length > 1
                  ? `Sesuai rasio masing-masing cabang (Target: ${formatRupiah(totalMonthlyOpTarget)}/bln)`
                  : `${activeOpRatioPct}% Laba Kotor (Target: ${formatRupiah(totalMonthlyOpTarget)}/bln)`}
              </p>
            </div>

            {/* Kas Keluar & Realisasi Gaji Cair */}
            <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <span className="text-xs font-bold text-muted-foreground leading-snug">
                  4. Kas &amp; Gaji Keluar
                </span>
                <div className="w-8 h-8 shrink-0 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <p
                className={`mt-2 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap font-mono ${
                  currentSalaryPaid + totalCashOut > 0 ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                {formatRupiah(currentSalaryPaid + totalCashOut)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground font-medium">
                Pengeluaran &amp; gaji cair
              </p>
            </div>

            {/* Laba Bersih Murni Owner */}
            {userRole !== "manager" || managerPermissions?.can_view_owner_net_profit !== false ? (
              <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <span className="text-xs font-bold text-muted-foreground leading-snug">
                    5. Laba Bersih Owner
                  </span>
                  <div className="w-8 h-8 shrink-0 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                    <TrendingUp className="w-4 h-4" />
                  </div>
                </div>
                <p
                  className={`mt-2 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap font-mono ${
                    labaBersihMurni < 0 ? "text-destructive" : "text-foreground"
                  }`}
                >
                  {formatRupiah(labaBersihMurni)}
                </p>
                <p
                  className={`mt-1 text-xs font-medium ${
                    labaBersihMurni < 0 ? "text-destructive font-semibold" : "text-muted-foreground"
                  }`}
                >
                  {labaBersihMurni < 0
                    ? "Defisit kas (pengeluaran melebihi laba)"
                    : "Omzet − HPP − operasional − gaji/kas keluar (periode aktif)"}
                </p>
              </div>
            ) : (
              <div className="rounded-2xl border border-border/60 bg-muted/20 p-4 shadow-xs overflow-hidden flex flex-col justify-between opacity-70">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-muted-foreground leading-snug">
                    5. Laba Bersih Owner
                  </span>
                  <span className="text-xs bg-muted px-2 py-0.5 rounded-full font-bold text-muted-foreground shrink-0">
                    Terkunci
                  </span>
                </div>
                <p className="mt-2 text-sm font-bold text-muted-foreground">
                  Khusus Hak Akses Owner
                </p>
              </div>
            )}
          </div>
        )}

        {!loading && hasLoadedData && (
          <div className="mt-6 rounded-2xl border border-border/60 bg-muted/25 p-4 space-y-2 overflow-hidden">
            <h3 className="text-xs font-black uppercase tracking-wide text-foreground">
              Alur Potong Kas Otomatis (3 Lapis, di luar PB1)
            </h3>
            <div className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground">1. Omzet Bersih (non-PB1)</span>
                <span className="font-mono font-bold tabular-nums text-foreground">
                  {formatRupiah(totalNetOmzet)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  2. (-) HPP Bahan Baku / BOM (real-time dari penjualan)
                </span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  -{formatRupiah(totalBomFromSales)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  3. (-) Biaya Operasional Harian (per pos, hari aktif + sisih manual)
                </span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  -{formatRupiah(rawTotalOpSavings)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60 font-bold text-foreground">
                <span>= Laba Bersih Riil (uang bebas owner, sebelum gaji dan kas keluar)</span>
                <span className="font-mono tabular-nums text-primary">
                  {formatRupiah(labaBersihRiilWaterfall)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Multi-Branch Comparison Cards (HQ Summary View - Strict Per-Branch Isolation) */}
        {!loading && hasLoadedData && selectedOutletId === "all" && outletsList.length > 0 && (
          <div className="mt-6 rounded-2xl border border-border/60 bg-muted/30 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground/75">
                  <Store className="w-4 h-4" />
                </div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Ringkasan per Cabang
                </h3>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {outletsList.map((out) => {
                const primaryOutId = resolvePrimaryOutletId(outletsList);
                const outOrders = normalizedSalesOrders.filter((o) => o.outlet_id === out.id);
                const outBom = estimateOrdersBomMetrics({
                  orders: outOrders,
                  products: menuProducts.length > 0 ? menuProducts : snapshot?.products || [],
                  menuRecipes,
                  inventoryItems: inventoryList,
                });
                const outRevenue = outBom.totalRevenue;
                const outBomFromSales = outBom.totalBomCost;
                const outItems = inventoryList.filter((it) => {
                  const itOutId = it.outlet_id
                    ? normalizeOrderOutletId(it.outlet_id, outletsList)
                    : primaryOutId;
                  return itOutId === out.id;
                });
                const outManualAdded = outItems.reduce(
                  (sum, it) => sum + (Number(manualAdded[it.id]) || 0),
                  0,
                );
                const outSpent = outItems.reduce(
                  (sum, it) => sum + (Number(spentAmounts[it.id]) || 0),
                  0,
                );
                const outBomSavings = Math.max(0, outBomFromSales - outSpent + outManualAdded);
                const outBranchOps = computedOpPockets.filter((op) => op.outlet_id === out.id);
                const outOpCost = outBranchOps.reduce(
                  (sum, op) => sum + Math.round(op.accumulated_balance || 0),
                  0,
                );
                const outSalaryPaid = Math.round(salaryPaid[out.id] || 0);
                const outCashOut = cashMovements
                  .filter(
                    (m) =>
                      m.type === "out" &&
                      normalizeOrderOutletId(m.outlet_id, outletsList) === out.id,
                  )
                  .reduce((sum, m) => sum + (Number(m.amount) || 0), 0);
                const outOpRatioPct = getOutletOpRatioPct(out.id);
                const outProfit = Math.round(
                  outRevenue - outBomFromSales - outOpCost - outSalaryPaid - outCashOut,
                );

                return (
                  <div
                    key={out.id}
                    className="rounded-xl border border-border bg-card p-3.5 space-y-2 shadow-xs"
                  >
                    <div className="flex items-center justify-between border-b border-border/50 pb-1.5">
                      <span className="font-black text-xs text-foreground truncate">
                        {out.name}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge variant="secondary" className="text-xs font-mono">
                          {outOpRatioPct}% / {100 - outOpRatioPct}%
                        </Badge>
                        <Badge variant="outline" className="text-xs font-mono font-bold">
                          {out.code || "CABANG"}
                        </Badge>
                      </div>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex justify-between text-muted-foreground">
                        <span>1. Total Omzet Masuk:</span>
                        <span className="font-semibold text-foreground tabular-nums">
                          {formatRupiah(outRevenue)}
                        </span>
                      </div>
                      <div className="flex justify-between text-muted-foreground">
                        <span>2. Celengan Bahan (BOM):</span>
                        <span className="font-normal text-foreground tabular-nums">
                          {formatRupiah(outBomSavings)}
                        </span>
                      </div>
                      <div className="flex justify-between text-muted-foreground">
                        <span>3. Kebutuhan Operasional:</span>
                        <span className="font-normal text-foreground tabular-nums">
                          -{formatRupiah(outOpCost)}
                        </span>
                      </div>
                      {outSalaryPaid + outCashOut > 0 && (
                        <div className="flex justify-between text-muted-foreground">
                          <span>4. Kas &amp; Gaji Keluar:</span>
                          <span className="font-normal text-foreground tabular-nums">
                            -{formatRupiah(outSalaryPaid + outCashOut)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between pt-1.5 border-t border-border/60 font-semibold text-foreground">
                        <span>
                          {outSalaryPaid + outCashOut > 0 ? "5." : "4."} Estimasi Profit Bersih:
                        </span>
                        <span
                          className={`font-bold tabular-nums ${
                            outProfit < 0 ? "text-destructive" : "text-foreground"
                          }`}
                        >
                          {formatRupiah(outProfit)}
                        </span>
                      </div>
                      {outProfit < 0 && (
                        <p className="text-xs text-destructive font-medium text-right">
                          Defisit kas (pengeluaran melebihi laba)
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 3. Section 1: Celengan Belanja Bahan Baku (BOM Repurchase Pocket) */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-6 space-y-4 overflow-hidden min-w-0">
        <div className="flex flex-col gap-3 border-b border-border/60 pb-3">
          <button
            type="button"
            onClick={() => setBomCelenganOpen((v) => !v)}
            className="w-full text-left rounded-xl -m-1 p-1 hover:bg-muted/40 transition-colors"
            aria-expanded={bomCelenganOpen}
          >
            <div className="w-full min-w-0 space-y-1.5">
              <div className="flex items-center gap-2.5">
                <div className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground/75 shrink-0">
                  <Boxes className="w-4 h-4" />
                </div>
                <h2 className="text-base font-black text-foreground leading-snug flex-1">
                  Celengan Belanja Bahan Baku (Sinkron Inventory HQ)
                </h2>
                {bomCelenganOpen ? (
                  <ChevronDown className="w-5 h-5 text-muted-foreground shrink-0" />
                ) : (
                  <ChevronRight className="w-5 h-5 text-muted-foreground shrink-0" />
                )}
              </div>
              {bomCelenganOpen ? (
                <p className="text-xs text-muted-foreground w-full leading-relaxed max-w-3xl">
                  Terkoneksi langsung ke database <strong>Inventory Management</strong>. Saat menu
                  kebab terjual di POS, stok berkurang dan saldo celengan bahan baku otomatis
                  terakumulasi per porsi untuk belanja kembali.
                </p>
              ) : (
                <p className="text-xs font-semibold text-foreground">
                  {computedBomPockets.length} bahan baku • Total saldo{" "}
                  <span className="font-mono tabular-nums">{formatRupiah(totalBomSavings)}</span>
                </p>
              )}
            </div>
          </button>
          {bomCelenganOpen && (
            <div className="flex flex-wrap items-center gap-2 w-full">
              {computedBomPockets.length > 0 && (
                <Button
                  size="sm"
                  className="rounded-xl font-bold text-xs gap-1.5 shadow-brand bg-primary hover:bg-primary/90 text-primary-foreground whitespace-nowrap shrink-0"
                  onClick={() => setIsAddingItemModal(true)}
                >
                  <PackagePlus className="size-3.5 shrink-0" />
                  Tambah Bahan Baku &amp; Setting Kemasan
                </Button>
              )}
              <Badge
                variant="outline"
                className="text-xs font-bold font-mono whitespace-nowrap shrink-0"
              >
                Total Saldo BOM: {formatRupiah(totalBomSavings)}
              </Badge>
            </div>
          )}
        </div>

        {bomCelenganOpen && computedBomPockets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-10 text-center space-y-3">
            <div className="mx-auto size-12 rounded-2xl bg-muted flex items-center justify-center text-muted-foreground">
              <Boxes className="size-6" />
            </div>
            <div className="max-w-md mx-auto">
              <h3 className="font-bold text-sm text-foreground">
                Belum ada bahan baku di Inventory
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Silakan tambah bahan baku terlebih dahulu (otomatis tersimpan ke Inventory HQ &amp;
                Resep BOM).
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => setIsAddingItemModal(true)}
              className="rounded-xl font-bold text-xs gap-1.5"
            >
              <Plus className="size-3.5" />
              Tambah Bahan Baku Sekarang
            </Button>
          </div>
        ) : bomCelenganOpen ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {computedBomPockets.map((pocket) => (
              <div
                key={pocket.item.id}
                className="rounded-2xl border border-border bg-card/60 hover:bg-card/90 transition-all p-4 flex flex-col justify-between shadow-xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-black text-sm text-foreground truncate flex items-center gap-1.5">
                        <span className="truncate">{pocket.item.name}</span>
                        {(pocket as any).branchCount > 1 && (
                          <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-xs font-bold text-primary">
                            {(pocket as any).branchCount} Cabang
                          </span>
                        )}
                      </h3>
                      <span className="text-[11px] font-medium text-muted-foreground block mt-0.5">
                        {formatRupiah(pocket.pack_price)} / {pocket.item.unit || "pack"} •{" "}
                        {Number(
                          pocket.item.yield_per_unit || pocket.pack_size || 20,
                        ).toLocaleString("id-ID")}{" "}
                        {pocket.item.yield_unit || "pcs"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {pocket.item.stock <= (pocket.item.minimum_stock ?? 5) && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 border border-rose-500/30 px-2 py-0.5 text-xs font-bold text-rose-600 whitespace-nowrap">
                          Perlu Restock
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPackItem(pocket.item);
                          setEditPackSize(pocket.pack_size);
                          setEditPackPrice(pocket.pack_price);
                        }}
                        className="text-muted-foreground hover:text-primary p-1 rounded-md"
                        title="Atur Ukuran Kemasan dan Harga Beli"
                      >
                        <Settings className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 rounded-xl bg-muted/40 border border-border/60 p-3 space-y-1.5">
                    <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">
                      Saldo Siap Belanja
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-black font-mono text-foreground">
                        {formatRupiah(pocket.accumulated_balance)}
                      </span>
                      {pocket.canBuyPacks >= 1 ? (
                        <span className="text-xs font-bold text-foreground/80">
                          (Cukup beli {pocket.canBuyPacks} {pocket.item.unit || "pack"})
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          (Belum cukup 1 {pocket.item.unit || "pack"})
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-muted-foreground border-t border-border/60 pt-1.5 flex flex-wrap items-center gap-1.5">
                      <span>
                        Stok:{" "}
                        <strong>
                          {pocket.item.stock} {pocket.item.unit}
                        </strong>
                      </span>
                      <span>•</span>
                      <span>
                        Terpakai:{" "}
                        <strong>
                          {Number(pocket.usedQty.toFixed(3)).toLocaleString("id-ID", {
                            maximumFractionDigits: 3,
                          })}{" "}
                          {pocket.item.unit}
                        </strong>
                        {(() => {
                          const equiv = computeStockYieldEquivalent({
                            stock: pocket.usedQty,
                            unit: pocket.item.unit,
                            yield_per_unit: pocket.item.yield_per_unit,
                            yield_unit: pocket.item.yield_unit,
                          });
                          if (!equiv) return null;
                          return (
                            <span className="opacity-80">
                              {" "}
                              (
                              {equiv.quantity.toLocaleString("id-ID", {
                                maximumFractionDigits: 3,
                              })}{" "}
                              {equiv.unit})
                            </span>
                          );
                        })()}
                      </span>
                      <span>•</span>
                      <span>
                        Belanja: <strong>{formatRupiah(pocket.spent)}</strong>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-border flex items-center justify-between gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-xl font-bold text-xs gap-1 flex-1"
                    onClick={() => {
                      setTopUpItem(pocket);
                      setTopUpAmount(
                        Math.max(100000, pocket.pack_price - pocket.accumulated_balance),
                      );
                      setTopUpModalOpen(true);
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Saldo
                  </Button>
                  <Button
                    size="sm"
                    className="rounded-xl font-bold text-xs gap-1 bg-primary hover:bg-primary/90 text-primary-foreground flex-1"
                    disabled={pocket.accumulated_balance < pocket.pack_price}
                    onClick={() => {
                      setSpendingItem(pocket);
                      setSpendPacks(Math.max(1, Math.min(pocket.canBuyPacks, 1)));
                    }}
                  >
                    <ShoppingCart className="size-3.5" />
                    Restock
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* 4. Section 2: Celengan Biaya Operasional Harian (Sewa Kios, Listrik, Parkir) */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-6 space-y-4 overflow-hidden min-w-0">
        <div className="flex flex-col gap-3 border-b border-border/60 pb-3">
          <button
            type="button"
            onClick={() => setOpCelenganOpen((v) => !v)}
            className="w-full text-left rounded-xl -m-1 p-1 hover:bg-muted/40 transition-colors"
            aria-expanded={opCelenganOpen}
          >
            <div className="w-full min-w-0 space-y-1.5">
              <div className="flex items-center gap-2.5">
                <div className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground/75 shrink-0">
                  <ReceiptText className="w-4 h-4" />
                </div>
                <h2 className="text-base font-black text-foreground leading-snug flex-1">
                  Celengan Biaya Operasional Harian
                </h2>
                {opCelenganOpen ? (
                  <ChevronDown className="w-5 h-5 text-muted-foreground shrink-0" />
                ) : (
                  <ChevronRight className="w-5 h-5 text-muted-foreground shrink-0" />
                )}
              </div>
              {opCelenganOpen ? (
                <p className="text-xs text-muted-foreground w-full leading-relaxed">
                  Alokasi tiap pos terhitung otomatis dari hari penjualan aktif (
                  {operationalDaysWithSales} hari, zona WIB). Top-up tambahan tersedia secara
                  opsional dan tidak mengubah pos lain. Pos terpisah per cabang agar pembayaran
                  sewa/listrik tidak tercampur.
                </p>
              ) : (
                <p className="text-xs font-semibold text-foreground">
                  {computedOpPockets.length} pos biaya • Total saldo{" "}
                  <span className="font-mono tabular-nums">{formatRupiah(totalOpSavings)}</span>
                </p>
              )}
            </div>
          </button>
          {opCelenganOpen && (
            <motion.div
              className="flex flex-wrap items-center gap-2 w-full"
              layout="position"
              transition={{ duration: 0.2, ease: "easeOut" }}
            >
              <Button
                size="sm"
                variant="secondary"
                className="rounded-xl font-bold text-xs gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground whitespace-nowrap shrink-0"
                onClick={() => setIsAddingOp(true)}
              >
                <Plus className="size-3.5 shrink-0" />
                Tambah Pos Operasional Baru
              </Button>
              <Badge
                variant="outline"
                className="text-xs font-bold font-mono whitespace-nowrap shrink-0"
              >
                Total Saldo: {formatRupiah(totalOpSavings)}
              </Badge>
            </motion.div>
          )}
        </div>

        {opCelenganOpen && isAddingOp && (
          <div className="rounded-2xl border border-border/60 bg-muted/40 p-4 space-y-3">
            <h4 className="font-bold text-xs text-foreground">
              Buat Pos Celengan Operasional Baru (Per Cabang)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  Cabang / Outlet *
                </label>
                <select
                  aria-label="Pilih Cabang Pos Biaya Operasional"
                  value={newOpOutletId}
                  onChange={(e) => setNewOpOutletId(e.target.value)}
                  className="h-9 w-full rounded-xl border border-input bg-card px-3 text-xs font-bold text-foreground"
                >
                  {outletsList.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  Nama Pos Pengeluaran *
                </label>
                <Input
                  value={newOpName}
                  onChange={(e) => setNewOpName(e.target.value)}
                  placeholder="Misal: Sewa Booth Mall / WiFi Cabang"
                  className="rounded-xl text-xs h-9 bg-card"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  Kategori
                </label>
                <select
                  value={newOpCategory}
                  onChange={(e) => setNewOpCategory(e.target.value as any)}
                  className="h-9 w-full rounded-xl border border-input bg-card px-3 text-xs font-bold"
                >
                  <option value="kios">Sewa Tempat / Kios</option>
                  <option value="listrik">Listrik &amp; Air</option>
                  <option value="parkir">Parkiran &amp; Kebersihan</option>
                  <option value="operasional_lain">Lain-lain</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  Target Bulanan (Rp)
                </label>
                <Input
                  type="number"
                  value={newOpMonthly}
                  onChange={(e) => {
                    const m = Number(e.target.value) || 0;
                    setNewOpMonthly(m);
                    setNewOpDaily(Math.round(m / 30));
                  }}
                  className="rounded-xl text-xs h-9 bg-card font-mono"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  Alokasi per Hari (Rp)
                </label>
                <Input
                  type="number"
                  value={newOpDaily}
                  onChange={(e) => setNewOpDaily(Number(e.target.value))}
                  className="rounded-xl text-xs h-9 bg-card font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                className="rounded-xl text-xs"
                onClick={() => setIsAddingOp(false)}
              >
                Batal
              </Button>
              <Button
                size="sm"
                className="rounded-xl text-xs font-bold shadow-brand"
                onClick={handleAddOpPocket}
              >
                Simpan Pos
              </Button>
            </div>
          </div>
        )}

        {/* Daftar Celengan Operasional */}
        {opCelenganOpen && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {computedOpPockets.map((op) => (
            <div
              key={`${op.outlet_id || "hq"}-${op.id}`}
              className="rounded-2xl border border-border bg-card/60 hover:bg-card/90 transition-all p-4.5 flex flex-col justify-between shadow-xs overflow-hidden min-w-0"
            >
              <div className="min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className="font-black text-sm text-foreground truncate">{op.name}</h3>
                      <Badge variant="secondary" className="text-xs font-semibold shrink-0">
                        {op.outlet_name ||
                          outletsList.find((o) => o.id === op.outlet_id)?.name ||
                          "Cabang"}
                      </Badge>
                    </div>
                    <span className="text-xs font-bold text-muted-foreground block">
                      Target: {formatRupiah(op.daily_allocation)} / hari
                    </span>
                    <span className="text-[11px] text-muted-foreground block">
                      Alokasi otomatis setiap ada penjualan; top-up tambahan opsional.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteOpPocket(op)}
                    className="text-muted-foreground hover:text-destructive p-1 rounded-md"
                    title="Hapus pos biaya ini"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>

                <div className="mt-4 rounded-xl bg-muted/40 border border-border/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-muted-foreground block">
                      Saldo Celengan Terkumpul:
                    </span>
                    {op.target_monthly && op.accumulated_balance >= op.target_monthly && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-muted border border-border px-2.5 py-0.5 text-xs font-bold text-foreground/80">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                        Siap Bayar Sewa/Tagihan
                      </span>
                    )}
                  </div>
                  <p className="text-xl font-black font-mono text-foreground mt-1">
                    {formatRupiah(op.accumulated_balance)}
                  </p>

                  {/* Target and Progress Bar */}
                  {op.target_monthly && (
                    <div className="mt-2 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground font-semibold">
                        <span className="shrink-0">
                          Target: {formatRupiah(op.target_monthly)}/bln
                        </span>
                        <span className="tabular-nums text-right">
                          {Math.min(
                            op.effective_days,
                            Math.floor(op.accumulated_balance / Math.max(1, op.daily_allocation)),
                          )}{" "}
                          Hari (
                          {Math.min(
                            100,
                            Math.round((op.accumulated_balance / op.target_monthly) * 100),
                          )}
                          %)
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                        <div
                          className="h-full bg-primary rounded-full transition-all"
                          style={{
                            width: `${Math.min(100, (op.accumulated_balance / op.target_monthly) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                    <span className="text-xs text-muted-foreground">
                      Dibayar: <strong>{formatRupiah(op.total_paid || 0)}</strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-2 border-t border-border flex flex-wrap items-center gap-2 justify-between">
                <span className="text-xs text-muted-foreground shrink-0">
                  Terakhir: {op.last_paid_date || "Belum ada pembayaran"}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-xl font-bold text-xs gap-1 shrink-0"
                    onClick={() => {
                      setOpTopUpModal(op as OperationalExpensePocket);
                      setOpTopUpAmount(Number(op.daily_allocation) || 10000);
                    }}
                  >
                    <Plus className="size-3.5" />
                    Top-up Tambahan
                  </Button>
                  <Button
                    size="sm"
                    className="rounded-xl font-bold text-xs gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground shrink-0"
                    disabled={op.accumulated_balance <= 0}
                    onClick={() => {
                      setPayOpModal(op as OperationalExpensePocket);
                      setPayOpAmount(Math.round(op.accumulated_balance || 0));
                    }}
                  >
                    <DollarSign className="size-3.5" />
                    Catat Bayar
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
        )}
      </div>

      {/* 5. Section 3: Celengan Gaji & Tunjangan Tim Cabang (Sinkron HR & Absensi) */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-6 space-y-4 overflow-hidden min-w-0">
        <div className="flex flex-col gap-3 border-b border-border/60 pb-3">
          <button
            type="button"
            onClick={() => setSalaryCelenganOpen((v) => !v)}
            className="w-full text-left rounded-xl -m-1 p-1 hover:bg-muted/40 transition-colors"
            aria-expanded={salaryCelenganOpen}
          >
            <div className="w-full min-w-0 space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground/70 shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <h2 className="text-base font-black text-foreground leading-snug flex-1">
                  Celengan Gaji &amp; Tunjangan Tim Cabang
                </h2>
                {salaryCelenganOpen ? (
                  <ChevronDown className="w-5 h-5 text-muted-foreground shrink-0" />
                ) : (
                  <ChevronRight className="w-5 h-5 text-muted-foreground shrink-0" />
                )}
              </div>
              {salaryCelenganOpen ? (
                <p className="text-xs text-muted-foreground w-full leading-relaxed max-w-3xl">
                  Dicadangkan otomatis per hari operasional aktif ({operationalDaysWithSales} hari)
                  berdasarkan data profil gaji &amp; tunjangan karyawan cabang.
                </p>
              ) : (
                <p className="text-xs font-semibold text-foreground">
                  {branchStaffProfiles.length} staf •{" "}
                  {formatRupiah(dailyStaffSalaryTotal)}/hari • Saldo{" "}
                  <span className="font-mono tabular-nums">{formatRupiah(totalSalarySavings)}</span>
                </p>
              )}
            </div>
          </button>
          {salaryCelenganOpen && (
            <div className="flex flex-wrap items-center gap-2 w-full">
              <Button
                size="sm"
                className="rounded-xl font-bold text-xs gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground whitespace-nowrap shrink-0"
                disabled={totalSalarySavings <= 0}
                onClick={() => {
                  setPaySalaryAmount(totalSalarySavings);
                  setPaySalaryModal(true);
                }}
              >
                <Banknote className="size-3.5" />
                Cairkan Gaji &amp; Tunjangan Tim
              </Button>
              <Badge
                variant="secondary"
                className="rounded-full text-xs font-bold font-mono whitespace-nowrap shrink-0"
              >
                {branchStaffProfiles.length} Staf Aktif • {formatRupiah(dailyStaffSalaryTotal)}/hari
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full text-xs font-bold font-mono whitespace-nowrap shrink-0"
              >
                Saldo Cadangan: {formatRupiah(totalSalarySavings)}
              </Badge>
            </div>
          )}
        </div>

        {salaryCelenganOpen && (branchStaffProfiles.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            Belum ada data staf/karyawan yang ditugaskan di cabang ini pada modul Karyawan &amp; HR.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {branchStaffProfiles.map((staff) => {
              const baseDaily = Math.round((staff.base_salary || 2000000) / 30);
              const allowDaily = staff.daily_allowance || 25000;
              const totalDaily = baseDaily + allowDaily;
              const accumulated = totalDaily * operationalDaysWithSales;

              return (
                <div
                  key={staff.id}
                  className="rounded-2xl border border-border/60 bg-muted/30 p-4 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-foreground">{staff.full_name}</span>
                      <Badge variant="secondary" className="text-xs font-semibold">
                        {staff.role === "manager" ? "Manager" : "Kru / Kasir"}
                      </Badge>
                    </div>
                    <span className="text-xs text-muted-foreground block mt-0.5">
                      {staff.job_title || "Staf Outlet"} • {staff.outlet_name || "Cabang"}
                    </span>

                    <div className="mt-3 space-y-1 text-xs bg-card p-2.5 rounded-xl border border-border/60">
                      <div className="flex justify-between text-muted-foreground">
                        <span>Gaji Pokok:</span>
                        <span className="font-mono font-bold text-foreground">
                          {formatRupiah(staff.base_salary || 2000000)} / bln
                        </span>
                      </div>
                      <div className="flex justify-between text-muted-foreground">
                        <span>Alokasi Harian (GP/30):</span>
                        <span className="font-mono text-foreground">{formatRupiah(baseDaily)}</span>
                      </div>
                      <div className="flex justify-between text-muted-foreground">
                        <span>Tunjangan Harian:</span>
                        <span className="font-mono text-foreground">
                          {formatRupiah(allowDaily)}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-border/50 pt-1 font-bold text-foreground">
                        <span>Total Cadangan / Hari:</span>
                        <span className="font-mono">{formatRupiah(totalDaily)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-border/60 flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">
                      Akumulasi ({operationalDaysWithSales} hari):
                    </span>
                    <span className="font-mono font-black text-foreground">
                      {formatRupiah(accumulated)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ))}

        {/* Ringkasan Gaji Cabang */}
        <div className="rounded-2xl bg-muted/40 p-3.5 border border-border/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
          <div>
            <span className="font-bold text-foreground">
              Total Alokasi Gaji Tim Cabang: {formatRupiah(dailyStaffSalaryTotal)} / hari
            </span>
            <p className="text-xs text-muted-foreground">
              Total dicadangkan: {formatRupiah(dailyStaffSalaryTotal * operationalDaysWithSales)} •
              Telah dicairkan: {formatRupiah(currentSalaryPaid)}
            </p>
          </div>
          <div className="font-mono font-black text-sm text-foreground">
            Sisa Belum Dicairkan: {formatRupiah(totalSalarySavings)}
          </div>
        </div>
      </div>

      {/* 6. Section 4: Kas Keluar Laci Kasir Cabang (Pengeluaran Langsung di Outlet) */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-6 space-y-4 overflow-hidden min-w-0">
        <div className="flex flex-col gap-3 border-b border-border/60 pb-3">
          <div className="w-full min-w-0 space-y-1.5">
            <div className="flex items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground/70 shrink-0">
                <ArrowDownLeft className="w-4 h-4" />
              </div>
              <h2 className="text-base font-black text-foreground leading-snug">
                Kas Keluar Laci Kasir Cabang
              </h2>
            </div>
            <p className="text-xs text-muted-foreground w-full leading-relaxed max-w-3xl">
              Tercatat langsung oleh kasir dari laci kasir POS saat shift berjalan (petty cash, beli
              es batu, gas darurat, iuran, dll).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full">
            <Badge
              variant="outline"
              className="text-xs font-bold font-mono whitespace-nowrap shrink-0"
            >
              Total Kas Keluar: {formatRupiah(totalCashOut)}
            </Badge>
          </div>
        </div>

        {outletCashOutMovements.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            Belum ada pengeluaran kas kecil / kas keluar laci kasir yang dicatat pada cabang ini.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 font-bold text-muted-foreground border-b border-border">
                <tr>
                  <th className="px-4 py-3">Waktu Transaksi</th>
                  <th className="px-4 py-3">Shift / Kasir</th>
                  <th className="px-4 py-3">Keperluan / Keterangan</th>
                  <th className="px-4 py-3">Cabang Outlet</th>
                  <th className="px-4 py-3 font-mono text-right">Nominal Keluar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {outletCashOutMovements.slice(0, 15).map((cm) => (
                  <tr key={cm.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                      {new Date(cm.timestamp).toLocaleString("id-ID", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-4 py-3 font-semibold text-foreground">
                      {cm.shiftId ? `Shift #${cm.shiftId.slice(-6)}` : "Kasir POS"}
                    </td>
                    <td className="px-4 py-3 text-foreground font-medium">
                      {cm.notes || "Pengeluaran Operasional Kasir"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {cm.outlet_name ||
                        outletsList.find((o) => o.id === cm.outlet_id)?.name ||
                        "Cabang Kasir"}
                    </td>
                    <td className="px-4 py-3 font-mono font-black text-rose-600 dark:text-rose-400 text-right whitespace-nowrap">
                      - {formatRupiah(cm.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 7. Riwayat Belanja & Pembayaran Celengan */}
      <div className="rounded-[2rem] border border-border bg-card p-6 shadow-soft space-y-4 overflow-hidden min-w-0">
        <div className="flex flex-col gap-3 border-b border-border pb-3">
          <div className="flex items-center gap-2 w-full min-w-0">
            <History className="size-4 text-primary shrink-0" />
            <h2 className="text-base font-black text-foreground leading-snug">
              Riwayat Transaksi Belanja &amp; Pengeluaran Celengan
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full">
            <Badge variant="outline" className="text-xs font-bold whitespace-nowrap shrink-0">
              {history.length} Catatan Transaksi
            </Badge>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            Belum ada transaksi belanja bahan baku atau pembayaran operasional dari celengan.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 font-bold text-muted-foreground border-b border-border">
                <tr>
                  <th className="px-4 py-3">Waktu</th>
                  <th className="px-4 py-3">Tipe Celengan</th>
                  <th className="px-4 py-3">Rincian Transaksi</th>
                  <th className="px-4 py-3">Cabang Outlet</th>
                  <th className="px-4 py-3 font-mono text-right">Nominal Dipotong</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {history.slice(0, 15).map((item) => (
                  <tr key={item.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 text-muted-foreground">
                      {new Date(item.timestamp).toLocaleString("id-ID")}
                    </td>
                    <td className="px-4 py-3">
                      {item.type === "belanja_po" ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 font-semibold uppercase text-xs text-primary border border-primary/40 whitespace-nowrap">
                          <ReceiptText className="size-3" /> Potong PO
                        </span>
                      ) : item.type === "belanja_bahan" ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-semibold uppercase text-xs text-foreground/80 border border-border/60 whitespace-nowrap">
                          <Boxes className="size-3" /> Belanja Bahan
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-semibold uppercase text-xs text-foreground/80 border border-border/60 whitespace-nowrap">
                          <Zap className="size-3" /> Operasional
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-bold text-foreground block">{item.title}</span>
                      {item.po_number && (
                        <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-primary">
                          <ReceiptText className="size-3" />
                          Referensi {item.po_number}
                        </span>
                      )}
                      {item.note && (
                        <span className="text-xs text-muted-foreground">{item.note}</span>
                      )}
                      {Boolean(item.cash_shortfall && item.cash_shortfall > 0) && (
                        <span className="mt-0.5 block text-[11px] font-semibold text-destructive">
                          Selisih ditutup dari kas/modal: {formatRupiah(item.cash_shortfall || 0)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-semibold text-muted-foreground">
                      {item.outlet_name}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-right text-foreground">
                      -{formatRupiah(item.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL 1: Tambah Bahan Baku Baru */}
      {isAddingItemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
                <PackagePlus className="size-5" />
              </div>
              <div>
                <h3 className="font-black text-base">Tambah Bahan Baku &amp; Setting Kemasan</h3>
                <p className="text-xs text-muted-foreground">
                  Otomatis tersimpan ke Inventory Management HQ dan Resep Menu BOM
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateNewItem} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-foreground block mb-1">
                  Nama Bahan Baku *
                </label>
                <Input
                  required
                  placeholder="Misal: Kulit Tortilla, Daging Sapi, Mayo, Makaroni"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  className="rounded-xl text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-foreground block mb-1">Kategori</label>
                  <Input
                    placeholder="Bahan Baku Kebab"
                    value={newItemCategory}
                    onChange={(e) => setNewItemCategory(e.target.value)}
                    className="rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-foreground block mb-1">
                    Satuan Pemakaian *
                  </label>
                  <select
                    value={newItemUnit}
                    onChange={(e) => setNewItemUnit(e.target.value)}
                    className="h-10 w-full rounded-xl border border-input bg-card px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="pcs">pcs (Lembar / Biji)</option>
                    <option value="gram">gram (gr)</option>
                    <option value="kg">kg (Kilogram)</option>
                    <option value="ml">ml (Mililiter)</option>
                    <option value="liter">liter</option>
                    <option value="pack">pack</option>
                    <option value="pouch">pouch</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-foreground block mb-1">
                    Stok Awal Saat Ini
                  </label>
                  <Input
                    type="number"
                    value={newItemInitialStock}
                    onChange={(e) => setNewItemInitialStock(Number(e.target.value))}
                    className="rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-foreground block mb-1">
                    Isi per 1 Kemasan Pak *
                  </label>
                  <Input
                    type="number"
                    value={newItemPackSize}
                    onChange={(e) => setNewItemPackSize(Number(e.target.value))}
                    className="rounded-xl text-xs font-mono"
                    placeholder="cth: 20 pcs atau 2000 gram"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-foreground block mb-1">
                    Harga 1 Pak Beli (Rp) *
                  </label>
                  <Input
                    type="number"
                    value={newItemPackPrice}
                    onChange={(e) => setNewItemPackPrice(Number(e.target.value))}
                    className="rounded-xl text-xs font-mono font-bold"
                    placeholder="cth: 20000"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
                <span className="font-semibold block text-foreground">
                  Kalkulasi Modal Otomatis:
                </span>
                <p>
                  1 {newItemUnit} ={" "}
                  <strong>
                    {formatRupiah(
                      newItemPackPrice > 0 && newItemPackSize > 0
                        ? Math.round(newItemPackPrice / newItemPackSize)
                        : 0,
                    )}
                  </strong>{" "}
                  disisihkan ke celengan setiap kali porsi terjual.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="rounded-xl text-xs"
                  onClick={() => setIsAddingItemModal(false)}
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  disabled={savingNewItem}
                  className="rounded-xl font-bold shadow-brand text-xs"
                >
                  {savingNewItem ? "Menyimpan..." : "Simpan ke Inventory & Celengan"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Atur Ukuran Pak & Harga Beli */}
      {editingPackItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                <Settings className="size-5" />
              </div>
              <div>
                <h3 className="font-black text-base">Atur Kemasan Beli Bahan Baku</h3>
                <p className="text-xs text-muted-foreground">{editingPackItem.name}</p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-foreground block mb-1">
                  Isi per 1 Kemasan Pak ({editingPackItem.unit}):
                </label>
                <Input
                  type="number"
                  value={editPackSize}
                  onChange={(e) => setEditPackSize(Number(e.target.value))}
                  className="rounded-xl font-mono text-sm"
                  placeholder="Misal: 20 pcs atau 2000 gram"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-foreground block mb-1">
                  Harga Beli per 1 Kemasan Pak (Rp):
                </label>
                <Input
                  type="number"
                  value={editPackPrice}
                  onChange={(e) => setEditPackPrice(Number(e.target.value))}
                  className="rounded-xl font-mono text-sm font-bold"
                  placeholder="Misal: Rp 20.000 atau Rp 100.000"
                />
              </div>

              <div className="rounded-xl bg-muted/40 border border-border/60 p-3 text-xs text-muted-foreground">
                Nilai sisihan per 1 {editingPackItem.unit}:{" "}
                <strong>
                  {formatRupiah(
                    editPackPrice > 0 && editPackSize > 0
                      ? Math.round(editPackPrice / editPackSize)
                      : 0,
                  )}
                </strong>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                className="rounded-xl text-xs"
                onClick={() => setEditingPackItem(null)}
              >
                Batal
              </Button>
              <Button
                className="rounded-xl font-bold text-xs bg-primary hover:bg-primary/90 text-primary-foreground"
                onClick={handleSavePackConfig}
              >
                Simpan Pengaturan
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Belanja / Potong Saldo Bahan Baku */}
      {spendingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                <ShoppingCart className="size-5" />
              </div>
              <div>
                <h3 className="font-black text-base">Belanja Bahan Baku (Restock)</h3>
                <p className="text-xs text-muted-foreground">{spendingItem.item.name}</p>
              </div>
            </div>

            <div className="rounded-2xl bg-muted/40 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Saldo Celengan Terkumpul:</span>
                <span className="font-mono font-bold text-foreground tabular-nums">
                  {formatRupiah(spendingItem.accumulated_balance)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Harga 1 Kemasan Pak:</span>
                <span className="font-mono font-bold text-foreground">
                  {formatRupiah(spendingItem.pack_price)} ({spendingItem.pack_size}{" "}
                  {spendingItem.item.unit})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Stok Inventory Saat Ini:</span>
                <span className="font-mono font-bold text-foreground">
                  {spendingItem.item.stock} {spendingItem.item.unit}
                </span>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Jumlah Pak yang Dibelanjakan:
              </label>
              <Input
                type="number"
                min={1}
                max={Math.max(1, spendingItem.canBuyPacks)}
                value={spendPacks}
                onChange={(e) => setSpendPacks(Number(e.target.value))}
                className="rounded-xl font-mono text-base font-bold"
              />
              <span className="text-xs text-muted-foreground mt-1 block">
                Otomatis menambah{" "}
                <strong>
                  +{spendPacks * spendingItem.pack_size} {spendingItem.item.unit}
                </strong>{" "}
                ke Inventory Management.
              </span>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Catatan Pembelian (Opsional):
              </label>
              <Input
                value={spendNote}
                onChange={(e) => setSpendNote(e.target.value)}
                placeholder="Misal: Beli di Agen Pasar Jumat"
                className="rounded-xl text-xs"
              />
            </div>

            <div className="rounded-xl bg-destructive/10 border border-destructive/20 p-3 flex justify-between items-center text-xs">
              <span className="font-bold text-destructive">Total Potong Saldo:</span>
              <span className="font-mono font-black text-destructive text-sm">
                {formatRupiah(spendingItem.pack_price * spendPacks)}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                className="rounded-xl text-xs"
                onClick={() => setSpendingItem(null)}
              >
                Batal
              </Button>
              <Button
                disabled={spendingLoading}
                className="rounded-xl font-bold bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
                onClick={handleExecuteSpend}
              >
                {spendingLoading ? "Memproses..." : "Konfirmasi Potong Saldo & Tambah Stok"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: Bayar Operasional */}
      {payOpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                <DollarSign className="size-5" />
              </div>
              <div>
                <h3 className="font-black text-base">Pembayaran Biaya Operasional</h3>
                <p className="text-xs text-muted-foreground">
                  {payOpModal.name} · {payOpModal.outlet_name || "Cabang"}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-muted/40 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Saldo Celengan Terkumpul:</span>
                <span className="font-mono font-bold text-foreground tabular-nums">
                  {formatRupiah(payOpAvailableBalance)}
                </span>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Nominal yang Dibayarkan (Rp):
              </label>
              <Input
                type="number"
                value={payOpAmount}
                min={1}
                max={payOpAvailableBalance}
                onChange={(e) => setPayOpAmount(Number(e.target.value))}
                className="rounded-xl font-mono text-base font-bold"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Keterangan / Nomor Bukti Bayar:
              </label>
              <Input
                value={payOpNote}
                onChange={(e) => setPayOpNote(e.target.value)}
                placeholder="Misal: Tagihan Listrik PLN Bulan Ini"
                className="rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                className="rounded-xl text-xs"
                disabled={payOpLoading}
                onClick={() => setPayOpModal(null)}
              >
                Batal
              </Button>
              <Button
                className="rounded-xl font-bold bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
                disabled={payOpLoading || payOpAmount <= 0 || payOpAmount > payOpAvailableBalance}
                onClick={handleExecutePayOp}
              >
                {payOpLoading ? "Menyimpan..." : "Konfirmasi & Catat Bayar"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4b: Top-up Khusus Pos Operasional */}
      {opTopUpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                <Plus className="size-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-black text-base">Top-up Tambahan Pos Operasional</h3>
                <p className="text-xs text-muted-foreground truncate">{opTopUpModal.name}</p>
              </div>
            </div>

            <div className="rounded-2xl bg-muted/40 p-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Saldo pos ini saja:</span>
                <span className="font-mono font-bold text-foreground tabular-nums">
                  {formatRupiah(opTopUpModal.accumulated_balance)}
                </span>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Nominal tambahan (Rp):
              </label>
              <Input
                type="number"
                min={1}
                value={opTopUpAmount}
                onChange={(e) => setOpTopUpAmount(Number(e.target.value))}
                className="rounded-xl font-mono text-base font-bold"
              />
            </div>

            <p className="text-[11px] text-muted-foreground">
              Hanya mengubah saldo pos <strong>{opTopUpModal.name}</strong> (cabang &amp; id pos
              yang sama). Pos lain tidak terpengaruh.
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                className="rounded-xl text-xs"
                onClick={() => {
                  setOpTopUpModal(null);
                  setOpTopUpAmount(0);
                }}
              >
                Batal
              </Button>
              <Button
                disabled={opTopUpLoading}
                className="rounded-xl font-bold bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
                onClick={handleExecuteOpTopUp}
              >
                {opTopUpLoading ? "Memproses..." : "Konfirmasi Top-up Tambahan"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Pencairan Gaji & Tunjangan Tim Cabang */}
      {paySalaryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-xl bg-muted text-foreground/70 flex items-center justify-center">
                <Banknote className="size-5" />
              </div>
              <div>
                <h3 className="font-black text-base">Pencairan Gaji &amp; Tunjangan Tim</h3>
                <p className="text-xs text-muted-foreground">
                  {outletsList.find((o) => o.id === selectedOutletId)?.name || "Semua Cabang (HQ)"}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-muted/40 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Saldo Celengan Gaji Siap Cair:</span>
                <span className="font-mono font-bold text-foreground tabular-nums">
                  {formatRupiah(totalSalarySavings)}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground text-[11px]">
                <span>Total Staf di Cabang Ini:</span>
                <span className="font-bold text-foreground">
                  {branchStaffProfiles.length} Karyawan
                </span>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Nominal yang Dicairkan (Rp):
              </label>
              <Input
                type="number"
                value={paySalaryAmount}
                onChange={(e) => setPaySalaryAmount(Number(e.target.value))}
                className="rounded-xl font-mono text-base font-bold"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Keterangan / Catatan Payroll:
              </label>
              <Input
                value={paySalaryNote}
                onChange={(e) => setPaySalaryNote(e.target.value)}
                placeholder="Misal: Pembayaran Gaji & Tunjangan Periode Minggu Ini"
                className="rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                className="rounded-xl text-xs"
                onClick={() => setPaySalaryModal(false)}
              >
                Batal
              </Button>
              <Button
                disabled={payingSalaryLoading}
                className="rounded-xl font-bold bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
                onClick={handleDisburseSalary}
              >
                {payingSalaryLoading ? "Memproses..." : "Konfirmasi Pencairan Gaji Tim"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: Tambah / Suntik Saldo Bahan Baku (Top-Up Modal) */}
      {topUpModalOpen && topUpItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
                <Plus className="size-5" />
              </div>
              <div>
                <h3 className="font-black text-base">Suntik / Tambah Saldo Bahan Baku</h3>
                <p className="text-xs text-muted-foreground">{topUpItem.item.name}</p>
              </div>
            </div>

            <div className="rounded-2xl bg-muted/40 p-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Saldo Saat Ini:</span>
                <span className="font-mono font-bold">
                  {formatRupiah(topUpItem.accumulated_balance)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Harga 1 Pack ({topUpItem.item.unit}):</span>
                <span className="font-mono font-bold text-foreground tabular-nums">
                  {formatRupiah(topUpItem.pack_price)}
                </span>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">Sumber Dana:</label>
              <select
                value={topUpSource}
                onChange={(e) => setTopUpSource(e.target.value as any)}
                className="w-full rounded-xl border border-input bg-background p-2.5 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="owner_capital">
                  Uang Pribadi / Suntikan Modal Owner (Injeksi Baru)
                </option>
                <option value="branch_profit">
                  Ambil dari Kantong Profit Owner Cabang Ini (Tersedia:{" "}
                  {formatRupiah(labaBersihMurni)})
                </option>
                <option value="owner_profit">
                  Ambil dari Saldo Profit Pemilik (Tersedia: {formatRupiah(labaBersihMurni)})
                </option>
                <option value="emergency_fund">
                  Ambil dari Dana Darurat Cabang Ini (Tersedia: {formatRupiah(totalOpSavings)})
                </option>
              </select>
              {(topUpSource === "branch_profit" || topUpSource === "owner_profit") && (
                <p className="text-xs text-muted-foreground mt-1">
                  Pengalihan internal: Saldo Profit Owner akan otomatis berkurang{" "}
                  {formatRupiah(topUpAmount)}.
                </p>
              )}
              {topUpSource === "emergency_fund" && (
                <p className="text-xs text-muted-foreground mt-1">
                  Pengalihan internal: Saldo Celengan Operasional akan otomatis berkurang{" "}
                  {formatRupiah(topUpAmount)}.
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Nominal Suntikan Saldo (Rp):
              </label>
              <Input
                type="number"
                min="1000"
                step="10000"
                value={topUpAmount}
                onChange={(e) => setTopUpAmount(Number(e.target.value))}
                className="rounded-xl font-mono text-base font-bold"
              />
              <div className="flex gap-1.5 mt-1.5">
                {[50000, 100000, 200000, 500000].map((v) => (
                  <Button
                    key={v}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 text-xs rounded-lg px-2 font-mono"
                    onClick={() => setTopUpAmount(v)}
                  >
                    +{formatRupiah(v)}
                  </Button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground block mb-1">
                Catatan / Keterangan (Opsional):
              </label>
              <Input
                value={topUpNote}
                onChange={(e) => setTopUpNote(e.target.value)}
                placeholder="Misal: Tambahan modal restock awal bulan"
                className="rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                className="rounded-xl text-xs"
                onClick={() => {
                  setTopUpModalOpen(false);
                  setTopUpItem(null);
                }}
              >
                Batal
              </Button>
              <Button
                disabled={topUpLoading || topUpAmount <= 0}
                className="rounded-xl font-bold shadow-brand bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
                onClick={handleExecuteTopUp}
              >
                {topUpLoading ? "Memproses..." : "Konfirmasi Suntik Saldo"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 7: Atur Rasio Alokasi Operasional vs Owner per Cabang */}
      {isRatioModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-border bg-white dark:bg-slate-900 opacity-100 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-2xl bg-muted text-foreground/75 flex items-center justify-center">
                <Settings className="size-5" />
              </div>
              <div>
                <h3 className="font-black text-base text-foreground">
                  Atur Rasio Alokasi Laba Kotor Cabang
                </h3>
                <p className="text-xs text-muted-foreground">
                  Sesuaikan porsi maksimal Celengan Operasional vs Laba Bersih Owner per cabang.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-foreground block mb-1">
                  Cabang / Outlet *
                </label>
                <select
                  aria-label="Pilih Cabang untuk Rasio Alokasi"
                  value={ratioModalOutletId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setRatioModalOutletId(nextId);
                    setEditOpRatioPct(getOutletOpRatioPct(nextId));
                  }}
                  className="w-full rounded-xl border border-input bg-card p-2.5 text-xs font-bold text-foreground"
                >
                  {outletsList.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-foreground block mb-1">
                  Rasio Celengan Operasional (% dari Laba Kotor):
                </label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={editOpRatioPct}
                  onChange={(e) => {
                    const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                    setEditOpRatioPct(val);
                  }}
                  className="rounded-xl font-mono text-base font-bold"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {[20, 30, 40, 45, 50].map((pct) => (
                    <Button
                      key={pct}
                      type="button"
                      size="sm"
                      variant={editOpRatioPct === pct ? "default" : "outline"}
                      className="h-7 text-xs rounded-lg px-2.5 font-mono"
                      onClick={() => setEditOpRatioPct(pct)}
                    >
                      {pct}% / {100 - pct}%
                    </Button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl bg-muted/40 border border-border/60 p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Batas Maksimal Celengan Operasional:
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {Math.min(100, Math.max(0, Math.round(editOpRatioPct)))}% Laba Kotor
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Porsi Laba Bersih Murni Owner:</span>
                  <span className="font-mono font-bold text-foreground">
                    {Math.max(0, 100 - Math.min(100, Math.max(0, Math.round(editOpRatioPct))))}%
                    Laba Kotor
                  </span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                className="rounded-xl text-xs"
                onClick={() => setIsRatioModalOpen(false)}
              >
                Batal
              </Button>
              <Button
                disabled={savingRatio}
                className="rounded-xl font-bold shadow-brand bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
                onClick={handleSaveAllocationRatio}
              >
                {savingRatio ? "Menyimpan..." : "Simpan Rasio Cabang"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
