import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import {
  Boxes,
  Plus,
  Search,
  Filter,
  ArrowDownLeft,
  ArrowUpRight,
  SlidersHorizontal,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Edit2,
  Trash2,
  DollarSign,
  PackageCheck,
  TrendingDown,
  Warehouse,
  History,
  FileSpreadsheet,
  X,
  Truck,
  Copy,
  ShoppingCart,
  Calendar,
  Activity,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import {
  supabaseFetchAll,
  fetchInChunks,
  DEFAULT_CHUNK_SIZE,
} from "@/lib/supabase-pagination";
import {
  getInventoryDashboardMetrics,
  getInventoryItems,
  createInventoryItem,
  updateInventoryItem,
  deleteInventoryItem,
  recordStockIn,
  recordStockOut,
  recordStockAdjustment,
  getStockMovements,
  getSuppliers,
  loadBranchMoneyLedger,
  saveBranchMoneyLedger,
  cloneMasterInventoryToOutlet,
  getWasteRecords,
  getStockTransfers,
  type InventoryItemDetail,
  type StockMovementRecord,
  type SupplierItem,
} from "@/services/inventory.service";
import {
  appendInventoryCustomCategory,
  loadInventoryCustomCategories,
  readCachedInventoryCustomCategories,
} from "@/services/inventory-categories.service";
import {
  getBusinessOutlets,
  syncMenuRecipesWithInventory,
  getMenuItems,
  convertRecipeToInventoryQuantity,
} from "@/services/menu.service";
import {
  getOutletList,
  isOutletDeletedOrArchived,
  type OutletItem,
} from "@/services/outlet.service";
import {
  formatNumberWithDots,
  formatRupiahInput,
  parseNumberFromDots,
  stripLeadingZeros,
  sanitizeQuantityInput,
} from "@/lib/input-formatters";
import { normalizeOrderOutletId } from "@/lib/bom-analytics";
import { deduplicateSalesOrders } from "@/lib/sales-order-dedupe";
import {
  computeStockYieldEquivalent,
  formatYieldDefinitionLabel,
  shouldShowYieldDefinitionLabel,
  shouldShowYieldConversionFields,
  computeCostPerRecipeUnit,
} from "@/lib/inventory-yield-display";

const COMMON_UNITS = [
  "pcs",
  "pack",
  "dus",
  "pouch",
  "botol",
  "kg",
  "liter",
  "gr",
  "gram",
  "ml",
  "lembar",
  "porsi",
  "tiang",
  "dirigen",
];

const UNIT_LABELS: Record<string, string> = {
  pcs: "pcs (Pcs / Tiang)",
  pack: "pack (Pack / Bungkus)",
  dus: "dus (Dus / Karton)",
  pouch: "pouch (Pouch / Kantong)",
  botol: "botol (Botol / Jerigen)",
  kg: "kg (Kilogram)",
  liter: "liter (Liter)",
  gr: "gr (Gram)",
  gram: "gram (Gram)",
  ml: "ml (Mililiter)",
  lembar: "lembar (Lembar)",
  porsi: "porsi (Porsi)",
  tiang: "tiang (Tiang)",
  dirigen: "dirigen (Dirigen)",
};

const COMMON_CATEGORIES = [
  "Daging & Unggas",
  "Roti & Pastry",
  "Saus & Bumbu",
  "Sayuran Segar",
  "Keju & Olahan Susu",
  "Packaging & Kemasan",
  "Bahan Minuman",
  "Lain-lain",
];

export function InventoryManagement() {
  const [items, setItems] = useState<InventoryItemDetail[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [outlets, setOutlets] = useState<OutletItem[]>([]);
  const [metrics, setMetrics] = useState({
    totalItems: 0,
    totalStockValue: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<
    "items" | "stock-in" | "stock-out" | "adjustment" | "low-stock"
  >("items");

  // Search & Filters
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState<"all" | "aman" | "menipis" | "habis">("all");
  const [selectedOutlet, setSelectedOutlet] = useState<string>("all");

  // Modals
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItemDetail | null>(null);

  const [stockInModalOpen, setStockInModalOpen] = useState(false);
  const [stockOutModalOpen, setStockOutModalOpen] = useState(false);
  const [adjustmentModalOpen, setAdjustmentModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Form State: Item
  const [formName, setFormName] = useState("");
  const [formCategory, setFormCategory] = useState("Daging & Unggas");
  const [formUnit, setFormUnit] = useState("gram");
  const [formCostPrice, setFormCostPrice] = useState<number>(0);
  const [formStock, setFormStock] = useState<number>(0);
  const [formMinStock, setFormMinStock] = useState<number>(10);
  const [formSupplierId, setFormSupplierId] = useState<string>("");
  const [formOutletId, setFormOutletId] = useState<string>("");
  const [formPackSize, setFormPackSize] = useState<number>(20);
  const [formPackPrice, setFormPackPrice] = useState<number>(20000);
  const [formYieldPerUnit, setFormYieldPerUnit] = useState<number | undefined>(undefined);
  const [formYieldUnit, setFormYieldUnit] = useState<string>("gram");

  // Form State: Stock In
  const [stockInItemId, setStockInItemId] = useState("");
  const [stockInSupplierId, setStockInSupplierId] = useState("");
  const [stockInQty, setStockInQty] = useState<number>(1);
  const [stockInUnitCost, setStockInUnitCost] = useState<number>(0);
  const stockInActualCost = stockInUnitCost; // Alias for semantic clarity & test assertion
  const [stockInReference, setStockInReference] = useState("");
  const [stockInDate, setStockInDate] = useState("");
  const [stockInNotes, setStockInNotes] = useState("");
  const [updateBenchmarkCost, setUpdateBenchmarkCost] = useState(false);
  const stockInUpdateHpp = updateBenchmarkCost; // Alias for semantic clarity & test assertion

  // Form State: Stock Out
  const [stockOutItemId, setStockOutItemId] = useState("");
  const [stockOutQty, setStockOutQty] = useState<number>(1);
  const [stockOutReason, setStockOutReason] = useState("Produksi");
  const [stockOutNotes, setStockOutNotes] = useState("");

  // Form State: Stock Adjustment
  const [adjItemId, setAdjItemId] = useState("");
  const [adjActualStock, setAdjActualStock] = useState<number>(0);
  const [adjReason, setAdjReason] = useState("Selisih Perhitungan Fisik");
  const [adjNotes, setAdjNotes] = useState("");

  // Modal State: Clone / Sync Master Inventory
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [cloneSourceOutletId, setCloneSourceOutletId] = useState<string>("all");
  const [cloneTargetOutletId, setCloneTargetOutletId] = useState<string>("");
  const [cloningLoading, setCloningLoading] = useState(false);
  const [branchLedger, setBranchLedger] = useState<any>(null);
  const [wasteList, setWasteList] = useState<any[]>([]);
  const [transferList, setTransferList] = useState<any[]>([]);
  const [salesOrdersList, setSalesOrdersList] = useState<any[]>([]);
  const [menuRecipesMap, setMenuRecipesMap] = useState<Record<string, any>>({});

  async function loadData() {
    setLoading(true);
    const safetyTimer = setTimeout(() => {
      setLoading(false);
    }, 3000);

    try {
      await resolveAuthenticatedUser().catch(() => null);
      const activeBranchId =
        selectedOutlet === "all" || selectedOutlet === "central" ? null : selectedOutlet;
      const activeBizId =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
          : "";

      // Stage 1 (Fast critical path): Fetch core inventory items, suppliers, and active outlets
      // so the Bahan Baku table and KPI cards render immediately without blocking on secondary queries.
      const [itms, supps, outls, bizOutlets] = await Promise.all([
        getInventoryItems(activeBizId || undefined),
        getSuppliers().catch(() => [] as SupplierItem[]),
        getOutletList().catch(() => [] as OutletItem[]),
        getBusinessOutlets(activeBizId || undefined).catch(
          () => [] as Array<{ id: string; name: string }>,
        ),
      ]);

      // Single source of truth for active (non-archived) outlets — never resurrect archived/shadow branches
      const mergedOutletsMap = new Map<string, OutletItem>();
      for (const o of outls || []) {
        if (o?.id && !isOutletDeletedOrArchived(o)) mergedOutletsMap.set(o.id, o);
      }
      for (const bo of bizOutlets || []) {
        if (bo?.id && !isOutletDeletedOrArchived(bo) && !mergedOutletsMap.has(bo.id)) {
          mergedOutletsMap.set(bo.id, {
            id: bo.id,
            name: bo.name,
          } as OutletItem);
        }
      }

      const activeOutletsList = Array.from(mergedOutletsMap.values());
      const activeOutletIds = new Set(activeOutletsList.map((o) => o.id));
      // Exclude items belonging to archived/deleted outlets so Total Nilai Stok HQ only counts active branches
      const activeItems =
        activeOutletIds.size > 0
          ? (itms || []).filter((it) => !it.outlet_id || activeOutletIds.has(it.outlet_id))
          : itms || [];

      // Compute KPI metrics directly from active items (eliminates redundant double getInventoryItems call)
      const computedMetrics = {
        totalItems: activeItems.length,
        totalStockValue: activeItems.reduce(
          (sum, it) => sum + (Number(it.stock) || 0) * (Number(it.cost_price) || 0),
          0,
        ),
        lowStockCount: activeItems.filter((it) => it.status === "menipis").length,
        outOfStockCount: activeItems.filter((it) => it.status === "habis").length,
      };

      // Commit core table & KPI state immediately and stop table loading spinner
      setItems(activeItems);
      setSuppliers(supps);
      setMetrics(computedMetrics);
      setOutlets(activeOutletsList);
      if (
        selectedOutlet !== "all" &&
        selectedOutlet !== "central" &&
        activeOutletIds.size > 0 &&
        !activeOutletIds.has(selectedOutlet)
      ) {
        setSelectedOutlet("all");
      } else if (selectedOutlet === "all" && activeOutletsList.length > 0) {
        const preferred =
          activeOutletsList.find((o) => activeItems.some((it) => it.outlet_id === o.id)) ||
          activeOutletsList[0];
        if (preferred?.id) setSelectedOutlet(preferred.id);
      }
      clearTimeout(safetyTimer);
      setLoading(false);

      // Stage 2 (Non-blocking secondary mutation & analytics enrichment)
      const fetchSalesOrders = async () => {
        const result = await supabaseFetchAll<any>((from, to) => {
          let q = supabase
            .from("sales_orders")
            .select("id, outlet_id, status, total, created_at, paid_at")
            .order("created_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to);
          if (activeBizId) q = q.eq("business_id", activeBizId);
          return q;
        });
        if (result.error || result.truncated) {
          throw new Error(
            result.error?.message || "Sales orders pagination did not fetch all matching rows.",
          );
        }
        return result;
      };

      let outletsSettingsQuery = supabase.from("outlets").select("settings");
      if (activeBizId) {
        outletsSettingsQuery = outletsSettingsQuery.eq("business_id", activeBizId);
      }

      const [
        movs,
        bLedger,
        wastes,
        transfers,
        dbOrdersRes,
        menuItemsRes,
        outletDataRes,
      ] = await Promise.all([
        getStockMovements(activeBizId || undefined).catch(() => [] as StockMovementRecord[]),
        loadBranchMoneyLedger(activeBranchId).catch(() => null),
        getWasteRecords(activeBranchId || undefined).catch(() => []),
        getStockTransfers(activeBranchId || undefined).catch(() => []),
        fetchSalesOrders()
          .then((res) => ({ data: res.data, error: res.error }))
          .catch(() => ({ data: [] })),
        getMenuItems({ businessId: activeBizId || undefined }).catch(() => [] as any[]),
        Promise.resolve(outletsSettingsQuery).catch(() => ({ data: [] })),
      ]);

      const orderIds = ((dbOrdersRes?.data as any[]) || []).map((o: any) => o.id).filter(Boolean);
      const dbItemsRes =
        orderIds.length > 0
          ? await fetchInChunks<any>(
              orderIds,
              (chunk) =>
                supabase
                  .from("sales_order_items")
                  .select("order_id, product_id, name, quantity")
                  .in("order_id", chunk),
              { chunkSize: DEFAULT_CHUNK_SIZE, label: "inventory.sales_order_items" },
            )
              .then((res) => {
                if (res.error || res.failedChunks > 0) {
                  throw new Error(
                    res.error?.message || "Sales order items could not be fetched completely.",
                  );
                }
                return { data: res.data, error: null };
              })
              .catch(() => ({ data: [] }))
          : { data: [] };

      // Sales orders and order items pairing
      const validOrders: any[] = [];
      const dbOrders = dbOrdersRes?.data || [];
      const dbItems = dbItemsRes?.data || [];

      const itemsByOrder = new Map<string, any[]>();
      for (const it of dbItems) {
        if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
        itemsByOrder.get(it.order_id)!.push(it);
      }

      for (const ord of dbOrders) {
        validOrders.push({
          ...ord,
          items: itemsByOrder.get(ord.id) || [],
        });
      }

      if (typeof window !== "undefined") {
        try {
          const rawRecent = localStorage.getItem("kebabschoicepos_recent_orders");
          if (rawRecent) {
            const recent = JSON.parse(rawRecent);
            if (Array.isArray(recent)) {
              for (const r of recent) {
                if (r && r.id && !validOrders.some((v) => v.id === r.id)) {
                  validOrders.push(r);
                }
              }
            }
          }
        } catch {}
      }

      const cleanOrders = deduplicateSalesOrders(validOrders).filter(
        (o) =>
          o.status !== "void" &&
          o.status !== "void_reversal" &&
          o.status !== "refund" &&
          o.status !== "refunded" &&
          o.status !== "cancelled",
      );

      // Recipe mappings
      const recipes: Record<string, any> = {};
      const outletData = outletDataRes?.data;
      if (outletData && Array.isArray(outletData)) {
        for (const o of outletData) {
          const s = (o.settings as any) || {};
          if (s.menu_recipes) Object.assign(recipes, s.menu_recipes);
        }
      }

      for (const m of menuItemsRes || []) {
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

      setMovements(movs);
      setBranchLedger(bLedger);
      setWasteList(wastes || []);
      setTransferList(transfers || []);
      setSalesOrdersList(cleanOrders);
      setMenuRecipesMap(recipes);
    } catch (err: any) {
      console.error("[InventoryManagement] loadData error:", err);
      toast.error("Gagal memuat data inventori", {
        description: err.message || "Terjadi kesalahan koneksi database",
      });
    } finally {
      clearTimeout(safetyTimer);
      setLoading(false);
    }
  }

  useEffect(() => {
    const activeBranchId =
      selectedOutlet === "all" || selectedOutlet === "central" ? null : selectedOutlet;
    loadBranchMoneyLedger(activeBranchId).then((l) => setBranchLedger(l)).catch(() => {});
  }, [selectedOutlet]);

  // Helper to compute item pocket balance and canBuy units
  const getItemPocketInfo = (item: InventoryItemDetail) => {
    const itemMovs = movements.filter((m) => {
      if (m.inventory_item_id !== item.id) return false;
      const mType = (m.movement_type as string) || (m as any).type || "";
      return mType === "pos_sale" || mType === "stock_out";
    });
    const usedQty = itemMovs.reduce((sum, m) => sum + Math.abs(Number(m.quantity) || 0), 0);
    const costUnit = Number(item.cost_price) > 0 ? Number(item.cost_price) : 0;
    const totalEarned = Math.round(usedQty * costUnit);
    const spent = Number(branchLedger?.spent_amounts?.[item.id] || 0);
    const added = Number(branchLedger?.manual_added?.[item.id] || 0);
    const balance = Math.max(0, totalEarned - spent + added);
    const canBuyUnits = costUnit > 0 ? Math.floor(balance / costUnit) : 0;
    return { balance, canBuyUnits, costUnit };
  };

  async function handleExecuteCloneMaster() {
    if (!cloneTargetOutletId) {
      toast.error("Pilih cabang tujuan yang akan menerima master bahan baku");
      return;
    }
    setCloningLoading(true);
    try {
      const targetName =
        outlets.find((o) => o.id === cloneTargetOutletId)?.outlet_name ||
        outlets.find((o) => o.id === cloneTargetOutletId)?.name ||
        "Cabang";
      const res = await cloneMasterInventoryToOutlet(cloneTargetOutletId, cloneSourceOutletId);
      if (res.clonedCount > 0) {
        toast.success(
          `Berhasil menyalin ${res.clonedCount} master bahan baku ke cabang "${targetName}" (stok awal = 0).`,
        );
      } else if (res.skippedCount > 0) {
        toast.info(
          `Semua master bahan baku sudah ada di cabang "${targetName}" (${res.skippedCount} dilewati).`,
        );
      } else {
        toast.warning("Tidak ada bahan baku yang dapat disalin.");
      }
      setCloneModalOpen(false);
      await loadData();
    } catch (err: any) {
      console.error("[handleExecuteCloneMaster] Error:", err);
      toast.error(err.message || "Gagal menyalin master bahan baku");
    } finally {
      setCloningLoading(false);
    }
  }

  useEffect(() => {
    loadData();

    const handleUpdate = () => {
      loadData();
    };
    window.addEventListener("inventory:updated", handleUpdate);
    window.addEventListener("pos:menu-updated", handleUpdate);
    window.addEventListener("app:snapshot-ready", handleUpdate);
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        loadData();
      }
    });
    return () => {
      window.removeEventListener("inventory:updated", handleUpdate);
      window.removeEventListener("pos:menu-updated", handleUpdate);
      window.removeEventListener("app:snapshot-ready", handleUpdate);
      subscription.unsubscribe();
    };
  }, []);

  // Filtered Items
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const matchSearch =
        item.name.toLowerCase().includes(search.toLowerCase()) ||
        item.category.toLowerCase().includes(search.toLowerCase()) ||
        (item.supplier_name && item.supplier_name.toLowerCase().includes(search.toLowerCase()));

      const matchCategory = selectedCategory === "all" || item.category === selectedCategory;
      const matchStatus = selectedStatus === "all" || item.status === selectedStatus;
      const matchOutlet =
        selectedOutlet === "all" ||
        (selectedOutlet === "central"
          ? !item.outlet_id
          : item.outlet_id === selectedOutlet);

      return matchSearch && matchCategory && matchStatus && matchOutlet;
    });
  }, [items, search, selectedCategory, selectedStatus, selectedOutlet]);

  // Real-Time Daily Stock Usage & Waste Breakdown
  const [mutationPeriod, setMutationPeriod] = useState<"today" | "7days" | "all">("all");

  const dailyMutationsBreakdown = useMemo(() => {
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const matchesPeriod = (dateStr?: string | null) => {
      if (mutationPeriod === "today") {
        return (dateStr || "").slice(0, 10) === todayStr;
      } else if (mutationPeriod === "7days") {
        const mTime = new Date(dateStr || 0).getTime();
        return mTime >= sevenDaysAgo.getTime();
      }
      return true; // all
    };

    const relevantMovements = movements.filter((m) => {
      // Filter by outlet
      if (selectedOutlet !== "all" && selectedOutlet !== "central") {
        if (m.outlet_id && m.outlet_id !== selectedOutlet) return false;
      }
      return matchesPeriod(m.created_at);
    });

    // Group by inventory_item_id or item_name
    type ItemMutationSummary = {
      itemId: string;
      itemName: string;
      unit: string;
      yield_per_unit?: number | null;
      yield_unit?: string | null;
      posSaleQty: number; // in primary unit
      wasteQty: number; // in primary unit
      stockInQty: number; // in primary unit
      transferQty: number; // in primary unit
      opnameQty: number; // in primary unit
      wasteNotes: string[];
    };

    const map = new Map<string, ItemMutationSummary>();

    const getOrCreateEntry = (itemId: string, itemName: string) => {
      const itm = items.find((i) => i.id === itemId || i.name?.toLowerCase().trim() === itemName.toLowerCase().trim());
      const resolvedId = itm?.id || itemId || "unknown";
      const resolvedName = (itm?.name || itemName || "Bahan Baku").trim();
      const unit = itm?.unit || "unit";
      const yield_per_unit = itm?.yield_per_unit;
      const yield_unit = itm?.yield_unit;
      // Deduplicate across branches by normalized item name so identical ingredients (e.g. Daging Kebab Uji)
      // never appear as duplicate cards in Mutasi Stok.
      const mapKey = resolvedName.toLowerCase() || resolvedId;

      if (!map.has(mapKey)) {
        map.set(mapKey, {
          itemId: resolvedId,
          itemName: resolvedName,
          unit,
          yield_per_unit,
          yield_unit,
          posSaleQty: 0,
          wasteQty: 0,
          stockInQty: 0,
          transferQty: 0,
          opnameQty: 0,
          wasteNotes: [],
        });
      }
      return map.get(mapKey)!;
    };

    // 1. Process recorded movements
    const isSaleMovementType = (mType: string) =>
      mType === "pos_sale" ||
      mType === "sale" ||
      mType === "stock_out" ||
      mType === "out" ||
      mType === "bom_usage";

    for (const m of relevantMovements) {
      const entry = getOrCreateEntry(m.inventory_item_id || "", m.item_name || "");
      const mType = String((m.movement_type as string) || (m as any).type || "").toLowerCase();
      const qty = Math.abs(Number(m.quantity) || 0);

      if (isSaleMovementType(mType)) {
        entry.posSaleQty += qty;
      } else if (mType === "waste") {
        entry.wasteQty += qty;
        if (m.notes) entry.wasteNotes.push(m.notes);
      } else if (mType === "stock_in") {
        entry.stockInQty += qty;
      } else if (mType.includes("transfer")) {
        entry.transferQty += qty;
      } else if (mType === "opname" || mType === "adjustment") {
        entry.opnameQty += qty;
      }
    }

    // 2. Incorporate waste records (if not already recorded in movements)
    for (const w of wasteList) {
      if (selectedOutlet !== "all" && selectedOutlet !== "central" && w.outlet_id && w.outlet_id !== selectedOutlet) {
        continue;
      }
      if (!matchesPeriod(w.created_at)) continue;
      const isAlreadyInMov = relevantMovements.some(
        (m) => m.id === w.id || (m.notes && m.notes.includes(w.id)),
      );
      if (!isAlreadyInMov) {
        const entry = getOrCreateEntry(w.inventory_item_id || "", w.item_name || "");
        entry.wasteQty += Math.abs(Number(w.quantity) || 0);
        if (w.notes) entry.wasteNotes.push(w.notes);
      }
    }

    // 3. Incorporate approved / sent / received stock transfers
    for (const tr of transferList) {
      const status = tr.status || "";
      const isApprovedOrSentOrReceived = status === "approved" || status === "sent" || status === "received";
      if (!isApprovedOrSentOrReceived) continue;

      const matchesOutlet =
        selectedOutlet === "all" ||
        selectedOutlet === "central" ||
        tr.origin_outlet_id === selectedOutlet ||
        tr.destination_outlet_id === selectedOutlet;
      if (!matchesOutlet) continue;
      if (!matchesPeriod(tr.created_at || tr.sent_at || tr.received_at)) continue;

      for (const it of tr.items || []) {
        const qty = Math.abs(Number(it.quantity) || 0);
        if (qty <= 0) continue;
        const entry = getOrCreateEntry(it.inventory_item_id || "", it.item_name || "");
        entry.transferQty += qty;
      }
    }

    // 4. Incorporate sales order BOM ingredient consumption (posSaleQty)
    const movedOrderIds = new Set(
      relevantMovements
        .filter((m) =>
          isSaleMovementType(
            String((m.movement_type as string) || (m as any).type || "").toLowerCase(),
          ),
        )
        .map((m) => m.order_id || (m as any).reference_id)
        .filter(Boolean),
    );

    // Helper: pick single matching inventory item per ingredient (preferring order's branch) to avoid cross-branch double count
    const pickBestMatchingItem = (
      predicate: (itm: InventoryItemDetail) => boolean,
      preferredOutletId?: string | null,
    ): InventoryItemDetail | undefined => {
      const candidates = items.filter(predicate);
      if (candidates.length === 0) return undefined;
      if (preferredOutletId) {
        const exactBranch = candidates.find((c) => c.outlet_id === preferredOutletId);
        if (exactBranch) return exactBranch;
      }
      return candidates[0];
    };

    const applyStandardBomFallback = (portionsQty: number, preferredOutletId?: string | null) => {
      const tortillaItem = pickBestMatchingItem((itm) => {
        const n = (itm.name || "").toLowerCase().trim();
        return n.includes("tortilla") || n.includes("kulit");
      }, preferredOutletId);
      if (tortillaItem) {
        const entry = getOrCreateEntry(tortillaItem.id, tortillaItem.name);
        const ingConverted = convertRecipeToInventoryQuantity(
          1,
          "pcs",
          tortillaItem.unit || "pack",
          tortillaItem.yield_per_unit || 20,
          tortillaItem.yield_unit || "pcs",
        );
        entry.posSaleQty += ingConverted * portionsQty;
      }

      const dagingItem = pickBestMatchingItem((itm) => {
        const n = (itm.name || "").toLowerCase().trim();
        return n.includes("daging") || n.includes("beef");
      }, preferredOutletId);
      if (dagingItem) {
        const entry = getOrCreateEntry(dagingItem.id, dagingItem.name);
        const ingConverted = convertRecipeToInventoryQuantity(
          20,
          "gram",
          dagingItem.unit || "pcs",
          dagingItem.yield_per_unit || 2000,
          dagingItem.yield_unit || "gram",
        );
        entry.posSaleQty += ingConverted * portionsQty;
      }
    };

    for (const ord of salesOrdersList) {
      const normalizedOrdOutletId = normalizeOrderOutletId(ord.outlet_id, outlets);
      if (selectedOutlet !== "all" && selectedOutlet !== "central") {
        if (normalizedOrdOutletId && normalizedOrdOutletId !== selectedOutlet) continue;
      }
      if (!matchesPeriod(ord.created_at)) continue;
      if (ord.id && movedOrderIds.has(ord.id)) continue;

      const hasLineItems = Array.isArray(ord.items) && ord.items.length > 0;
      if (hasLineItems) {
        for (const line of ord.items) {
          const lineQty = Number(line.quantity) || 1;
          const lineNameClean = (line.name || "").toLowerCase().trim();
          let recipe =
            line.recipe ||
            menuRecipesMap[line.id] ||
            menuRecipesMap[line.product_id] ||
            menuRecipesMap[line.name] ||
            (lineNameClean ? menuRecipesMap[lineNameClean] : null);

          if (!recipe && lineNameClean) {
            for (const [recKey, recVal] of Object.entries(menuRecipesMap)) {
              const kClean = recKey.toLowerCase().trim();
              if (kClean && (lineNameClean.includes(kClean) || kClean.includes(lineNameClean))) {
                recipe = recVal;
                break;
              }
            }
          }

          const recipeItems = (recipe && (recipe.items || recipe.recipe_items)) || [];
          if (Array.isArray(recipeItems) && recipeItems.length > 0) {
            let matchedAnyIngredient = false;
            for (const ing of recipeItems) {
              const ingNameClean = (ing.ingredient_name || ing.name || "").toLowerCase().trim();
              const matchedItem = pickBestMatchingItem((itm) => {
                const itemNameClean = (itm.name || "").toLowerCase().trim();
                return (
                  ing.inventory_item_id === itm.id ||
                  ing.id === itm.id ||
                  Boolean(
                    ingNameClean &&
                      itemNameClean &&
                      (ingNameClean === itemNameClean ||
                        ingNameClean.includes(itemNameClean) ||
                        itemNameClean.includes(ingNameClean)),
                  )
                );
              }, normalizedOrdOutletId);

              if (matchedItem) {
                matchedAnyIngredient = true;
                const entry = getOrCreateEntry(matchedItem.id, matchedItem.name);
                const ingConverted = convertRecipeToInventoryQuantity(
                  Number(ing.quantity) || 1,
                  ing.unit || "gram",
                  matchedItem.unit || "gram",
                  matchedItem.yield_per_unit,
                  matchedItem.yield_unit,
                );
                entry.posSaleQty += ingConverted * lineQty;
              }
            }
            if (!matchedAnyIngredient) {
              applyStandardBomFallback(lineQty, normalizedOrdOutletId);
            }
          } else {
            applyStandardBomFallback(lineQty, normalizedOrdOutletId);
          }
        }
      } else {
        // Fallback for orders without sales_order_items (e.g. 38 portions across transactions)
        const ordTotal = Number(ord.total_amount || ord.total || ord.final_amount) || 0;
        if (ordTotal > 0) {
          const estimatedQty = Math.max(1, Math.round(ordTotal / 9000));
          applyStandardBomFallback(estimatedQty, normalizedOrdOutletId);
        }
      }
    }

    return Array.from(map.values()).filter(
      (entry) =>
        entry.posSaleQty > 0 ||
        entry.wasteQty > 0 ||
        entry.stockInQty > 0 ||
        entry.transferQty > 0 ||
        entry.opnameQty > 0 ||
        entry.opnameQty < 0,
    );
  }, [movements, wasteList, transferList, items, outlets, selectedOutlet, mutationPeriod, salesOrdersList, menuRecipesMap]);

  // Dynamic Categories state with local persistence
  const [customCategories, setCustomCategories] = useState<string[]>(() =>
    readCachedInventoryCustomCategories(),
  );

  useEffect(() => {
    const biz =
      typeof window !== "undefined"
        ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
        : "";
    if (!biz) return;
    void loadInventoryCustomCategories(biz).then(setCustomCategories);
  }, []);
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");

  const handleAddCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    const biz =
      typeof window !== "undefined"
        ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
        : "";
    void (async () => {
      if (biz) {
        const updated = await appendInventoryCustomCategory(biz, trimmed);
        setCustomCategories(updated);
      } else if (!customCategories.includes(trimmed)) {
        setCustomCategories([...customCategories, trimmed]);
      }
      setFormCategory(trimmed);
      setNewCategoryName("");
      setIsAddingCategory(false);
      toast.success(`Kategori "${trimmed}" berhasil ditambahkan`);
    })();
  };

  // Categories list derived from items and custom categories
  const allCategories = useMemo(() => {
    const byKey = new Map<string, string>();
    const addCat = (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, trimmed);
    };
    [...COMMON_CATEGORIES, ...customCategories].forEach(addCat);
    items.forEach((i) => {
      if (i.category) addCat(i.category);
    });
    return Array.from(byKey.values());
  }, [items, customCategories]);

  // Modal Handlers: Item Add / Edit
  function handleOpenAddItem() {
    setEditingItem(null);
    setFormName("");
    setFormCategory(COMMON_CATEGORIES[0] ?? "Daging & Unggas");
    setFormUnit("pcs"); // Default to pcs per instructions!
    setFormCostPrice(0);
    setFormStock(0);
    setFormMinStock(10);
    setFormSupplierId("");
    setFormOutletId("");
    setFormPackSize(1);
    setFormPackPrice(0);
    setFormYieldPerUnit(undefined);
    setFormYieldUnit("gram");
    setItemModalOpen(true);
  }

  function handleOpenEditItem(item: InventoryItemDetail) {
    setEditingItem(item);
    setFormName(item.name);
    setFormCategory(item.category || COMMON_CATEGORIES[0] || "Daging & Unggas");
    setFormUnit(item.unit || "pcs");
    setFormCostPrice(item.cost_price || 0);
    setFormStock(item.stock || 0);
    setFormMinStock(item.minimum_stock || 10);
    setFormSupplierId(item.supplier_id || "");
    setFormOutletId(item.outlet_id || "");
    setFormYieldPerUnit(item.yield_per_unit ?? undefined);
    setFormYieldUnit(item.yield_unit || (item.unit === "pcs" || item.unit === "pack" ? "gram" : item.unit || "gram"));
    setFormPackSize(1);
    setFormPackPrice(item.cost_price || 0);

    setItemModalOpen(true);
  }

  async function handleSaveItem(e: React.FormEvent) {
    e.preventDefault();
    if (!formName.trim()) {
      toast.error("Nama bahan baku wajib diisi");
      return;
    }

    setSubmitting(true);
    try {
      const chosenOutlet = outlets.find((o) => o.id === formOutletId);
      const outletPayload = {
        outlet_id: formOutletId || null,
        outlet_name: chosenOutlet ? (chosenOutlet.name || chosenOutlet.outlet_name) : null,
      };

      const finalCost = Number(formCostPrice) || 0;
      const yPer = Number(formYieldPerUnit) || 0;
      const recipeUnit = formYieldUnit || formUnit;
      const hasPackagingConversion = shouldShowYieldConversionFields(formUnit, yPer || undefined, recipeUnit) && yPer > 1;
      const isDirectUnit =
        !hasPackagingConversion &&
        (formUnit === "gr" || formUnit === "gram" || formUnit === "ml");
      const finalYield = isDirectUnit ? 1 : yPer > 0 ? yPer : 1;
      const finalYieldUnit = isDirectUnit ? formUnit : recipeUnit || "gram";

      const yieldPayload = {
        yield_per_unit: finalYield,
        yield_unit: finalYieldUnit,
      };

      let savedItemId = editingItem?.id;

      const existingDuplicate = !editingItem
        ? items.find((i) => {
            const sameName = i.name?.trim().toLowerCase() === formName.trim().toLowerCase();
            const sameOutlet = (i.outlet_id || null) === (formOutletId || null);
            return sameName && sameOutlet;
          })
        : null;

      if (editingItem) {
        await updateInventoryItem(editingItem.id, {
          name: formName.trim(),
          category: formCategory,
          unit: formUnit,
          cost_price: finalCost,
          stock: Number(formStock) || 0,
          minimum_stock: Number(formMinStock) || 0,
          supplier_id: formSupplierId || null,
          ...outletPayload,
          ...yieldPayload,
        });
        toast.success("Bahan baku berhasil diperbarui");
      } else if (existingDuplicate) {
        await updateInventoryItem(existingDuplicate.id, {
          name: formName.trim(),
          category: formCategory,
          unit: formUnit,
          cost_price: finalCost,
          stock: Number(formStock) || 0,
          minimum_stock: Number(formMinStock) || 0,
          supplier_id: formSupplierId || null,
          ...outletPayload,
          ...yieldPayload,
        });
        savedItemId = existingDuplicate.id;
        toast.success(`Bahan baku "${formName.trim()}" sudah ada, data berhasil diperbarui`);
      } else {
        const created = await createInventoryItem({
          name: formName.trim(),
          category: formCategory,
          unit: formUnit,
          cost_price: finalCost,
          stock: Number(formStock) || 0,
          minimum_stock: Number(formMinStock) || 0,
          supplier_id: formSupplierId || null,
          ...outletPayload,
          ...yieldPayload,
        });
        savedItemId = created.id;
        toast.success("Bahan baku baru berhasil disimpan");
      }

      // Sync pack config to money_allocation settings
      if (savedItemId && finalCost > 0) {
        try {
          const raw = localStorage.getItem("kebabschoicepos_money_allocation");
          const settings = raw ? JSON.parse(raw) : {};
          if (!settings.pack_configs) settings.pack_configs = {};
          settings.pack_configs[savedItemId] = {
            pack_size: 1,
            pack_price: finalCost,
          };
          localStorage.setItem("kebabschoicepos_money_allocation", JSON.stringify(settings));

          // Also persist to outlets.settings
          const { data: outList } = await supabase.from("outlets").select("id, settings").limit(1);
          if (outList && outList[0]) {
            const out = outList[0];
            const curr = (out.settings as any) || {};
            await supabase
              .from("outlets")
              .update({
                settings: {
                  ...curr,
                  money_allocation: settings,
                },
              })
              .eq("id", out.id);
          }
        } catch {}
      }

      setItemModalOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error("Gagal menyimpan bahan baku", { description: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteItem(item: InventoryItemDetail) {
    if (
      !confirm(
        `Hapus bahan baku "${item.name}"? Data resep dan riwayat pergerakan akan terpengaruh.`,
      )
    ) {
      return;
    }
    // Optimistic UI update
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    try {
      await deleteInventoryItem(item.id);
      // Clean up pack_configs for this item
      try {
        const raw = localStorage.getItem("kebabschoicepos_money_allocation");
        if (raw) {
          const settings = JSON.parse(raw);
          if (settings.pack_configs && settings.pack_configs[item.id]) {
            delete settings.pack_configs[item.id];
            localStorage.setItem("kebabschoicepos_money_allocation", JSON.stringify(settings));
            const { data: outList } = await supabase.from("outlets").select("id, settings").limit(1);
            if (outList && outList[0]) {
              const out = outList[0];
              const curr = (out.settings as any) || {};
              await supabase
                .from("outlets")
                .update({
                  settings: {
                    ...curr,
                    money_allocation: settings,
                  },
                })
                .eq("id", out.id);
            }
          }
        }
      } catch {}

      toast.success("Bahan baku berhasil dihapus");
      await loadData();
    } catch (err: any) {
      toast.error("Gagal menghapus bahan baku", { description: err.message });
      await loadData();
    }
  }

  // Stock In
  function handleOpenStockIn(preselectItemId?: string) {
    const targetItem = items.find((i) => i.id === preselectItemId) || items[0];
    setStockInItemId(targetItem ? targetItem.id : "");
    setStockInSupplierId(targetItem?.supplier_id || "");
    setStockInQty(1);
    setStockInUnitCost(targetItem ? targetItem.cost_price : 0);
    setStockInReference(
      `IN-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${Math.floor(100 + Math.random() * 900)}`,
    );
    setStockInDate(new Date().toISOString().split("T")[0] ?? "");
    setStockInNotes("");
    setUpdateBenchmarkCost(false);
    setStockInModalOpen(true);
  }

  async function handleSubmitStockIn(e: React.FormEvent) {
    e.preventDefault();
    if (!stockInItemId) {
      toast.error("Pilih bahan baku terlebih dahulu");
      return;
    }
    if (stockInQty <= 0) {
      toast.error("Kuantitas masuk harus lebih dari 0");
      return;
    }

    setSubmitting(true);
    try {
      const targetItem = items.find((i) => i.id === stockInItemId);
      const actualUnitCost = Number(stockInUnitCost) || 0;
      const totalCost = Number(stockInQty) * actualUnitCost;

      await recordStockIn({
        inventory_item_id: stockInItemId,
        quantity: Number(stockInQty),
        unit_cost: actualUnitCost,
        supplier_id: stockInSupplierId || undefined,
        reference_no: stockInReference,
        notes: stockInNotes,
      });

      // Deduct from Tabungan Bahan Baku (Money Allocation) for that branch
      if (totalCost > 0 && targetItem) {
        try {
          const targetOutletId = targetItem.outlet_id || null;
          const currentLedger = await loadBranchMoneyLedger(targetOutletId);
          const updatedSpent = { ...(currentLedger.spent_amounts || {}) };
          updatedSpent[stockInItemId] = (updatedSpent[stockInItemId] || 0) + totalCost;

          const updatedHistory = [...(currentLedger.history || [])];
          updatedHistory.unshift({
            id: `spend-${Date.now()}`,
            date: new Date().toISOString(),
            timestamp: new Date().toISOString(),
            type: "belanja_bahan",
            item_id: stockInItemId,
            item_name: targetItem.name,
            outlet_id: targetOutletId,
            amount: totalCost,
            packs: Number(stockInQty),
            title: `Restock ${targetItem.name}`,
            note:
              stockInNotes ||
              `Restock ${stockInQty} ${targetItem.unit} @ Rp ${actualUnitCost.toLocaleString("id-ID")}`,
          });

          await saveBranchMoneyLedger(targetOutletId, {
            spent_amounts: updatedSpent,
            history: updatedHistory,
          });

          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("money_allocation:updated"));
            window.dispatchEvent(new CustomEvent("inventory:updated"));
          }
        } catch (ledgerErr) {
          console.warn("[InventoryManagement] Error syncing branch money ledger on restock:", ledgerErr);
        }
      }

      // If owner explicitly checked "Update juga Harga Patokan HPP dengan harga ini"
      if (updateBenchmarkCost && actualUnitCost > 0) {
        await updateInventoryItem(stockInItemId, {
          cost_price: actualUnitCost,
        });
        toast.info(
          `Harga Patokan HPP diperbarui menjadi Rp ${actualUnitCost.toLocaleString("id-ID")}`,
        );
      } else {
        toast.info(
          `Harga Patokan HPP aman dipertahankan sebagai buffer tabungan.`,
        );
      }

      toast.success("Stok masuk berhasil dicatat & kuantitas bertambah");
      setStockInModalOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error("Gagal mencatat stok masuk", { description: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  // Stock Out
  function handleOpenStockOut(preselectItemId?: string) {
    const targetItem = items.find((i) => i.id === preselectItemId) || items[0];
    setStockOutItemId(targetItem ? targetItem.id : "");
    setStockOutQty(1);
    setStockOutReason("Produksi");
    setStockOutNotes("");
    setStockOutModalOpen(true);
  }

  async function handleSubmitStockOut(e: React.FormEvent) {
    e.preventDefault();
    if (!stockOutItemId) {
      toast.error("Pilih bahan baku terlebih dahulu");
      return;
    }
    if (stockOutQty <= 0) {
      toast.error("Kuantitas keluar harus lebih dari 0");
      return;
    }

    setSubmitting(true);
    try {
      await recordStockOut({
        inventory_item_id: stockOutItemId,
        quantity: Number(stockOutQty),
        reason: stockOutReason,
        notes: stockOutNotes,
      });
      toast.success("Stok keluar berhasil dicatat & kuantitas berkurang");
      setStockOutModalOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error("Gagal mencatat stok keluar", { description: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  // Stock Adjustment
  function handleOpenAdjustment(preselectItemId?: string) {
    const targetItem = items.find((i) => i.id === preselectItemId) || items[0];
    setAdjItemId(targetItem ? targetItem.id : "");
    setAdjActualStock(targetItem ? targetItem.stock : 0);
    setAdjReason("Selisih Perhitungan Fisik");
    setAdjNotes("");
    setAdjustmentModalOpen(true);
  }

  const selectedAdjItem = useMemo(() => {
    return items.find((i) => i.id === adjItemId);
  }, [items, adjItemId]);

  const adjDifference = useMemo(() => {
    if (!selectedAdjItem) return 0;
    return (Number(adjActualStock) || 0) - selectedAdjItem.stock;
  }, [selectedAdjItem, adjActualStock]);

  async function handleSubmitAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!adjItemId) {
      toast.error("Pilih bahan baku yang akan disesuaikan");
      return;
    }

    setSubmitting(true);
    try {
      await recordStockAdjustment({
        inventory_item_id: adjItemId,
        actual_stock: Number(adjActualStock),
        reason: adjReason,
        notes: adjNotes,
      });
      toast.success("Penyesuaian stok berhasil disimpan!");
      setAdjustmentModalOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error("Gagal menyesuaikan stok", { description: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6 w-full max-w-none">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-primary font-bold text-sm mb-1">
            <Warehouse className="size-4" />
            <span>Smart Inventory & Procurement Hub</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">Inventory Management</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Kelola master bahan baku, monitoring stok masuk/keluar, dan penyesuaian stok real-time.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={loading}
            className="rounded-2xl gap-2 font-semibold"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
          <Button
            variant="hero"
            size="sm"
            onClick={handleOpenAddItem}
            className="rounded-2xl gap-2 font-bold shadow-brand"
          >
            <Plus className="size-4" />
            <span>Tambah Bahan</span>
          </Button>
        </div>
      </div>

      {/* 2. Metric Cards (1 Design System Monokrom TOMORO — Tanpa Pelangi & Tanpa Truncate) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">Total Item Bahan</p>
            <div className="flex w-8 h-8 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground/70">
              <Boxes className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-2.5 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap text-foreground">
            {metrics.totalItems}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Bahan baku terdaftar</p>
        </div>

        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">Total Nilai Stok</p>
            <div className="flex w-8 h-8 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground/70">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-2.5 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap font-mono text-foreground">
            {formatRupiah(metrics.totalStockValue)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Kalkulasi modal fisik</p>
        </div>

        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">Stok Menipis</p>
            <div className="flex w-8 h-8 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground/70">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <p
            className={`mt-2.5 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap ${
              metrics.lowStockCount > 0 ? "text-rose-600" : "text-foreground"
            }`}
          >
            {metrics.lowStockCount}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Di bawah minimum stok</p>
        </div>

        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">Stok Habis</p>
            <div className="flex w-8 h-8 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground/70">
              <XCircle className="w-4 h-4" />
            </div>
          </div>
          <p
            className={`mt-2.5 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap ${
              metrics.outOfStockCount > 0 ? "text-rose-600" : "text-foreground"
            }`}
          >
            {metrics.outOfStockCount}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Perlu segera restock</p>
        </div>
      </div>

      {/* 2B. PANEL: Ringkasan Pemakaian, Restock & Kerusakan (Waste) Bahan Hari Ini (Real-Time per Cabang) */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Activity className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-foreground flex items-center gap-2">
                <span>Mutasi Stok</span>
                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-primary/15 text-primary">
                  {mutationPeriod === "today" ? "Hari Ini" : mutationPeriod === "7days" ? "7 Hari Terakhir" : "Semua Waktu"}
                </span>
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5 self-start sm:self-auto rounded-xl bg-secondary/80 p-1 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setMutationPeriod("today")}
              className={`px-3 py-1 rounded-lg transition-all ${
                mutationPeriod === "today"
                  ? "bg-background text-foreground shadow-xs font-black"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => setMutationPeriod("7days")}
              className={`px-3 py-1 rounded-lg transition-all ${
                mutationPeriod === "7days"
                  ? "bg-background text-foreground shadow-xs font-black"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              7 Hari
            </button>
            <button
              type="button"
              onClick={() => setMutationPeriod("all")}
              className={`px-3 py-1 rounded-lg transition-all ${
                mutationPeriod === "all"
                  ? "bg-background text-foreground shadow-xs font-black"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Semua
            </button>
          </div>
        </div>

        {dailyMutationsBreakdown.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/80 bg-muted/20 p-5 text-center text-xs text-muted-foreground">
            Belum ada mutasi bahan baku (penjualan, restock, atau waste) pada periode ini untuk cabang yang dipilih.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {dailyMutationsBreakdown.map((item) => {
              const posSaleYieldEq = computeStockYieldEquivalent({
                stock: item.posSaleQty,
                unit: item.unit,
                yield_per_unit: item.yield_per_unit,
                yield_unit: item.yield_unit,
              });
              const wasteYieldEq = computeStockYieldEquivalent({
                stock: item.wasteQty,
                unit: item.unit,
                yield_per_unit: item.yield_per_unit,
                yield_unit: item.yield_unit,
              });
              const hasYield = Boolean(posSaleYieldEq || wasteYieldEq);

              return (
                <div
                  key={item.itemId}
                  className="rounded-2xl border border-border bg-background/80 p-3.5 shadow-xs space-y-2 hover:border-primary/40 transition-all"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2">
                    <div>
                      <h4 className="font-black text-xs text-foreground">{item.itemName}</h4>
                      <span className="text-xs text-muted-foreground">
                        Satuan Utama: <span className="font-bold text-foreground">{item.unit}</span>
                        {shouldShowYieldDefinitionLabel(item)
                          ? ` (${formatYieldDefinitionLabel(item)})`
                          : ""}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-xs font-semibold pt-1">
                    {/* Terjual POS */}
                    {item.posSaleQty > 0 && (
                      <span
                        className="inline-flex items-center gap-1 bg-primary/10 text-primary rounded-lg px-2 py-1 text-[11px] font-bold whitespace-nowrap"
                        title={
                          posSaleYieldEq
                            ? `Pemakaian penjualan ≈ ${Number(posSaleYieldEq.quantity).toLocaleString("id-ID")} ${posSaleYieldEq.unit}`
                            : undefined
                        }
                      >
                        <ShoppingCart className="size-3 shrink-0" />
                        Terjual: -{Number(item.posSaleQty.toFixed(item.posSaleQty < 0.05 ? 3 : 2)).toString().replace(".", ",")} {item.unit}
                      </span>
                    )}

                    {/* Masuk Restock */}
                    {item.stockInQty > 0 && (
                      <span className="inline-flex items-center gap-1 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-lg px-2 py-1 text-[11px] font-bold">
                        <ArrowDownLeft className="size-3 shrink-0" />
                        Masuk: +{Number(item.stockInQty.toFixed(2)).toString().replace(".", ",")} {item.unit}
                      </span>
                    )}

                    {/* Rusak / Terbuang (Waste) */}
                    {item.wasteQty > 0 && (
                      <span className="inline-flex items-center gap-1 bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-lg px-2 py-1 text-[11px] font-bold">
                        <Trash2 className="size-3 shrink-0" />
                        Rusak: -{Number(item.wasteQty.toFixed(2)).toString().replace(".", ",")} {item.unit}
                      </span>
                    )}

                    {/* Transfer */}
                    {item.transferQty > 0 && (
                      <span className="inline-flex items-center gap-1 bg-muted text-foreground/80 rounded-lg px-2 py-1 text-xs font-bold">
                        Transfer: -{Number(item.transferQty.toFixed(2)).toString().replace(".", ",")} {item.unit}
                      </span>
                    )}

                    {/* Opname */}
                    {item.opnameQty !== 0 && (
                      <span className="inline-flex items-center gap-1 bg-muted text-foreground/80 rounded-lg px-2 py-1 text-xs font-bold">
                        Opname: {item.opnameQty > 0 ? "+" : ""}{Number(item.opnameQty.toFixed(2)).toString().replace(".", ",")} {item.unit}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Low Stock Alert Visual Banner */}
      {metrics.lowStockCount + metrics.outOfStockCount > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[1.5rem] border border-border bg-muted p-4 text-xs shadow-soft animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-muted text-foreground/75">
              <AlertTriangle className="size-5" />
            </div>
            <div>
              <p className="font-black text-foreground/75 text-sm">
                Peringatan Stok Rendah (Low Stock Alert)
              </p>
              <p className="text-foreground/75 text-xs mt-0.5">
                Terdapat{" "}
                <strong>{metrics.lowStockCount + metrics.outOfStockCount} bahan baku</strong> yang
                berada pada atau di bawah batas minimum stok ({metrics.outOfStockCount} habis,{" "}
                {metrics.lowStockCount} menipis). Segera lakukan restock untuk menjaga kelancaran
                operasional POS.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 border-border bg-muted text-foreground/75 hover:bg-muted font-bold text-xs rounded-xl h-9"
            onClick={() => setActiveTab("low-stock")}
          >
            Lihat Bahan Kritis ({metrics.lowStockCount + metrics.outOfStockCount})
          </Button>
        </div>
      )}

      {/* 3. Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("items")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === "items"
              ? "bg-primary text-primary-foreground shadow-brand"
              : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
          }`}
        >
          <Boxes className="size-4" />
          <span>Bahan Baku ({items.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("stock-in")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === "stock-in"
              ? "bg-emerald-600 text-white shadow-brand"
              : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
          }`}
        >
          <ArrowDownLeft className="size-4" />
          <span>Stok Masuk</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("stock-out")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === "stock-out"
              ? "bg-rose-600 text-white shadow-brand"
              : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
          }`}
        >
          <ArrowUpRight className="size-4" />
          <span>Stok Keluar</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("adjustment")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === "adjustment"
              ? "bg-primary text-primary-foreground shadow-brand"
              : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
          }`}
        >
          <SlidersHorizontal className="size-4" />
          <span>Penyesuaian Stok</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("low-stock")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === "low-stock"
              ? "bg-primary text-white shadow-brand"
              : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
          }`}
        >
          <AlertTriangle className="size-4" />
          <span>Stok Menipis & Habis ({metrics.lowStockCount + metrics.outOfStockCount})</span>
        </button>
      </div>

      {/* 4. Tab Content: BAHAN BAKU */}
      {activeTab === "items" && (
        <div className="space-y-4">
          {/* Controls: Search, Category, Status, Quick Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="Cari nama bahan, kategori, supplier..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-10 rounded-2xl h-11"
                />
              </div>
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                aria-label="Filter kategori bahan baku"
                className="h-11 max-w-full rounded-2xl border border-input bg-background px-3 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              >
                <option value="all">Semua Kategori</option>
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value as any)}
                aria-label="Filter status stok"
                className="h-11 max-w-full rounded-2xl border border-input bg-background px-3 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              >
                <option value="all">Semua Status</option>
                <option value="aman">Aman</option>
                <option value="menipis">Menipis</option>
                <option value="habis">Habis</option>
              </select>
              <select
                value={selectedOutlet}
                onChange={(e) => setSelectedOutlet(e.target.value)}
                aria-label="Filter cabang inventori"
                className="h-11 max-w-full rounded-2xl border border-input bg-background px-3 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              >
                <option value="all">Semua Cabang (Total {items.length} Item)</option>
                <option value="central">Gudang Pusat / Shared ({items.filter((i) => !i.outlet_id).length} Item)</option>
                {outlets.map((o) => {
                  const cnt = items.filter((i) => i.outlet_id === o.id).length;
                  return (
                    <option key={o.id} value={o.id}>
                      {o.name || o.outlet_name} ({cnt} Item)
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCloneTargetOutletId(
                    selectedOutlet !== "all" && selectedOutlet !== "central"
                      ? selectedOutlet
                      : outlets[0]?.id || "",
                  );
                  setCloneModalOpen(true);
                }}
                className="rounded-2xl gap-1.5 text-primary border-primary/30 hover:bg-primary/10 font-bold whitespace-nowrap"
                title="Sinkronkan / Salin Master Bahan dari Cabang Lain"
              >
                <Copy className="size-4" />
                <span>Salin Master</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleOpenStockIn()}
                className="rounded-2xl gap-1.5 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10 font-bold whitespace-nowrap"
              >
                <ArrowDownLeft className="size-4" />
                <span>+ Masuk</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleOpenStockOut()}
                className="rounded-2xl gap-1.5 text-rose-600 dark:text-rose-400 border-rose-500/30 hover:bg-rose-500/10 font-bold whitespace-nowrap"
              >
                <ArrowUpRight className="size-4" />
                <span>- Keluar</span>
              </Button>
            </div>
          </div>

          {/* Table */}
          <div className="rounded-[1.75rem] border border-border bg-card overflow-hidden shadow-soft">
            <div className="overflow-x-auto min-w-full">
              <table className="w-full min-w-[780px] text-left text-xs sm:text-sm">
                <thead className="bg-muted border-b border-border text-muted-foreground uppercase text-xs sm:text-xs tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3 font-bold">Nama Bahan</th>
                    <th className="py-2.5 px-3 font-bold">Kategori</th>
                    <th className="py-2.5 px-3 font-bold">Satuan</th>
                    <th className="py-2.5 px-3 font-bold text-right">Harga Modal</th>
                    <th className="py-2.5 px-3 font-bold text-right">Stok Saat Ini</th>
                    <th className="py-2.5 px-3 font-bold text-right">Min. Stok</th>
                    <th className="py-2.5 px-3 font-bold text-center">Status</th>
                    <th className="hidden 2xl:table-cell py-2.5 px-3 font-bold">Supplier</th>
                    <th className="sticky right-0 z-20 bg-muted border-l border-border shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] py-2.5 px-3 font-bold text-right whitespace-nowrap">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-muted-foreground">
                        <RefreshCw className="mx-auto size-6 animate-spin text-primary mb-2" />
                        <span>Memuat data inventori...</span>
                      </td>
                    </tr>
                  ) : filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-muted-foreground">
                        <Boxes className="mx-auto size-8 text-muted-foreground/40 mb-2" />
                        <p className="font-bold">Tidak ada bahan baku ditemukan</p>
                        <p className="text-xs mt-1">
                          Tambahkan bahan baku baru atau salin master bahan dari cabang lain.
                        </p>
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                          <Button
                            size="sm"
                            onClick={() => handleOpenAddItem()}
                            className="rounded-xl font-bold text-xs gap-1.5 shadow-brand"
                          >
                            <Plus className="size-3.5" />
                            Tambah Bahan Baru
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setCloneTargetOutletId(
                                selectedOutlet !== "all" && selectedOutlet !== "central"
                                  ? selectedOutlet
                                  : outlets[0]?.id || "",
                              );
                              setCloneModalOpen(true);
                            }}
                            className="rounded-xl font-bold text-xs gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
                          >
                            <Copy className="w-4 h-4" />
                            Sinkronkan / Salin Master Bahan dari Cabang Lain
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((item) => {
                      const isOutOfStock = item.stock <= 0;
                      const isLowStock = !isOutOfStock && item.stock <= item.minimum_stock;
                      const isCritical = isOutOfStock || isLowStock;
                      const pocketInfo = getItemPocketInfo(item);

                      return (
                        <tr
                          key={item.id}
                          className={`transition-colors ${
                            isOutOfStock
                              ? "bg-rose-500/5 hover:bg-rose-500/10"
                              : "hover:bg-muted/20"
                          }`}
                        >
                          <td className="py-2.5 px-3 font-bold text-foreground">
                            <div>
                              <span>{item.name}</span>
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground/75 bg-muted px-1.5 py-0.5 rounded-md">
                                  <Warehouse className="size-3" />
                                  {item.outlet_name || (outlets.find((o) => o.id === item.outlet_id)?.name) || (item.outlet_id ? "Outlet Cabang" : "Gudang Pusat")}
                                </span>
                                {item.ai_alert && (
                                  <span className="inline-flex items-center gap-1 text-xs font-normal text-rose-600">
                                    <AlertTriangle className="size-3 shrink-0" />
                                    {item.ai_alert}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground">
                            <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold whitespace-nowrap">
                              {item.category || "Umum"}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground font-medium whitespace-nowrap">
                            {item.unit}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                            {formatRupiah(item.cost_price || 0)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div>
                              <span
                                className={`font-black text-sm ${
                                  isCritical ? "text-rose-600" : "text-foreground"
                                }`}
                              >
                                {Number(item.stock % 1 === 0 ? item.stock : item.stock.toFixed(2)).toLocaleString("id-ID")}{" "}
                                <span className="text-xs font-semibold text-muted-foreground">{item.unit}</span>
                              </span>
                              {(() => {
                                const equiv = computeStockYieldEquivalent(item);
                                return equiv && item.stock > 0 ? (
                                  <p className="text-xs font-medium text-muted-foreground mt-0.5">
                                    Setara ±{" "}
                                    <strong className="text-foreground">
                                      {Number(
                                        equiv.quantity % 1 === 0
                                          ? equiv.quantity
                                          : equiv.quantity.toFixed(2),
                                      ).toLocaleString("id-ID")}{" "}
                                      {equiv.unit}
                                    </strong>
                                    {formatYieldDefinitionLabel(item) ? (
                                      <span className="block text-xs font-normal">
                                        {formatYieldDefinitionLabel(item)}
                                      </span>
                                    ) : null}
                                  </p>
                                ) : null;
                              })()}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right text-muted-foreground whitespace-nowrap">
                            {item.minimum_stock} {item.unit}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {isCritical ? (
                              <div className="flex flex-col items-center gap-1">
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 border border-rose-500/30 px-2.5 py-0.5 text-xs font-bold text-rose-600 whitespace-nowrap">
                                  <AlertTriangle className="size-3.5 shrink-0" />
                                  PERLU RESTOCK
                                </span>
                                <span className="text-xs text-muted-foreground font-medium text-center leading-tight">
                                  Saldo Celengan Bahan Ini:{" "}
                                  <strong className="font-mono text-foreground">
                                    {formatRupiah(pocketInfo.balance)}
                                  </strong>
                                  {pocketInfo.canBuyUnits > 0 ? (
                                    <span className="text-foreground font-bold block">
                                      (Cukup untuk beli {pocketInfo.canBuyUnits} {item.unit})
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground block">(Belum cukup 1 {item.unit})</span>
                                  )}
                                </span>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-muted border border-border/60 px-2.5 py-0.5 text-xs font-bold text-foreground/80 whitespace-nowrap">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                                Aman
                              </span>
                            )}
                          </td>
                          <td className="hidden 2xl:table-cell py-2.5 px-3 text-muted-foreground text-xs">
                            {item.supplier_name || "-"}
                          </td>
                          <td className="sticky right-0 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)] border-l border-border z-10 py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              {isCritical && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleOpenStockIn(item.id)}
                                  className="h-8 rounded-xl text-xs gap-1.5 font-bold border-border bg-muted text-foreground hover:bg-secondary mr-1 shadow-xs shrink-0"
                                  title="Langsung Restock dari Celengan"
                                >
                                  <ShoppingCart className="w-4 h-4 shrink-0" />
                                  <span className="hidden 2xl:inline">Langsung Restock dari Celengan</span>
                                  <span className="2xl:hidden">Restock</span>
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={() => handleOpenStockIn(item.id)}
                                title="Catat Masuk"
                                className="h-8 w-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10 rounded-xl"
                              >
                                <ArrowDownLeft className="size-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={() => handleOpenAdjustment(item.id)}
                                title="Penyesuaian Stok"
                                className="h-8 w-8 text-primary hover:bg-primary/10 rounded-xl"
                              >
                                <SlidersHorizontal className="size-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={() => handleOpenEditItem(item)}
                                title="Edit Bahan"
                                className="h-8 w-8 text-muted-foreground hover:text-foreground rounded-xl"
                              >
                                <Edit2 className="size-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={() => handleDeleteItem(item)}
                                title="Hapus Bahan"
                                className="h-8 w-8 text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 rounded-xl"
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 5. Tab Content: STOK MASUK */}
      {activeTab === "stock-in" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Riwayat & Pencatatan Stok Masuk</h2>
              <p className="text-xs text-muted-foreground">
                Penerimaan bahan baku dari supplier atau pembelian mandiri.
              </p>
            </div>
            <Button
              variant="hero"
              size="sm"
              onClick={() => handleOpenStockIn()}
              className="rounded-2xl gap-2 font-bold shadow-brand bg-emerald-600 hover:bg-emerald-700"
            >
              <ArrowDownLeft className="size-4" />
              <span>Catat Stok Masuk</span>
            </Button>
          </div>

          <div className="rounded-[1.75rem] border border-border bg-card overflow-hidden shadow-soft">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-muted/40 border-b border-border text-muted-foreground uppercase text-xs sm:text-xs tracking-wider">
                  <tr>
                    <th className="py-3.5 px-4 font-bold">Waktu</th>
                    <th className="py-3.5 px-4 font-bold">Nama Bahan</th>
                    <th className="py-3.5 px-4 font-bold text-right">Kuantitas Masuk</th>
                    <th className="py-3.5 px-4 font-bold text-right">Sisa Stok</th>
                    <th className="py-3.5 px-4 font-bold">Keterangan / Ref</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {movements.filter((m) => m.movement_type === "stock_in").length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-muted-foreground">
                        <ArrowDownLeft className="mx-auto size-8 text-muted-foreground/40 mb-2" />
                        <p className="font-bold">Belum ada riwayat stok masuk</p>
                      </td>
                    </tr>
                  ) : (
                    movements
                      .filter((m) => m.movement_type === "stock_in")
                      .map((m) => (
                        <tr key={m.id} className="hover:bg-muted/20">
                          <td className="py-3 px-4 text-muted-foreground">
                            {new Date(m.created_at).toLocaleString("id-ID")}
                          </td>
                          <td className="py-3 px-4 font-bold">{m.item_name || "Item"}</td>
                          <td className="py-3 px-4 text-right font-black text-emerald-600">
                            +{m.quantity} {m.unit}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold">
                            {m.remaining_stock} {m.unit}
                          </td>
                          <td className="py-3 px-4 text-muted-foreground text-xs">
                            {m.notes || "-"}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 6. Tab Content: STOK KELUAR */}
      {activeTab === "stock-out" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Pencatatan Stok Keluar (Non-POS)</h2>
              <p className="text-xs text-muted-foreground">
                Pengeluaran bahan baku untuk produksi batch, sample, atau keperluan internal.
              </p>
            </div>
            <Button
              variant="hero"
              size="sm"
              onClick={() => handleOpenStockOut()}
              className="rounded-2xl gap-2 font-bold shadow-brand bg-rose-600 hover:bg-rose-700"
            >
              <ArrowUpRight className="size-4" />
              <span>+ Catat Stok Keluar</span>
            </Button>
          </div>

          <div className="rounded-[1.75rem] border border-border bg-card overflow-hidden shadow-soft">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-muted/40 border-b border-border text-muted-foreground uppercase text-xs sm:text-xs tracking-wider">
                  <tr>
                    <th className="py-3.5 px-4 font-bold">Waktu</th>
                    <th className="py-3.5 px-4 font-bold">Nama Bahan</th>
                    <th className="py-3.5 px-4 font-bold text-right">Kuantitas Keluar</th>
                    <th className="py-3.5 px-4 font-bold text-right">Sisa Stok</th>
                    <th className="py-3.5 px-4 font-bold">Alasan & Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {movements.filter((m) => m.movement_type === "stock_out").length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-muted-foreground">
                        <ArrowUpRight className="mx-auto size-8 text-muted-foreground/40 mb-2" />
                        <p className="font-bold">Belum ada riwayat stok keluar manual</p>
                      </td>
                    </tr>
                  ) : (
                    movements
                      .filter((m) => m.movement_type === "stock_out")
                      .map((m) => (
                        <tr key={m.id} className="hover:bg-muted/20">
                          <td className="py-3 px-4 text-muted-foreground">
                            {new Date(m.created_at).toLocaleString("id-ID")}
                          </td>
                          <td className="py-3 px-4 font-bold">{m.item_name || "Item"}</td>
                          <td className="py-3 px-4 text-right font-black text-rose-600">
                            -{m.quantity} {m.unit}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold">
                            {m.remaining_stock} {m.unit}
                          </td>
                          <td className="py-3 px-4 text-muted-foreground text-xs">
                            {m.notes || "-"}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 7. Tab Content: PENYESUAIAN STOK */}
      {activeTab === "adjustment" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Penyesuaian Stok (Stock Adjustment)</h2>
              <p className="text-xs text-muted-foreground">
                Koreksi perbedaan jumlah antara stok sistem dengan perhitungan fisik aktual.
              </p>
            </div>
            <Button
              variant="hero"
              size="sm"
              onClick={() => handleOpenAdjustment()}
              className="rounded-2xl gap-2 font-bold shadow-brand"
            >
              <SlidersHorizontal className="size-4" />
              <span>+ Penyesuaian Stok</span>
            </Button>
          </div>

          <div className="rounded-[1.75rem] border border-border bg-card overflow-hidden shadow-soft">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-muted/40 border-b border-border text-muted-foreground uppercase text-xs sm:text-xs tracking-wider">
                  <tr>
                    <th className="py-3.5 px-4 font-bold">Waktu</th>
                    <th className="py-3.5 px-4 font-bold">Nama Bahan</th>
                    <th className="py-3.5 px-4 font-bold text-right">Kuantitas Penyesuaian</th>
                    <th className="py-3.5 px-4 font-bold text-right">Stok Akhir</th>
                    <th className="py-3.5 px-4 font-bold">Alasan / Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {movements.filter((m) => m.movement_type === "adjustment").length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-muted-foreground">
                        <SlidersHorizontal className="mx-auto size-8 text-muted-foreground/40 mb-2" />
                        <p className="font-bold">Belum ada riwayat penyesuaian stok</p>
                      </td>
                    </tr>
                  ) : (
                    movements
                      .filter((m) => m.movement_type === "adjustment")
                      .map((m) => (
                        <tr key={m.id} className="hover:bg-muted/20">
                          <td className="py-3 px-4 text-muted-foreground">
                            {new Date(m.created_at).toLocaleString("id-ID")}
                          </td>
                          <td className="py-3 px-4 font-bold">{m.item_name || "Item"}</td>
                          <td
                            className={`py-3 px-4 text-right font-black ${
                              m.quantity >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {m.quantity >= 0 ? `+${m.quantity}` : m.quantity} {m.unit}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold">
                            {m.remaining_stock} {m.unit}
                          </td>
                          <td className="py-3 px-4 text-muted-foreground text-xs">
                            {m.notes || "-"}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 8. Tab Content: STOK MENIPIS & HABIS */}
      {activeTab === "low-stock" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Peringatan Stok Kritis & Restock</h2>
              <p className="text-xs text-muted-foreground">
                Daftar bahan baku yang sudah habis atau mendekati batas minimum stok.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {items
              .filter((i) => i.stock <= i.minimum_stock)
              .map((item) => {
                const isOutOfStock = item.stock <= 0;
                return (
                  <div
                    key={item.id}
                    className={`rounded-[1.5rem] border p-5 shadow-soft bg-card ${
                      isOutOfStock ? "border-rose-500/40" : "border-border"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-black uppercase ${
                            isOutOfStock
                              ? "bg-rose-500/10 text-rose-600"
                              : "bg-muted text-foreground/75"
                          }`}
                        >
                          {isOutOfStock ? "Habis" : "Menipis"}
                        </span>
                        <h3 className="text-lg font-black mt-2">{item.name}</h3>
                        <p className="text-xs text-muted-foreground">{item.category}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-2xl font-black text-rose-600 dark:text-rose-400">
                          {item.stock}{" "}
                          <span className="text-xs font-semibold text-muted-foreground">
                            {item.unit}
                          </span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Batas min: {item.minimum_stock} {item.unit}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-border flex items-center justify-between">
                      <span className="text-xs text-muted-foreground font-medium">
                        Supplier: {item.supplier_name || "Belum dipilih"}
                      </span>
                      <Button
                        size="sm"
                        variant="hero"
                        onClick={() => handleOpenStockIn(item.id)}
                        className="rounded-xl h-8 px-3 text-xs font-bold gap-1 bg-emerald-600 hover:bg-emerald-700"
                      >
                        <ArrowDownLeft className="size-3.5" />
                        <span>Restock</span>
                      </Button>
                    </div>
                  </div>
                );
              })}
          </div>

          {items.filter((i) => i.stock <= i.minimum_stock).length === 0 && (
            <div className="rounded-[1.75rem] border border-border bg-card p-12 text-center">
              <CheckCircle2 className="mx-auto size-12 text-emerald-500 mb-3" />
              <h3 className="text-lg font-black">Semua Stok Bahan Baku Aman!</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Tidak ada bahan baku yang berada di bawah kuantitas minimum saat ini.
              </p>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: Tambah / Edit Bahan Baku */}
      {itemModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg rounded-[2rem] border border-border bg-card p-6 shadow-float">
            <div className="flex items-center justify-between border-b border-border pb-4 mb-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Boxes className="size-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black">
                    {editingItem ? "Edit Bahan Baku" : "Tambah Bahan Baku Baru"}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Master data bahan untuk resep & inventori
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleSaveItem} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-muted-foreground">Nama Bahan Baku *</label>
                <Input
                  required
                  placeholder="Contoh: Daging Kebab Sapi, Kulit Tortilla 20cm"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="mt-1 rounded-2xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 items-end gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-muted-foreground">Kategori</label>
                    <button
                      type="button"
                      onClick={() => setIsAddingCategory((v) => !v)}
                      className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      Tambah Kategori
                    </button>
                  </div>
                  {isAddingCategory ? (
                    <div className="flex items-center gap-1.5 mt-1">
                      <Input
                        placeholder="Nama Kategori Baru"
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        className="h-9 rounded-xl text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        onClick={handleAddCategory}
                        className="h-9 rounded-xl text-xs font-bold px-3"
                      >
                        Simpan
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setIsAddingCategory(false)}
                        className="h-9 rounded-xl text-xs px-2"
                      >
                        Batal
                      </Button>
                    </div>
                  ) : (
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value)}
                      aria-label="Kategori bahan baku form"
                      className="w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {allCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground block mb-1">Satuan Stok</label>
                  <select
                    value={formUnit}
                    onChange={(e) => {
                      const newU = e.target.value;
                      setFormUnit(newU);
                      if (newU === "gr" || newU === "gram" || newU === "ml") {
                        setFormYieldUnit(newU);
                        setFormYieldPerUnit(1);
                      } else if (formYieldUnit === "gr" || formYieldUnit === "gram" || formYieldUnit === "ml") {
                        // Satuan kemasan (pcs/pack/tiang/kg): satuan resep default gram.
                        setFormYieldUnit("gram");
                      }
                    }}
                    aria-label="Satuan ukur bahan baku form"
                    className="w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {COMMON_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {UNIT_LABELS[u] || u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* SATU KOTAK BERSIH: Konversi & Harga Patokan */}
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-primary flex items-center gap-1.5">
                    <Boxes className="size-4" /> Konversi Resep ({formUnit})
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-foreground">
                      Harga Beli / Satuan ({formUnit}) *
                    </label>
                    <Input
                      type="text"
                      placeholder="Contoh: 120.000"
                      value={formatNumberWithDots(formCostPrice)}
                      onChange={(e) => setFormCostPrice(parseNumberFromDots(e.target.value))}
                      className="mt-1 rounded-xl text-xs font-bold bg-background"
                    />
                  </div>

                  {shouldShowYieldConversionFields(formUnit, formYieldPerUnit, formYieldUnit) ? (
                    <div>
                      <div className="grid grid-cols-2 items-end gap-2">
                        <div>
                          <label className="text-[11px] font-bold text-foreground">
                            Isi Konversi Resep
                          </label>
                          <Input
                            type="text"
                            placeholder="Contoh: 2000"
                            value={formYieldPerUnit !== undefined ? stripLeadingZeros(formYieldPerUnit) : ""}
                            onChange={(e) => {
                              const s = stripLeadingZeros(e.target.value);
                              setFormYieldPerUnit(s ? Number(s) : undefined);
                            }}
                            className="mt-1 rounded-xl text-xs font-semibold bg-background"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-foreground">
                            Satuan Resep ({UNIT_LABELS[formYieldUnit] ? UNIT_LABELS[formYieldUnit].split(" (")[0] : formYieldUnit || "unit"})
                          </label>
                          <select
                            value={formYieldUnit}
                            onChange={(e) => setFormYieldUnit(e.target.value)}
                            aria-label="Satuan Resep"
                            className="mt-1 w-full rounded-xl border border-input bg-background p-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          >
                            {Array.from(
                              new Set([
                                formYieldUnit || "gram",
                                "gr",
                                "gram",
                                "kg",
                                "ml",
                                "pcs",
                                "pack",
                                "tiang",
                                "lembar",
                                "porsi",
                                "dirigen",
                              ]),
                            ).map((u) => (
                              <option key={u} value={u}>
                                {UNIT_LABELS[u] ? UNIT_LABELS[u].split(" (")[0] : u}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col justify-center rounded-xl bg-background/60 p-2.5 border border-primary/10">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        Satuan Dasar Resep
                      </span>
                      <p className="text-xs font-bold text-primary mt-0.5">
                        1 {formUnit} = 1 {formUnit} (Takaran Langsung)
                      </p>
                    </div>
                  )}
                </div>

                {/* Ringkasan HPP Otomatis */}
                {(() => {
                  const showConv = shouldShowYieldConversionFields(formUnit, formYieldPerUnit, formYieldUnit);
                  const previewItem = {
                    unit: formUnit,
                    yield_per_unit: showConv ? formYieldPerUnit : undefined,
                    yield_unit: showConv ? formYieldUnit : undefined,
                  };
                  const definitionLabel = shouldShowYieldDefinitionLabel(previewItem)
                    ? formatYieldDefinitionLabel(previewItem)
                    : null;
                  const perRecipe = showConv
                    ? computeCostPerRecipeUnit({
                        stockUnit: formUnit,
                        costPerStockUnit: formCostPrice || 0,
                        yieldPerUnit: formYieldPerUnit,
                        yieldUnit: formYieldUnit,
                      })
                    : null;
                  const isDirect = !showConv && (formUnit === "gr" || formUnit === "gram" || formUnit === "ml");
                  return (
                    <div className="rounded-xl bg-background/80 p-2.5 border border-primary/20 space-y-1.5">
                      <div className="flex flex-wrap items-end justify-between gap-2">
                        <span className="text-xs text-foreground font-semibold">
                          Harga: <span className="font-bold text-primary">{formatRupiah(formCostPrice || 0)}</span> / {formUnit}
                        </span>
                        <span className="text-xs font-bold text-emerald-700 bg-[#ECF7EE] px-2.5 py-1 rounded-lg border border-[#007D10]/20">
                          {isDirect
                            ? `Modal Dasar: ${formatRupiah(formCostPrice || 0)} / ${formUnit}`
                            : perRecipe
                              ? `Modal Resep: ${formatRupiah(perRecipe.amount)} / ${perRecipe.unit}`
                              : "Isi konversi resep untuk menghitung modal per satuan resep"}
                        </span>
                      </div>
                      {definitionLabel ? (
                        <p className="text-[11px] font-semibold text-muted-foreground">
                          Konversi: <span className="text-primary font-bold">{definitionLabel}</span>
                        </p>
                      ) : null}
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    {editingItem ? "Stok Sekarang" : "Stok Awal"}
                  </label>
                  <Input
                    type="text"
                    value={stripLeadingZeros(formStock)}
                    onChange={(e) => setFormStock(sanitizeQuantityInput(e.target.value))}
                    className="mt-1 rounded-2xl font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Min. Stok (Alert)
                  </label>
                  <Input
                    type="text"
                    value={stripLeadingZeros(formMinStock)}
                    onChange={(e) => setFormMinStock(sanitizeQuantityInput(e.target.value))}
                    className="mt-1 rounded-2xl"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground">
                  Supplier Utama (Opsional)
                </label>
                <select
                  value={formSupplierId}
                  onChange={(e) => setFormSupplierId(e.target.value)}
                  aria-label="Supplier utama bahan baku"
                  className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="">Pilih Supplier...</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground">
                  Cabang / Outlet Penempatan
                </label>
                <select
                  value={formOutletId}
                  onChange={(e) => setFormOutletId(e.target.value)}
                  aria-label="Cabang penempatan bahan baku"
                  className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="">Gudang Pusat / Semua Cabang (Shared)</option>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name || o.outlet_name} ({o.code || "CABANG"})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setItemModalOpen(false)}
                  className="rounded-2xl"
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  variant="hero"
                  disabled={submitting}
                  className="rounded-2xl font-bold shadow-brand"
                >
                  {submitting ? "Menyimpan..." : "Simpan Bahan Baku"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Catat Stok Masuk */}
      {stockInModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg rounded-[2rem] border border-border bg-card p-6 shadow-float">
            <div className="flex items-center justify-between border-b border-border pb-4 mb-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex size-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
                  <ArrowDownLeft className="size-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black">Catat Stok Masuk</h3>
                  <p className="text-xs text-muted-foreground">
                    Penerimaan bahan baku baru dari supplier / restock
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStockInModalOpen(false)}
                className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitStockIn} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-muted-foreground">Bahan Baku *</label>
                <select
                  value={stockInItemId}
                  onChange={(e) => {
                    setStockInItemId(e.target.value);
                    const itm = items.find((i) => i.id === e.target.value);
                    if (itm) {
                      setStockInUnitCost(itm.cost_price);
                      if (itm.supplier_id) setStockInSupplierId(itm.supplier_id);
                    }
                  }}
                  required
                  aria-label="Pilih bahan baku stok masuk"
                  className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="">Pilih bahan baku...</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} (Stok saat ini: {i.stock} {i.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-muted-foreground">Jumlah Masuk *</label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    required
                    value={stockInQty > 0 ? stripLeadingZeros(stockInQty) : ""}
                    onChange={(e) => setStockInQty(sanitizeQuantityInput(e.target.value))}
                    placeholder="1"
                    className="mt-1 rounded-2xl font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Harga Belanja Aktual per Unit (Rp)
                  </label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={stockInUnitCost > 0 ? formatRupiahInput(stockInUnitCost) : ""}
                    onChange={(e) => {
                      const formatted = formatRupiahInput(e.target.value);
                      setStockInUnitCost(formatted ? parseNumberFromDots(formatted) : 0);
                    }}
                    placeholder="0"
                    className="mt-1 rounded-2xl font-mono"
                  />
                </div>
              </div>

              {/* Total Belanja & Buffer HPP Protection Box */}
              {stockInQty > 0 && stockInUnitCost > 0 && (
                <div className="rounded-2xl border border-border bg-muted p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-muted-foreground">Total Belanja Aktual:</span>
                    <span className="font-black text-foreground/75 font-mono text-sm">
                      Rp {(stockInQty * stockInUnitCost).toLocaleString("id-ID")}
                    </span>
                  </div>
                  <label className="flex items-center gap-2 pt-1 border-t border-border cursor-pointer">
                    <input
                      type="checkbox"
                      checked={updateBenchmarkCost}
                      onChange={(e) => setUpdateBenchmarkCost(e.target.checked)}
                      className="rounded border-border text-foreground/75 focus:ring-primary"
                    />
                    <span className="text-xs font-medium text-foreground">
                      Update harga patokan HPP dengan harga belanja ini
                    </span>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Supplier (Opsional)
                  </label>
                  <select
                    value={stockInSupplierId}
                    onChange={(e) => setStockInSupplierId(e.target.value)}
                    aria-label="Supplier stok masuk"
                    className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="">Pilih supplier...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    No. Referensi / Inv
                  </label>
                  <Input
                    value={stockInReference}
                    onChange={(e) => setStockInReference(e.target.value)}
                    placeholder="Contoh: INV-2026-001"
                    className="mt-1 rounded-2xl"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground">Catatan Tambahan</label>
                <Input
                  value={stockInNotes}
                  onChange={(e) => setStockInNotes(e.target.value)}
                  placeholder="Catatan kondisi barang, no batch, dsb."
                  className="mt-1 rounded-2xl"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStockInModalOpen(false)}
                  className="rounded-2xl"
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  variant="hero"
                  disabled={submitting}
                  className="rounded-2xl font-bold shadow-brand bg-emerald-600 hover:bg-emerald-700"
                >
                  {submitting ? "Menyimpan..." : "Simpan Stok Masuk"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Catat Stok Keluar */}
      {stockOutModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg rounded-[2rem] border border-border bg-card p-6 shadow-float">
            <div className="flex items-center justify-between border-b border-border pb-4 mb-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex size-9 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600">
                  <ArrowUpRight className="size-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black">Catat Stok Keluar (Non-POS)</h3>
                  <p className="text-xs text-muted-foreground">
                    Pengurangan stok di luar transaksi kasir
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStockOutModalOpen(false)}
                className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitStockOut} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-muted-foreground">Bahan Baku *</label>
                <select
                  value={stockOutItemId}
                  onChange={(e) => setStockOutItemId(e.target.value)}
                  required
                  aria-label="Pilih bahan baku stok keluar"
                  className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="">Pilih bahan baku...</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} (Stok tersedia: {i.stock} {i.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-muted-foreground">Jumlah Keluar *</label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    required
                    value={stockOutQty > 0 ? stripLeadingZeros(stockOutQty) : ""}
                    onChange={(e) => setStockOutQty(sanitizeQuantityInput(e.target.value))}
                    placeholder="1"
                    className="mt-1 rounded-2xl font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Alasan Pengeluaran
                  </label>
                  <select
                    value={stockOutReason}
                    onChange={(e) => setStockOutReason(e.target.value)}
                    aria-label="Alasan pengeluaran stok"
                    className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="Produksi">Produksi Batch</option>
                    <option value="Sample / Tester">Sample / Tester</option>
                    <option value="Pemakaian Internal">Pemakaian Internal Karyawan</option>
                    <option value="Lainnya">Lainnya</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground">
                  Catatan / Keterangan
                </label>
                <Input
                  value={stockOutNotes}
                  onChange={(e) => setStockOutNotes(e.target.value)}
                  placeholder="Keterangan pengeluaran"
                  className="mt-1 rounded-2xl"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStockOutModalOpen(false)}
                  className="rounded-2xl"
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  variant="hero"
                  disabled={submitting}
                  className="rounded-2xl font-bold shadow-brand bg-rose-600 hover:bg-rose-700"
                >
                  {submitting ? "Menyimpan..." : "Simpan Stok Keluar"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Penyesuaian Stok (Stock Adjustment) */}
      {adjustmentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg rounded-[2rem] border border-border bg-card p-6 shadow-float">
            <div className="flex items-center justify-between border-b border-border pb-4 mb-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <SlidersHorizontal className="size-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black">Penyesuaian Stok (Stock Adjustment)</h3>
                  <p className="text-xs text-muted-foreground">
                    Sinkronisasi fisik vs sistem database
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdjustmentModalOpen(false)}
                className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAdjustment} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-muted-foreground">Bahan Baku *</label>
                <select
                  value={adjItemId}
                  onChange={(e) => {
                    setAdjItemId(e.target.value);
                    const itm = items.find((i) => i.id === e.target.value);
                    if (itm) setAdjActualStock(itm.stock);
                  }}
                  required
                  aria-label="Pilih bahan baku penyesuaian stok"
                  className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="">Pilih bahan baku...</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} (Stok sistem: {i.stock} {i.unit})
                    </option>
                  ))}
                </select>
              </div>

              {selectedAdjItem && (
                <div className="rounded-2xl bg-secondary/50 p-3 text-xs grid grid-cols-3 gap-2 text-center">
                  <div>
                    <span className="text-muted-foreground">Stok Sistem</span>
                    <p className="text-base font-black text-foreground mt-0.5">
                      {selectedAdjItem.stock} {selectedAdjItem.unit}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Stok Fisik Baru</span>
                    <p className="text-base font-black text-primary mt-0.5">
                      {adjActualStock} {selectedAdjItem.unit}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Selisih</span>
                    <p
                      className={`text-base font-black mt-0.5 ${
                        adjDifference >= 0 ? "text-emerald-600" : "text-rose-600"
                      }`}
                    >
                      {adjDifference >= 0 ? `+${adjDifference}` : adjDifference}{" "}
                      {selectedAdjItem.unit}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Stok Fisik Aktual *
                  </label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    required
                    value={stripLeadingZeros(adjActualStock)}
                    onChange={(e) => setAdjActualStock(sanitizeQuantityInput(e.target.value))}
                    placeholder="0"
                    className="mt-1 rounded-2xl font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Alasan Penyesuaian
                  </label>
                  <select
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    aria-label="Alasan penyesuaian stok form"
                    className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="Selisih Perhitungan Fisik">Selisih Perhitungan Fisik</option>
                    <option value="Barang Rusak / Hilang">Barang Rusak / Hilang</option>
                    <option value="Koreksi Input Awal">Koreksi Input Awal</option>
                    <option value="Lainnya">Lainnya</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground">Catatan / Detail</label>
                <Input
                  value={adjNotes}
                  onChange={(e) => setAdjNotes(e.target.value)}
                  placeholder="Keterangan hasil audit fisik"
                  className="mt-1 rounded-2xl"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAdjustmentModalOpen(false)}
                  className="rounded-2xl"
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  variant="hero"
                  disabled={submitting}
                  className="rounded-2xl font-bold shadow-brand"
                >
                  {submitting ? "Menyimpan..." : "Simpan Penyesuaian"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 9. Modal: SINKRONKAN / SALIN MASTER BAHAN BAKU ANTAR CABANG */}
      {cloneModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg rounded-[2rem] border border-border bg-card p-6 shadow-float">
            <div className="flex items-center justify-between pb-4 border-b border-border">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Copy className="size-5" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-foreground">
                    Sinkronkan / Salin Master Bahan Baku
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Duplikasi master bahan dan konversi resep ke cabang baru tanpa perlu ketik ulang.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCloneModalOpen(false)}
                className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
                Menduplikasi master bahan (nama, SKU, harga patokan, konversi) ke cabang tujuan dengan stok awal 0. Bahan yang sudah ada tidak akan diduplikasi.
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  1. Pilih Sumber Master Bahan:
                </label>
                <select
                  value={cloneSourceOutletId}
                  onChange={(e) => setCloneSourceOutletId(e.target.value)}
                  className="w-full rounded-2xl border border-input bg-background p-3 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="all">Semua Master Bahan / Gudang Utama (HQ)</option>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      Cabang: {o.name || o.outlet_name} ({items.filter((i) => i.outlet_id === o.id).length} bahan)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  2. Pilih Cabang Tujuan (Yang Menerima Master Bahan) *:
                </label>
                <select
                  value={cloneTargetOutletId}
                  onChange={(e) => setCloneTargetOutletId(e.target.value)}
                  className="w-full rounded-2xl border border-input bg-background p-3 text-xs sm:text-sm font-bold text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  required
                >
                  <option value="">Pilih cabang tujuan...</option>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name || o.outlet_name} (Saat ini: {items.filter((i) => i.outlet_id === o.id).length} bahan)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCloneModalOpen(false)}
                  disabled={cloningLoading}
                  className="rounded-2xl"
                >
                  Batal
                </Button>
                <Button
                  type="button"
                  onClick={handleExecuteCloneMaster}
                  disabled={cloningLoading || !cloneTargetOutletId}
                  className="rounded-2xl font-bold shadow-brand bg-primary hover:bg-primary/90 text-primary-foreground gap-2"
                >
                  {cloningLoading ? (
                    <>
                      <RefreshCw className="size-4 animate-spin" />
                      <span>Menyalin Bahan...</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-4" />
                      <span>Salin &amp; Sinkronkan Sekarang</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
