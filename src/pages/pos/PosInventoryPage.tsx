import { useState, useEffect, useMemo, useCallback } from "react";
import { useTranslation } from "@/lib/i18n";
import {
  Boxes,
  Search,
  Plus,
  ArrowRightLeft,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Layers,
  Store,
  RefreshCw,
  Activity,
  ShoppingCart,
  Trash2,
  ArrowDownLeft,
  Pencil,
  Save,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  createNotificationScopeId,
  createNotificationSeenId,
  isNotificationUnread,
  markNotificationsSeen,
} from "@/lib/notification-state";
import { supabase } from "@/integrations/supabase/client";
import { resolveActiveBusinessId } from "@/services/menu.service";
import { resolveActiveStaffOutlet } from "@/services/outlet.service";
import { computeStockYieldEquivalent } from "@/lib/inventory-yield-display";
import {
  convertStockRequestQuantityToBase,
  describeStockRequestConversion,
  hasWarehousePackConversion,
  resolveDefaultStockRequestUnit,
} from "@/lib/stock-request-unit";
import { pushEvents } from "@/services/push-notifications.service";
import {
  getInventoryItems,
  getStockMovements,
  getWasteRecords,
  type StockMovementRecord,
  type WasteRecordDetail,
} from "@/services/inventory.service";
import {
  cancelStockRequest,
  createStockRequests,
  isStockRequestTableMissingError,
  listStockRequestsForOutlet,
  resolveStockRequestOutletId,
  STOCK_REQUEST_STATUS_LABEL,
  updateStockRequest,
  type StockRequestStatus,
  type StockRequestWithOutlet,
} from "@/services/stock-requests.service";
import {
  canEditStockRequestStatus,
  normalizeStockRequestUnit,
  STOCK_REQUEST_UNIT_OPTIONS,
  validateStockRequestEdit,
  type StockRequestEditItem,
} from "@/lib/stock-request-edit";
import { isLikelyNetworkError } from "@/lib/network-errors";
import { isOnline } from "@/services/offline-sync.service";
import { queueOfflineStockRequest } from "@/services/offline-sync-operations";
import { LIST_REFRESH_INTERVAL_MS } from "@/lib/egress-budget";
import { readPersistentQueryCache } from "@/lib/persistent-query-cache";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";
import { PosWasteReport } from "@/pages/pos/PosWasteReport";

interface OutletInventoryItem {
  id: string;
  name: string;
  category: string;
  unit: string;
  stock: number;
  minimum_stock: number;
  status: "aman" | "menipis" | "kritis";
  yield_per_unit?: number | null;
  yield_unit?: string | null;
}

/** Permintaan stok kini baris Supabase: lihat services/stock-requests.service.ts. */
type StockRequest = StockRequestWithOutlet;

/** Badge status permintaan: hijau brand untuk maju, abu untuk ditolak/batal. */
function stockRequestBadgeClass(status: StockRequestStatus): string {
  if (status === "rejected" || status === "cancelled") {
    return "bg-muted text-muted-foreground border-border";
  }
  if (status === "completed" || status === "approved" || status === "sent") {
    return "bg-success-soft text-success border-success/30";
  }
  return "bg-primary/10 text-primary border-primary/30";
}

export function PosInventoryPage({ notificationUserId }: { notificationUserId: string }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<OutletInventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [outletName, setOutletName] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("kebabschoicepos_active_outlet");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.name) return String(parsed.name);
        }
      } catch {}
    }
    return "Cabang Aktif";
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [activeTab, setActiveTab] = useState<"inventory" | "requests" | "waste">("inventory");
  const [wasteReports, setWasteReports] = useState<WasteRecordDetail[]>([]);
  const [seenVersion, setSeenVersion] = useState(0);

  // Stock Request Modal & State
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);

  const [requests, setRequests] = useState<StockRequest[]>([]);
  const [selectedItemId, setSelectedItemId] = useState("");
  const [requestQty, setRequestQty] = useState("");
  const [requestUnit, setRequestUnit] = useState<string>("");
  const [requestNotes, setRequestNotes] = useState("");
  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedItemId) || null,
    [items, selectedItemId],
  );
  /** v2.0.149: pilih bahan → Satuan Permintaan otomatis satuan kemasan gudang
   * (yield_unit / purchase_unit) bila ada konversi > 1, selain itu satuan dasar. */
  const selectRequestItem = useCallback(
    (itemId: string) => {
      setSelectedItemId(itemId);
      const found = items.find((i) => i.id === itemId);
      setRequestUnit(found ? resolveDefaultStockRequestUnit(found) : "");
    },
    [items],
  );

  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [activeBusinessId, setActiveBusinessId] = useState<string>("");
  const [activeOutletId, setActiveOutletId] = useState<string>("");
  const [submittingRequest, setSubmittingRequest] = useState(false);
  /** Semua permintaan berstatus pending bisa dibatalkan kasir sebelum HQ menjawab. */
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  /** v2.0.133 (Fitur E): edit permintaan pending (multi-item) tanpa menolak dulu. */
  const [editTarget, setEditTarget] = useState<StockRequest | null>(null);
  const [editItems, setEditItems] = useState<StockRequestEditItem[]>([]);
  const [editNotes, setEditNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  /**
   * Riwayat permintaan stok dibaca LANGSUNG dari Supabase (bukan localStorage),
   * sehingga status Menunggu Respon HQ -> Disetujui/Dikirim/Selesai/Ditolak
   * selalu sama di tablet dan di HQ.
   */
  const loadStockRequests = useCallback(
    async (businessId?: string, outletId?: string) => {
      const bid =
        businessId || activeBusinessId || (await resolveActiveBusinessId().catch(() => ""));
      if (!bid) {
        setRequests([]);
        setRequestsError("Bisnis aktif belum terdeteksi");
        return;
      }
      setRequestsLoading(true);
      try {
        const resolvedOutletId =
          outletId || activeOutletId || (await resolveStockRequestOutletId({ businessId: bid }));
        if (resolvedOutletId && resolvedOutletId !== activeOutletId) {
          setActiveOutletId(resolvedOutletId);
        }
        setRequests(
          await listStockRequestsForOutlet({ businessId: bid, outletId: resolvedOutletId }),
        );
        setRequestsError(null);
      } catch (err: any) {
        const message = String(err?.message || "");
        setRequests([]);
        setRequestsError(
          isStockRequestTableMissingError(message)
            ? "Tabel permintaan stok belum dibuat di Supabase — jalankan migrasi outlet_stock_requests."
            : message || "Gagal memuat riwayat permintaan",
        );
      } finally {
        setRequestsLoading(false);
      }
    },
    [activeBusinessId, activeOutletId],
  );

  useEffect(() => {
    loadInventory();
    void loadStockRequests();
    // 60 detik + skip saat layar mati (rilis 2.0.48); event `stock-requests:updated`
    // tetap memberi pembaruan instan setelah aksi kasir/HQ.
    const requestRefreshTimer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void loadStockRequests();
    }, LIST_REFRESH_INTERVAL_MS);

    const handleInvUpdate = () => {
      loadInventory();
    };
    const handleRequestsUpdate = () => {
      void loadStockRequests();
    };
    const handleOutletChanged = (e: any) => {
      if (e?.detail?.outletName) {
        setOutletName(String(e.detail.outletName));
      }
      if (e?.detail?.outletId) {
        setActiveOutletId(String(e.detail.outletId));
        void loadStockRequests(undefined, String(e.detail.outletId));
      }
      loadInventory();
    };
    window.addEventListener("inventory:updated", handleInvUpdate);
    window.addEventListener("stock-requests:updated", handleRequestsUpdate);
    window.addEventListener("outlet:changed", handleOutletChanged);
    return () => {
      window.clearInterval(requestRefreshTimer);
      window.removeEventListener("inventory:updated", handleInvUpdate);
      window.removeEventListener("stock-requests:updated", handleRequestsUpdate);
      window.removeEventListener("outlet:changed", handleOutletChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeTab !== "requests") return;
    return listenForPushDataUpdated(() => void loadStockRequests());
  }, [activeTab, loadStockRequests]);

  async function loadInventory() {
    try {
      // 1. Resolve authoritative staff outlet
      const [staffOutlet, resolvedBusinessId] = await Promise.all([
        resolveActiveStaffOutlet(),
        resolveActiveBusinessId().catch(() => ""),
      ]);
      const cacheKey = resolvedBusinessId ? `inv-items:${resolvedBusinessId}` : "";
      const hasWarmCache = Boolean(cacheKey && readPersistentQueryCache(cacheKey));
      if (!hasWarmCache) setLoading(true);
      if (staffOutlet?.outletName) {
        setOutletName(staffOutlet.outletName);
      }
      if (staffOutlet?.outletId) setActiveOutletId(staffOutlet.outletId);
      if (resolvedBusinessId) setActiveBusinessId(resolvedBusinessId);
      if (resolvedBusinessId && !requests.length) {
        await loadStockRequests(resolvedBusinessId, staffOutlet?.outletId || undefined);
      }

      // 2. Fetch authoritative items using getInventoryItems() (serverless admin + multi-business fallback)
      const allItems = await getInventoryItems();
      const filtered = allItems.filter((item) => {
        if (
          !staffOutlet?.outletId ||
          staffOutlet.outletId === "default" ||
          staffOutlet.outletId === "all"
        ) {
          return true;
        }
        return !item.outlet_id || item.outlet_id === staffOutlet.outletId;
      });

      const mapped: OutletInventoryItem[] = filtered.map((row) => {
        const stock = Number(row.stock) || 0;
        const min = Number(row.minimum_stock) || 10;
        let status: "aman" | "menipis" | "kritis" = "aman";
        if (stock <= min / 2) status = "kritis";
        else if (stock <= min) status = "menipis";

        return {
          id: row.id,
          name: row.name,
          category: row.category || "Bahan Baku",
          unit: row.unit || "unit",
          stock,
          minimum_stock: min,
          status,
          yield_per_unit: (row as any).yield_per_unit,
          yield_unit: (row as any).yield_unit,
        };
      });
      setItems(mapped);

      // 3. Fetch movements for branch daily mutations summary
      const outletForMovs =
        staffOutlet?.outletId && staffOutlet.outletId !== "default" && staffOutlet.outletId !== "all"
          ? staffOutlet.outletId
          : undefined;
      const movs = await getStockMovements(undefined, undefined, outletForMovs).catch(
        () => [] as StockMovementRecord[],
      );
      setMovements(movs);
    } catch (e) {
      console.error("Failed to load inventory:", e);
    } finally {
      setLoading(false);
    }
  }

  const [movements, setMovements] = useState<StockMovementRecord[]>([]);

  // Daily mutations summary for POS
  const todayMutations = useMemo(() => {
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    const todayMovs = movements.filter((m) => {
      const mDate = (m.created_at || "").slice(0, 10);
      return mDate === todayStr;
    });

    const map = new Map<
      string,
      {
        itemName: string;
        unit: string;
        yield_per_unit?: number | null;
        yield_unit?: string | null;
        posSale: number;
        waste: number;
        stockIn: number;
      }
    >();

    for (const m of todayMovs) {
      const itm = items.find((i) => i.id === m.inventory_item_id);
      const name = m.item_name || itm?.name || "Bahan Baku";
      const unit = itm?.unit || "unit";
      if (!map.has(name)) {
        map.set(name, {
          itemName: name,
          unit,
          yield_per_unit: itm?.yield_per_unit,
          yield_unit: itm?.yield_unit,
          posSale: 0,
          waste: 0,
          stockIn: 0,
        });
      }
      const entry = map.get(name)!;
      const mType = (m.movement_type as string) || (m as any).type || "";
      const qty = Math.abs(Number(m.quantity) || 0);
      if (mType === "pos_sale" || mType === "stock_out") entry.posSale += qty;
      else if (mType === "waste") entry.waste += qty;
      else if (mType === "stock_in") entry.stockIn += qty;
    }

    return Array.from(map.values()).filter((e) => e.posSale > 0 || e.waste > 0 || e.stockIn > 0);
  }, [movements, items]);

  // Categories
  const categories = useMemo(() => {
    const set = new Set<string>();
    items.forEach((item) => set.add(item.category));
    return ["all", ...Array.from(set)];
  }, [items]);

  // Filtered items
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const matchCat = selectedCategory === "all" || item.category === selectedCategory;
      const matchSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
      return matchCat && matchSearch;
    });
  }, [items, selectedCategory, searchQuery]);

  const criticalItems = useMemo(() => items.filter((item) => item.status === "kritis"), [items]);
  const notificationScopeId = createNotificationScopeId(
    activeBusinessId,
    activeOutletId,
    notificationUserId,
  );
  const hasUnreadRequests = useMemo(() => {
    return requests.some((request) => {
      if (!["approved", "sent", "completed", "rejected"].includes(request.status)) return false;
      return isNotificationUnread(
        createNotificationSeenId("stock-transfer", notificationScopeId, request.id),
        request.updated_at || request.requested_at,
      );
    });
  }, [requests, notificationScopeId, seenVersion]);
  const hasUnreadWaste = useMemo(
    () =>
      wasteReports.some(
        (report) =>
          ["approved", "rejected"].includes(report.status || "") &&
          isNotificationUnread(
            createNotificationSeenId("waste", notificationScopeId, report.id),
            report.updated_at || report.created_at,
          ),
      ),
    [wasteReports, notificationScopeId, seenVersion],
  );

  useEffect(() => {
    if (activeTab !== "requests" || requests.length === 0) return;
    const seenEntries = requests
      .filter((request) =>
        ["approved", "sent", "completed", "rejected"].includes(request.status) &&
        isNotificationUnread(
          createNotificationSeenId("stock-transfer", notificationScopeId, request.id),
          request.updated_at || request.requested_at,
        ),
      )
      .map((request) => ({
        id: createNotificationSeenId("stock-transfer", notificationScopeId, request.id),
        latestServerTimestampMs: request.updated_at || request.requested_at,
      }));
    if (seenEntries.length === 0) return;
    markNotificationsSeen(seenEntries);
    window.dispatchEvent(new CustomEvent("stock-requests:seen"));
    setSeenVersion((version) => version + 1);
  }, [activeTab, requests, notificationScopeId]);

  useEffect(() => {
    if (!activeBusinessId) return;
    const refreshWaste = () =>
      void getWasteRecords(activeBusinessId)
        .then(setWasteReports)
        .catch(() => {});
    refreshWaste();
    const stopPushRefresh = listenForPushDataUpdated(refreshWaste);
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      refreshWaste();
    }, LIST_REFRESH_INTERVAL_MS);
    window.addEventListener("waste:updated", refreshWaste);
    return () => {
      window.clearInterval(timer);
      stopPushRefresh();
      window.removeEventListener("waste:updated", refreshWaste);
    };
  }, [activeBusinessId]);

  useEffect(() => {
    if (activeTab !== "waste" || wasteReports.length === 0 || !activeBusinessId) return;
    const seenEntries = wasteReports
      .filter((report) =>
        ["approved", "rejected"].includes(report.status || "") &&
        isNotificationUnread(
          createNotificationSeenId("waste", notificationScopeId, report.id),
          report.updated_at || report.created_at,
        ),
      )
      .map((report) => ({
        id: createNotificationSeenId("waste", notificationScopeId, report.id),
        latestServerTimestampMs: report.updated_at || report.created_at,
      }));
    if (seenEntries.length === 0) return;
    markNotificationsSeen(seenEntries);
    setSeenVersion((version) => version + 1);
  }, [activeTab, wasteReports, notificationScopeId]);

  // Handle Submit Stock Request — tulis langsung ke Supabase (bukan localStorage).
  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const item = items.find((i) => i.id === selectedItemId);
    if (!item) {
      toast.error("Pilih bahan yang ingin diminta");
      return;
    }

    const qty = Number(requestQty);
    if (!qty || qty <= 0) {
      toast.error("Jumlah permintaan harus lebih dari 0");
      return;
    }

    setSubmittingRequest(true);
    try {
      const businessId = await resolveActiveBusinessId();
      const outletId = await resolveStockRequestOutletId({
        businessId,
        outletId: activeOutletId,
      });
      if (!outletId) {
        toast.error("Cabang aktif belum terdeteksi", {
          description: "Pilih cabang di POS lalu kirim ulang permintaan.",
        });
        return;
      }

      const clientRequestId = `sr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const effectiveUnit = normalizeStockRequestUnit(
        requestUnit || resolveDefaultStockRequestUnit(item),
      );
      const conversionInfo = describeStockRequestConversion({
        item,
        requestQty: qty,
        requestUnit: effectiveUnit,
      });
      const baseConversion = convertStockRequestQuantityToBase({
        item,
        requestQty: qty,
        requestUnit: effectiveUnit,
      });
      const requestItems = [
        {
          inventory_item_id: item.id,
          item_name: item.name,
          qty,
          unit: effectiveUnit,
          base_qty: baseConversion.quantity,
          base_unit: baseConversion.unit,
          notes: [
            requestNotes.trim() || "Permintaan restock reguler kasir",
            conversionInfo && conversionInfo.baseQuantity !== qty
              ? `Konversi: ${conversionInfo.label}`
              : null,
            baseConversion.quantity !== qty
              ? `Stok dasar: ${baseConversion.label}`
              : null,
          ]
            .filter(Boolean)
            .join(" | "),
          urgency: (item.status === "kritis" ? "urgent" : "normal") as "normal" | "urgent",
        },
      ];

      const queueOffline = async () => {
        await queueOfflineStockRequest({
          idempotency_key: clientRequestId,
          business_id: businessId,
          outlet_id: outletId,
          payload: {
            rows: requestItems.map((row) => ({
              ...row,
              business_id: businessId,
              outlet_id: outletId,
              status: "pending",
              requested_by_name: outletName,
              requested_at: new Date().toISOString(),
              client_request_id: clientRequestId,
            })),
          },
        });
      };

      if (!isOnline()) {
        await queueOffline();
        toast.success("Permintaan stok dalam antrean (Menunggu Sync)", {
          description: `${item.name} (${qty} ${effectiveUnit}) akan terkirim saat online.`,
        });
      } else {
        try {
          await createStockRequests({
            businessId,
            outletId,
            requestedByName: outletName,
            clientRequestId,
            items: requestItems,
          });
          toast.success("Permintaan stok terkirim ke HQ", {
            description: `${item.name} (${qty} ${effectiveUnit})`,
          });
          // Push Notification Native ke HQ (fire-and-forget, tidak memblokir kasir).
          pushEvents.stockRequestCreated({
            businessId,
            outletId,
            outletName,
            itemName: item.name,
            qty,
            unit: effectiveUnit,
            entityId: clientRequestId,
          });
        } catch (reqErr: any) {
          if (isLikelyNetworkError(reqErr)) {
            await queueOffline();
            toast.success("Permintaan stok dalam antrean (Menunggu Sync)", {
              description: `${item.name} (${qty} ${item.unit}) akan terkirim saat online.`,
            });
          } else {
            throw reqErr;
          }
        }
      }

      setActiveBusinessId(businessId);
      setActiveOutletId(outletId);
      setIsRequestModalOpen(false);
      setSelectedItemId("");
      setRequestQty("");
      setRequestUnit("");
      setRequestNotes("");

      await loadStockRequests(businessId, outletId);
    } catch (err: any) {
      toast.error("Gagal mengirim permintaan stok", {
        description: isStockRequestTableMissingError(String(err?.message || ""))
          ? "Tabel permintaan stok belum dibuat di Supabase (migrasi outlet_stock_requests)."
          : err?.message,
      });
    } finally {
      setSubmittingRequest(false);
    }
  };

  const openEditRequest = (req: StockRequest) => {
    if (!canEditStockRequestStatus(req.status)) return;
    setEditTarget(req);
    setEditItems([
      {
        id: req.id,
        inventory_item_id: req.inventory_item_id || null,
        item_name: req.item_name,
        qty: Number(req.qty) || 0,
        unit: normalizeStockRequestUnit(req.unit),
        notes: req.notes || "",
        urgency: req.urgency || "normal",
      },
    ]);
    setEditNotes(req.notes || "");
  };

  const closeEditRequest = () => {
    if (savingEdit) return;
    setEditTarget(null);
    setEditItems([]);
    setEditNotes("");
  };

  const patchEditItem = (index: number, patch: Partial<StockRequestEditItem>) => {
    setEditItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  };

  const addEditItem = () => {
    setEditItems((prev) => [
      ...prev,
      { item_name: "", qty: 1, unit: "pcs", notes: editNotes, urgency: "normal" },
    ]);
  };

  const removeEditItem = (index: number) => {
    setEditItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveEditRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const normalizedItems = editItems.map((it) => ({
      ...it,
      notes: it.notes?.trim() ? it.notes.trim() : editNotes.trim() || null,
    }));
    const validation = validateStockRequestEdit(normalizedItems);
    if (!validation.valid) {
      toast.error(validation.reason || "Permintaan tidak valid");
      return;
    }
    setSavingEdit(true);
    try {
      const businessId = editTarget.business_id || activeBusinessId || (await resolveActiveBusinessId());
      for (const item of validation.items) {
        if (item.id) {
          // Update baris yang sudah ada (permintaan yang sama, bukan membuat baru).
          await updateStockRequest({
            id: item.id,
            businessId,
            itemName: item.item_name,
            inventoryItemId: item.inventory_item_id ?? null,
            qty: item.qty,
            unit: item.unit,
            notes: item.notes ?? (editNotes.trim() || null),
            urgency: item.urgency === "urgent" ? "urgent" : "normal",
          });
        } else {
          // Item tambahan baru pada permintaan yang sama → baris baru berstatus pending.
          await createStockRequests({
            businessId,
            outletId: editTarget.outlet_id,
            requestedByName: editTarget.requested_by_name || outletName,
            clientRequestId: `${editTarget.id}_add_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            items: [
              {
                item_name: item.item_name,
                qty: item.qty,
                unit: item.unit,
                notes: item.notes ?? (editNotes.trim() || null),
                urgency: item.urgency === "urgent" ? "urgent" : "normal",
              },
            ],
          });
        }
      }
      toast.success("Perubahan permintaan stok tersimpan");
      const target = editTarget;
      setSavingEdit(false);
      setEditTarget(null);
      setEditItems([]);
      setEditNotes("");
      await loadStockRequests(target.business_id, target.outlet_id);
    } catch (err: any) {
      toast.error("Gagal menyimpan perubahan permintaan", { description: err?.message });
      setSavingEdit(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const cancelRequest = async (request: StockRequestWithOutlet) => {
    if (request.status !== "pending") return;
    setCancellingId(request.id);
    try {
      await cancelStockRequest({ id: request.id, businessId: request.business_id });
      toast.success("Permintaan stok dibatalkan");
      await loadStockRequests(request.business_id, request.outlet_id);
    } catch (err: any) {
      toast.error("Gagal membatalkan permintaan", { description: err?.message });
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="space-y-3 w-full max-w-none pb-6">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Boxes className="size-4.5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black tracking-tight text-foreground truncate">
              {t("pos_inv.page_title", "Inventory & Stok Outlet (POS)")}
            </h1>
            <p className="text-xs text-muted-foreground flex items-center gap-1.5 truncate">
              <Store className="size-3.5 text-primary shrink-0" />
              <span>
                {t("shift.branch_label", "Cabang")}:{" "}
                <span className="font-bold text-foreground">{outletName}</span> ·{" "}
                {t("pos_inv.monitoring_sub", "Monitoring sisa stok real-time")}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={loadInventory}
            className="h-8 rounded-xl font-bold gap-1.5 text-xs"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("pos_inv.refresh_btn", "Refresh Stok")}
          </Button>

          <Button
            onClick={() => {
              setSelectedItemId("");
              setRequestUnit("");
              setIsRequestModalOpen(true);
            }}
            size="sm"
            className="h-8 rounded-xl font-bold gap-1.5 text-xs shadow-brand"
          >
            <ArrowRightLeft className="size-3.5" />
            {t("pos_inv.request_hq_btn", "Minta Stok ke HQ")}
          </Button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Bagian persediaan POS"
        className="flex gap-2 rounded-2xl border border-border bg-card p-1.5 shadow-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "inventory"}
          onClick={() => setActiveTab("inventory")}
          className={`min-h-9 flex-1 rounded-xl px-3 text-xs font-black transition-colors ${activeTab === "inventory" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
        >
          Persediaan Stok
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "requests"}
          onClick={() => setActiveTab("requests")}
          className={`relative min-h-9 flex-1 rounded-xl px-3 text-xs font-black transition-colors ${activeTab === "requests" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
        >
          Permintaan Stok ke HQ
          {hasUnreadRequests && (
            <span
              aria-label="Update belum dilihat"
              className="absolute right-2 top-1.5 size-2 rounded-full bg-red-500"
            />
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "waste"}
          onClick={() => setActiveTab("waste")}
          className={`relative min-h-9 flex-1 rounded-xl px-3 text-xs font-black transition-colors ${activeTab === "waste" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
        >
          Laporan Waste
          {hasUnreadWaste && (
            <span
              aria-label="Update waste belum dilihat"
              className="absolute right-2 top-1.5 size-2 rounded-full bg-[var(--brand-primary)]"
            />
          )}
        </button>
      </div>

      {activeTab === "inventory" ? (
        <div className="space-y-3">
          {criticalItems.length > 0 && (
            <div className="flex flex-col gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <AlertTriangle className="size-4 shrink-0 text-destructive" />
                <p className="min-w-0 font-bold text-foreground">
                  {criticalItems.length} bahan kritis:{" "}
                  {criticalItems
                    .slice(0, 3)
                    .map((item) => item.name)
                    .join(", ")}
                  {criticalItems.length > 3 ? ` +${criticalItems.length - 3}` : ""}
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  selectRequestItem(criticalItems[0]!.id);
                  setIsRequestModalOpen(true);
                }}
                className="h-8 shrink-0 rounded-xl text-xs font-bold"
              >
                Minta Sekarang
              </Button>
            </div>
          )}

          {/* Ringkasan Mutasi Hari Ini di POS Cabang */}
          {todayMutations.length > 0 && (
            <div className="rounded-[1.5rem] border border-border bg-card/85 p-4 shadow-soft space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-black text-foreground">
                <Activity className="size-3.5 text-primary" />
                <span>Ringkasan Mutasi Bahan Hari Ini (Cabang {outletName})</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {todayMutations.map((m, idx) => {
                  const yieldEq = computeStockYieldEquivalent({
                    stock: m.posSale,
                    unit: m.unit,
                    yield_per_unit: m.yield_per_unit,
                    yield_unit: m.yield_unit,
                  });
                  const hasYield = Boolean(yieldEq);
                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-border bg-background/80 p-2.5 text-xs space-y-1"
                    >
                      <p className="font-bold text-foreground truncate">{m.itemName}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        {m.posSale > 0 && (
                          <span className="text-primary font-bold">
                            Terjual: -{m.posSale.toFixed(2)} {m.unit}
                            {hasYield &&
                              yieldEq &&
                              ` (-${Number(yieldEq.quantity).toLocaleString("id-ID")} ${yieldEq.unit})`}
                          </span>
                        )}
                        {m.stockIn > 0 && (
                          <span className="text-emerald-600 font-bold">
                            +Restock: {m.stockIn.toFixed(2)} {m.unit}
                          </span>
                        )}
                        {m.waste > 0 && (
                          <span className="text-rose-600 font-bold">
                            Rusak: -{m.waste.toFixed(2)} {m.unit}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Filter and Search Bar */}
          <div className="flex flex-col sm:flex-row gap-2.5 items-center justify-between">
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("pos_inv.search_placeholder", "Cari bahan / kemasan / saus...")}
                className="h-9 pl-9 rounded-xl text-xs"
              />
            </div>

            {/* Category Pills */}
            <div className="flex flex-wrap gap-1.5 w-full sm:w-auto">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all border ${
                    selectedCategory === cat
                      ? "bg-primary text-primary-foreground border-primary shadow-brand"
                      : "bg-secondary text-muted-foreground border-border hover:bg-secondary/80"
                  }`}
                >
                  {cat === "all" ? t("pos_inv.all_categories", "Semua Kategori") : cat}
                </button>
              ))}
            </div>
          </div>

          {/* Inventory Table */}
          <div className="rounded-2xl border border-border bg-card p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-black text-sm sm:text-base text-foreground flex items-center gap-2">
                <Layers className="size-4.5 text-primary" />
                {t("pos_inv.table_title", "Daftar Persediaan Bahan di Outlet")}
              </h2>
              <span className="text-xs text-muted-foreground font-semibold">
                {filteredItems.length} {t("pos_inv.items_recorded", "bahan terdata")}
              </span>
            </div>

            {loading && items.length === 0 ? (
              <div className="py-10 space-y-3">
                <div className="flex items-center justify-center gap-2 text-xs font-semibold text-muted-foreground pb-2">
                  <RefreshCw className="size-4 animate-spin text-primary" />
                  <span>Memuat persediaan bahan baku outlet...</span>
                </div>
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={`pos-inv-skel-${idx}`}
                    className="h-12 w-full rounded-xl bg-muted/50 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="py-12 text-center text-muted-foreground">
                <Boxes className="size-12 mx-auto mb-3 opacity-30 text-primary" />
                <p className="font-bold text-sm text-foreground">
                  {t("pos_inv.empty_title", "Tidak Ada Data Bahan Baku")}
                </p>
                <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                  {searchQuery || selectedCategory !== "all"
                    ? "Tidak ada bahan baku yang cocok dengan pencarian atau filter kategori."
                    : "Belum ada bahan baku di inventaris outlet ini. Tambahkan bahan baku melalui modul Inventory HQ."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="py-3 font-bold">
                        {t("pos_inv.col_item", "Nama Bahan / Item")}
                      </th>
                      <th className="py-3 font-bold">{t("pos_inv.col_category", "Kategori")}</th>
                      <th className="py-3 font-bold text-right">
                        {t("pos_inv.col_stock", "Sisa Stok")}
                      </th>
                      <th className="py-3 font-bold text-right">
                        {t("pos_inv.col_min", "Batas Minimum")}
                      </th>
                      <th className="py-3 font-bold text-center">
                        {t("pos_inv.col_status", "Status")}
                      </th>
                      <th className="py-3 font-bold text-right">
                        {t("pos_inv.col_action", "Aksi")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredItems.map((item) => (
                      <tr key={item.id} className="hover:bg-secondary/40 transition-colors">
                        <td className="py-3.5 font-bold text-foreground">{item.name}</td>
                        <td className="py-3.5 text-muted-foreground">{item.category}</td>
                        <td className="py-3.5 text-right font-black text-sm text-foreground">
                          <div>
                            <span>
                              {Number(
                                item.stock % 1 === 0 ? item.stock : item.stock.toFixed(2),
                              ).toLocaleString("id-ID")}{" "}
                              <span className="text-[10px] font-normal text-muted-foreground">
                                {item.unit}
                              </span>
                            </span>
                            {Number(item.yield_per_unit) > 0 && item.stock > 0 && (() => {
                              const equiv = computeStockYieldEquivalent({
                                ...item,
                                yield_per_unit: item.yield_per_unit,
                              });
                              return equiv ? (
                                <p className="text-[10px] font-medium text-muted-foreground mt-0.5">
                                  Setara ±{" "}
                                  <strong className="text-foreground">
                                    {Number(
                                      equiv.quantity % 1 === 0
                                        ? equiv.quantity
                                        : equiv.quantity.toFixed(2),
                                    ).toLocaleString("id-ID")}{" "}
                                    {equiv.unit}
                                  </strong>
                                </p>
                              ) : null;
                            })()}
                          </div>
                        </td>
                        <td className="py-3.5 text-right text-muted-foreground font-medium">
                          {item.minimum_stock.toLocaleString("id-ID")} {item.unit}
                        </td>
                        <td className="py-3.5 text-center">
                          {item.status === "aman" && (
                            <Badge
                              variant="outline"
                              className="bg-success-soft text-success border-success/30 font-bold text-[10px]"
                            >
                              Aman
                            </Badge>
                          )}
                          {item.status === "menipis" && (
                            <Badge
                              variant="outline"
                              className="bg-primary/10 text-primary border-primary/30 font-bold text-[10px]"
                            >
                              Menipis
                            </Badge>
                          )}
                          {item.status === "kritis" && (
                            <Badge
                              variant="outline"
                              className="bg-destructive/10 text-destructive border-destructive/30 font-bold text-[10px]"
                            >
                              Kritis
                            </Badge>
                          )}
                        </td>
                        <td className="py-3.5 text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              selectRequestItem(item.id);
                              setIsRequestModalOpen(true);
                            }}
                            className="rounded-lg text-primary hover:text-primary hover:bg-primary/10 text-xs font-bold h-8"
                          >
                            Minta Tambah
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Stock Requests History — dibaca live dari Supabase. */}
      {activeTab === "requests" && (
        <div className="rounded-3xl border border-border bg-card p-6 shadow-card space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-black text-base text-foreground flex items-center gap-2">
              <Clock className="size-5 text-primary" />
              Riwayat Permintaan Stok ke HQ
            </h3>
            <span className="text-xs text-muted-foreground">
              {requestsLoading ? "Memuat…" : `${requests.length} permintaan`}
            </span>
          </div>

          {requestsError ? (
            <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11px] font-semibold text-muted-foreground">
              {requestsError}
            </p>
          ) : requests.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              Belum ada permintaan stok. Tekan "Minta Stok ke HQ" untuk mengirim permintaan pertama.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {requests.map((req) => (
                <div
                  key={req.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-foreground">
                      {req.item_name} ({Number(req.qty)} {req.unit})
                      {req.urgency === "urgent" && (
                        <span className="ml-1.5 inline-flex items-center gap-0.5 rounded border border-destructive/40 bg-destructive/10 px-1 py-px text-[10px] font-black text-destructive">
                          <AlertTriangle className="size-2.5" />
                          Urgent
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {req.notes || "Tanpa catatan"} ·{" "}
                      {new Date(req.requested_at).toLocaleString("id-ID", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      WIB
                    </p>
                    {req.status === "rejected" && req.review_notes && (
                      <p className="mt-0.5 text-[11px] font-semibold text-destructive">
                        Alasan HQ: {req.review_notes}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className={`text-[10px] font-bold ${stockRequestBadgeClass(req.status)}`}
                    >
                      {STOCK_REQUEST_STATUS_LABEL[req.status]}
                    </Badge>
                    {req.status === "pending" && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEditRequest(req)}
                          className="h-7 px-2 text-[10px] font-bold gap-1"
                        >
                          <Pencil className="size-3" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={cancellingId === req.id}
                          onClick={() => void cancelRequest(req)}
                          className="h-7 px-2 text-[10px] font-bold text-muted-foreground hover:text-foreground"
                        >
                          Batalkan
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {activeTab === "waste" && <PosWasteReport />}

      {/* v2.0.133 (Fitur E): EDIT PERMINTAAN STOK PENDING */}
      {editTarget && (
        <div
          data-backdrop-locked="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200 overflow-y-auto"
        >
          <div className="w-full max-w-lg my-6 rounded-3xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-base font-black text-foreground">Edit Permintaan Stok</h3>
                <p className="text-xs text-muted-foreground">
                  Permintaan masih menunggu respon HQ. Ubah jumlah, satuan, bahan, atau catatan lalu simpan.
                </p>
              </div>
              <Button variant="ghost" size="sm" className="rounded-full size-8 p-0" onClick={closeEditRequest} disabled={savingEdit}>
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={handleSaveEditRequest} className="space-y-3">
              {editItems.map((item, idx) => (
                <div key={item.id || `new-${idx}`} className="rounded-2xl border border-border bg-muted/20 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-muted-foreground uppercase tracking-wide">
                      {item.id ? "Item Permintaan" : "Item Tambahan"}
                    </span>
                    {editItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeEditItem(idx)}
                        className="text-muted-foreground hover:text-destructive cursor-pointer"
                        aria-label="Hapus item"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <div>
                    <Label className="text-[11px] font-bold text-foreground">Nama Bahan</Label>
                    <select
                      value={item.inventory_item_id || ""}
                      onChange={(e) => {
                        const found = items.find((i) => i.id === e.target.value);
                        patchEditItem(idx, {
                          inventory_item_id: e.target.value || null,
                          item_name: found ? found.name : item.item_name,
                        });
                      }}
                      className="w-full mt-1 h-9 px-2.5 rounded-xl border border-border bg-background text-xs font-bold focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      <option value="">-- Pilih Bahan Baku --</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} (Sisa: {i.stock} {i.unit})
                        </option>
                      ))}
                      {!item.inventory_item_id && item.item_name && (
                        <option value="">{item.item_name}</option>
                      )}
                    </select>
                    <Input
                      value={item.item_name}
                      onChange={(e) => patchEditItem(idx, { item_name: e.target.value })}
                      placeholder="Atau ketik nama bahan"
                      className="mt-1.5 h-9 rounded-xl text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-[11px] font-bold text-foreground">Jumlah</Label>
                      <Input
                        type="number"
                        min="0.01"
                        step="any"
                        value={item.qty ? String(item.qty) : ""}
                        onChange={(e) => patchEditItem(idx, { qty: Number(e.target.value) || 0 })}
                        className="mt-1 h-9 rounded-xl font-bold text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px] font-bold text-foreground">Satuan Permintaan</Label>
                      <select
                        value={item.unit}
                        onChange={(e) => patchEditItem(idx, { unit: e.target.value })}
                        className="w-full mt-1 h-9 px-2.5 rounded-xl border border-border bg-background text-xs font-bold focus:outline-none focus:ring-1 focus:ring-primary"
                      >
                        {Array.from(new Set([item.unit, ...STOCK_REQUEST_UNIT_OPTIONS])).map((u) => (
                          <option key={u} value={u}>{u}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] font-bold text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.urgency === "urgent"}
                      onChange={(e) => patchEditItem(idx, { urgency: e.target.checked ? "urgent" : "normal" })}
                      className="h-3.5 w-3.5 rounded border-border"
                    />
                    Urgent
                  </label>
                </div>
              ))}

              <Button
                type="button"
                variant="outline"
                onClick={addEditItem}
                className="w-full h-9 rounded-xl text-xs font-bold border-dashed gap-1.5"
              >
                <Plus className="size-3.5" />
                Tambah Item Bahan
              </Button>

              <div>
                <Label className="text-[11px] font-bold text-foreground">Catatan Permintaan</Label>
                <Input
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Contoh: Stok menipis menjelang shift malam"
                  className="mt-1 rounded-xl text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button type="button" variant="outline" className="rounded-xl font-bold text-xs" onClick={closeEditRequest} disabled={savingEdit}>
                  Batal
                </Button>
                <Button type="submit" disabled={savingEdit} className="rounded-xl font-black text-xs gap-1.5">
                  <Save className="size-3.5" />
                  {savingEdit ? "Menyimpan…" : "Simpan Perubahan"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* STOCK REQUEST MODAL */}
      {isRequestModalOpen && (
        <div
          data-backdrop-locked="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200"
        >
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div>
                <h3 className="text-lg font-black text-foreground">
                  Permintaan Stok ke Gudang Pusat
                </h3>
                <p className="text-xs text-muted-foreground">
                  Kirim permohonan pasokan bahan untuk outlet {outletName}.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full size-8 p-0"
                onClick={() => setIsRequestModalOpen(false)}
              >
                ✕
              </Button>
            </div>

            <form onSubmit={handleSubmitRequest} className="space-y-4">
              <div>
                <Label className="text-xs font-bold text-foreground">Pilih Bahan Baku</Label>
                <select
                  value={selectedItemId}
                  onChange={(e) => selectRequestItem(e.target.value)}
                  className="w-full mt-1 h-10 px-3 rounded-xl border border-border bg-background text-xs font-bold focus:outline-none focus:ring-2 focus:ring-primary"
                  required
                >
                  <option value="">-- Pilih Bahan Baku --</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} (Sisa: {i.stock} {i.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs font-bold text-foreground">
                    Jumlah Kuantitas Diminta
                  </Label>
                  <Input
                    type="number"
                    value={requestQty}
                    onChange={(e) => setRequestQty(e.target.value)}
                    placeholder="Contoh: 10"
                    className="mt-1 rounded-xl font-bold"
                    required
                  />
                </div>
                <div>
                  <Label className="text-xs font-bold text-foreground">Satuan Permintaan</Label>
                  <select
                    value={requestUnit || (selectedItem ? resolveDefaultStockRequestUnit(selectedItem) : "pcs")}
                    onChange={(e) => setRequestUnit(e.target.value)}
                    className="w-full mt-1 h-10 px-3 rounded-xl border border-border bg-background text-xs font-bold focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {Array.from(
                      new Set([
                        ...(selectedItem ? [resolveDefaultStockRequestUnit(selectedItem), selectedItem.unit || "pcs"] : ["pcs"]),
                        ...STOCK_REQUEST_UNIT_OPTIONS,
                      ]),
                    ).map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
              </div>
              {(() => {
                const found = items.find((i) => i.id === selectedItemId);
                if (!found) return null;
                const conv = describeStockRequestConversion({
                  item: found,
                  requestQty: requestQty,
                  requestUnit: requestUnit || resolveDefaultStockRequestUnit(found),
                });
                const yieldEq = computeStockYieldEquivalent({
                  stock: Number(requestQty) || 0,
                  unit: requestUnit || resolveDefaultStockRequestUnit(found),
                  yield_per_unit: found.yield_per_unit,
                  yield_unit: found.yield_unit,
                });
                return (
                  <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-[11px] font-semibold text-muted-foreground space-y-0.5">
                    {hasWarehousePackConversion(found) && (
                      <p className="text-foreground">
                        Satuan gudang: {resolveDefaultStockRequestUnit(found)}
                        {" "}· 1 {found.yield_unit} = {Number(found.yield_per_unit).toLocaleString("id-ID")} {found.unit}
                      </p>
                    )}
                    {conv && (
                      <p>
                        Konversi kemasan: {conv.label}
                        {yieldEq ? ` (≈ ${Number(yieldEq.quantity).toLocaleString("id-ID")} ${yieldEq.unit})` : ""}
                      </p>
                    )}
                  </div>
                );
              })()}

              <div>
                <Label className="text-xs font-bold text-foreground">Alasan / Catatan Urgent</Label>
                <Input
                  value={requestNotes}
                  onChange={(e) => setRequestNotes(e.target.value)}
                  placeholder="Contoh: Stok menipis menjelang shift malam"
                  className="mt-1 rounded-xl"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl font-bold"
                  onClick={() => setIsRequestModalOpen(false)}
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  disabled={submittingRequest}
                  className="rounded-xl font-black shadow-brand"
                >
                  {submittingRequest ? "Mengirim…" : "Kirim Permintaan"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
