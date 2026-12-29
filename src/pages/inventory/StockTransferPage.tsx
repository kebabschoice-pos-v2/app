import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  Plus,
  Search,
  CheckCircle2,
  Clock,
  Truck,
  PackageCheck,
  XCircle,
  RefreshCw,
  Eye,
  Trash2,
  Store,
  Send,
  X,
  ArrowRight,
  Pencil,
  Save,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getStockTransfers,
  createStockTransfer,
  updateStockTransferStatus,
  getInventoryItems,
  type StockTransferRecord,
  type StockTransferItemDetail,
  type InventoryItemDetail,
} from "@/services/inventory.service";
import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import { getBusinessOutlets, type MenuOutletInfo } from "@/services/menu.service";
import { isOutletDeletedOrArchived } from "@/services/outlet.service";
import { sanitizeQuantityInput, stripLeadingZeros } from "@/lib/input-formatters";
import {
  approveStockRequest,
  countPendingStockRequests,
  isStockRequestTableMissingError,
  listStockRequestsForHq,
  rejectStockRequest,
  STOCK_REQUEST_STATUS_LABEL,
  syncStockRequestWithTransfer,
  updateStockRequest,
  type StockRequestWithOutlet,
} from "@/services/stock-requests.service";
import {
  canEditStockRequestStatus,
  normalizeStockRequestUnit,
  STOCK_REQUEST_UNIT_OPTIONS,
  validateStockRequestEdit,
  type StockRequestEditItem,
} from "@/lib/stock-request-edit";
import { resolveActiveBusinessId } from "@/services/menu.service";
import { chooseStockRequestOriginOutlet, getStockForRequest } from "@/lib/stock-request-stock";
import { convertStockRequestQuantityToBase } from "@/lib/stock-request-unit";
import { pushEvents } from "@/services/push-notifications.service";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";

const HQ_ORIGIN_OUTLET_ID = "__hq__";

export function StockTransferPage() {
  const [transfers, setTransfers] = useState<StockTransferRecord[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItemDetail[]>([]);
  const [outlets, setOutlets] = useState<MenuOutletInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Search & Filter
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "requested" | "approved" | "sent" | "received" | "cancelled"
  >("all");

  // Create Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [originOutletId, setOriginOutletId] = useState("");
  const [destinationOutletId, setDestinationOutletId] = useState("");
  const [transferNotes, setTransferNotes] = useState("");

  // Dynamic transfer items
  const [transferItems, setTransferItems] = useState<
    {
      inventory_item_id: string;
      item_name: string;
      quantity: number;
      unit: string;
    }[]
  >([]);

  // Permintaan Cabang (POS -> HQ)
  const [pageTab, setPageTab] = useState<"transfers" | "requests">("transfers");
  const [stockRequests, setStockRequests] = useState<StockRequestWithOutlet[]>([]);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  /** Satu permintaan yang sedang diproses HQ (kunci anti klik ganda). */
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<StockRequestWithOutlet | null>(null);
  const [rejectNotes, setRejectNotes] = useState("");
  /** v2.0.133 (Fitur E): edit permintaan pending dari HQ. */
  const [editRequestTarget, setEditRequestTarget] = useState<StockRequestWithOutlet | null>(null);
  const [editRequestItems, setEditRequestItems] = useState<StockRequestEditItem[]>([]);
  const [editRequestNotes, setEditRequestNotes] = useState("");
  const [savingRequestEdit, setSavingRequestEdit] = useState(false);
  const [busyRequest, setBusyRequest] = useState(false);

  // Detail Modal
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [selectedTransfer, setSelectedTransfer] = useState<StockTransferRecord | null>(null);
  const [updatingTransferId, setUpdatingTransferId] = useState<string | null>(null);

  async function loadData() {
    setLoading(true);
    try {
      await resolveAuthenticatedUser().catch(() => null);
      const [trfs, itms, outls] = await Promise.all([
        getStockTransfers(),
        getInventoryItems(),
        getBusinessOutlets(),
      ]);
      const activeOutls = (outls || []).filter((o) => !isOutletDeletedOrArchived(o));
      const activeOutletIds = new Set(activeOutls.map((o) => o.id));
      const activeItms =
        activeOutletIds.size > 0
          ? (itms || []).filter((i) => !i.outlet_id || activeOutletIds.has(i.outlet_id))
          : itms || [];
      setTransfers(trfs);
      setInventoryItems(activeItms);
      setOutlets(activeOutls);

      if (activeOutls.length > 0) {
        const nextOrigin =
          originOutletId === HQ_ORIGIN_OUTLET_ID || activeOutletIds.has(originOutletId)
            ? originOutletId
            : HQ_ORIGIN_OUTLET_ID;
        const nextDest =
          destinationOutletId &&
          activeOutletIds.has(destinationOutletId) &&
          destinationOutletId !== nextOrigin
            ? destinationOutletId
            : activeOutls.find((o) => o.id !== nextOrigin)?.id || activeOutls[0]?.id || "";
        setOriginOutletId(nextOrigin);
        setDestinationOutletId(nextDest);
      } else {
        setOriginOutletId(HQ_ORIGIN_OUTLET_ID);
        setDestinationOutletId("");
      }
    } catch (err: any) {
      toast.error("Gagal memuat transfer stok", { description: err.message });
    } finally {
      setLoading(false);
    }
  }

  const loadStockRequests = useCallback(async () => {
    setRequestsLoading(true);
    try {
      const businessId = await resolveActiveBusinessId();
      const [rows, pending] = await Promise.all([
        listStockRequestsForHq({ businessId }),
        countPendingStockRequests(businessId),
      ]);
      setStockRequests(rows);
      setPendingRequestCount(pending);
      setRequestsError(null);
    } catch (err: any) {
      const message = String(err?.message || "");
      setStockRequests([]);
      setPendingRequestCount(0);
      setRequestsError(
        isStockRequestTableMissingError(message)
          ? "Tabel permintaan stok belum dibuat di Supabase — jalankan migrasi outlet_stock_requests."
          : message || "Gagal memuat permintaan cabang",
      );
    } finally {
      setRequestsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    void loadStockRequests();
    const handleSync = () => {
      loadData();
      void loadStockRequests();
    };
    window.addEventListener("inventory:updated", handleSync);
    window.addEventListener("stock-requests:updated", handleSync);
    window.addEventListener("app:snapshot-ready", handleSync);
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        loadData();
      }
    });
    return () => {
      window.removeEventListener("inventory:updated", handleSync);
      window.removeEventListener("stock-requests:updated", handleSync);
      window.removeEventListener("app:snapshot-ready", handleSync);
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (pageTab !== "requests") return;
    return listenForPushDataUpdated(() => void loadStockRequests());
  }, [pageTab, loadStockRequests]);

  // HQ is not an outlet row, so every active outlet is a valid destination.
  const destinationOutlets = useMemo(
    () =>
      originOutletId === HQ_ORIGIN_OUTLET_ID
        ? outlets
        : outlets.filter((o) => o.id !== originOutletId),
    [outlets, originOutletId],
  );

  // HQ stock is stored as shared inventory (outlet_id IS NULL); branch transfers
  // must use stock assigned to the selected branch only.
  function getItemsForOriginOutlet(targetOriginId: string): InventoryItemDetail[] {
    const source =
      targetOriginId === HQ_ORIGIN_OUTLET_ID
        ? inventoryItems.filter((i) => !i.outlet_id)
        : inventoryItems.filter((i) => i.outlet_id === targetOriginId);

    return source;
  }

  const originOutletItems = useMemo(
    () => getItemsForOriginOutlet(originOutletId),
    [inventoryItems, originOutletId],
  );

  function handleOriginOutletChange(nextOriginId: string) {
    setOriginOutletId(nextOriginId);
    // Ensure destination outlet is never the same as origin outlet
    if (!destinationOutletId || destinationOutletId === nextOriginId) {
      const nextDest =
        nextOriginId === HQ_ORIGIN_OUTLET_ID
          ? outlets[0]?.id || ""
          : outlets.find((o) => o.id !== nextOriginId)?.id || "";
      setDestinationOutletId(nextDest);
    }
    // Re-sync line items to sender branch's stock items
    const nextItems = getItemsForOriginOutlet(nextOriginId);
    if (nextItems.length === 0) {
      setTransferItems([]);
      return;
    }
    setTransferItems((prev) => {
      if (prev.length === 0) {
        const first = nextItems[0]!;
        return [
          {
            inventory_item_id: first.id,
            item_name: first.name,
            quantity: 5,
            unit: first.unit,
          },
        ];
      }
      return prev.map((row) => {
        const sameId = nextItems.find((i) => i.id === row.inventory_item_id);
        const sameName = nextItems.find(
          (i) => i.name.trim().toLowerCase() === row.item_name.trim().toLowerCase(),
        );
        const target = sameId || sameName || nextItems[0]!;
        return {
          ...row,
          inventory_item_id: target.id,
          item_name: target.name,
          unit: target.unit,
        };
      });
    });
  }

  function handleOpenCreateModal() {
    if (inventoryItems.length === 0) {
      toast.error("Belum ada bahan baku di inventori untuk ditransfer.");
      return;
    }

    const initialOriginId =
      originOutletId === HQ_ORIGIN_OUTLET_ID || outlets.some((o) => o.id === originOutletId)
        ? originOutletId
        : HQ_ORIGIN_OUTLET_ID;
    const initialDestId =
      destinationOutletId && destinationOutletId !== initialOriginId
        ? destinationOutletId
        : initialOriginId === HQ_ORIGIN_OUTLET_ID
          ? outlets[0]?.id || ""
          : outlets.find((o) => o.id !== initialOriginId)?.id || "";
    setOriginOutletId(initialOriginId);
    setDestinationOutletId(initialDestId);

    setTransferNotes("");
    const scopedItems = getItemsForOriginOutlet(initialOriginId);
    const firstItem = scopedItems[0];
    if (firstItem) {
      setTransferItems([
        {
          inventory_item_id: firstItem.id,
          item_name: firstItem.name,
          quantity: 5,
          unit: firstItem.unit,
        },
      ]);
    } else {
      setTransferItems([]);
    }
    setCreateModalOpen(true);
  }

  function handleAddLineItem() {
    const defaultItem = originOutletItems[0];
    if (!defaultItem) return;
    setTransferItems((prev) => [
      ...prev,
      {
        inventory_item_id: defaultItem.id,
        item_name: defaultItem.name,
        quantity: 5,
        unit: defaultItem.unit,
      },
    ]);
  }

  function handleRemoveLineItem(index: number) {
    setTransferItems((prev) => prev.filter((_, idx) => idx !== index));
  }

  function handleItemChange(index: number, field: string, value: any) {
    setTransferItems((prev) => {
      const copy = [...prev];
      const cur = copy[index];
      if (!cur) return prev;
      if (field === "inventory_item_id") {
        const found =
          originOutletItems.find((i) => i.id === value) ||
          inventoryItems.find((i) => i.id === value);
        if (found) {
          copy[index] = {
            ...cur,
            inventory_item_id: found.id,
            item_name: found.name,
            unit: found.unit,
          };
        }
      } else {
        copy[index] = {
          ...cur,
          [field]: value,
        };
      }
      return copy;
    });
  }

  async function handleCreateTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (transferItems.length === 0) {
      toast.error("Tambahkan minimal 1 item untuk ditransfer");
      return;
    }
    if (!destinationOutletId || originOutletId === destinationOutletId) {
      toast.error("Outlet tujuan harus berbeda dengan outlet asal", {
        description: "Pilih cabang tujuan yang aktif.",
      });
      return;
    }

    const requestedByItem = new Map<string, number>();
    for (const item of transferItems) {
      const quantity = Number(item.quantity);
      if (
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        Math.abs(quantity * 100 - Math.round(quantity * 100)) > 1e-8
      ) {
        toast.error(`Jumlah ${item.item_name} harus lebih dari 0 dengan maksimal 2 angka desimal.`);
        return;
      }
      requestedByItem.set(
        item.inventory_item_id,
        (requestedByItem.get(item.inventory_item_id) || 0) + quantity,
      );
    }
    for (const [itemId, quantity] of requestedByItem) {
      const sourceItem = originOutletItems.find((item) => item.id === itemId);
      if (!sourceItem || quantity > Number(sourceItem.stock)) {
        toast.error("Stok asal tidak mencukupi", {
          description: `${sourceItem?.name || "Bahan baku"} tersedia ${sourceItem?.stock ?? 0} ${sourceItem?.unit || ""}, diminta ${quantity} ${sourceItem?.unit || ""}.`,
        });
        return;
      }
    }

    setSubmitting(true);
    try {
      const origin = outlets.find((o) => o.id === originOutletId);
      const dest = outlets.find((o) => o.id === destinationOutletId);

      const itemsPayload: StockTransferItemDetail[] = transferItems.map((ti) => ({
        inventory_item_id: ti.inventory_item_id,
        item_name: ti.item_name,
        quantity: Number(ti.quantity) || 0,
        unit: ti.unit,
      }));

      await createStockTransfer({
        origin_outlet_id:
          originOutletId === HQ_ORIGIN_OUTLET_ID ? undefined : originOutletId || undefined,
        origin_outlet_name:
          originOutletId === HQ_ORIGIN_OUTLET_ID
            ? "Gudang Pusat (HQ)"
            : origin?.name || "Gudang Pusat (HQ)",
        destination_outlet_id: destinationOutletId || undefined,
        destination_outlet_name: dest?.name || "Outlet Cabang",
        status: "requested",
        notes: transferNotes,
        items: itemsPayload,
      });

      toast.success("Permintaan transfer stok berhasil diajukan!");
      setCreateModalOpen(false);
      await loadData();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("inventory:updated"));
      }
    } catch (err: any) {
      toast.error("Gagal membuat transfer", { description: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  /**
   * HQ menerima permintaan cabang dengan 1 klik: buat transfer stok dari cabang
   * peminta ke dirinya? Tidak — barang dikirim DARI gudang/cabang asal pilihan
   * HQ ke cabang peminta, lalu tautkan permintaan ke transfer tersebut.
   *
   * Alur default cepat: transfer `origin = outlet asal HQ aktif`, `destination =
   * cabang peminta`; begitu cabang menandai diterima, stok bertambah lewat jalur
   * updateStockTransferStatus yang sudah idempoten.
   */
  async function handleApproveRequest(request: StockRequestWithOutlet) {
    if (busyRequestId) return;
    setBusyRequestId(request.id);
    setBusyRequest(true);
    try {
      const normalizedName = request.item_name.trim().toLocaleLowerCase();
      const hqItem = inventoryItems.find(
        (item) => !item.outlet_id && item.name.trim().toLocaleLowerCase() === normalizedName,
      );
      const preferredOutlet =
        chooseStockRequestOriginOutlet(outlets, request.outlet_id) ||
        outlets.find((outlet) => outlet.id !== request.outlet_id);
      const preferredItem = inventoryItems.find(
        (item) =>
          preferredOutlet?.id === item.outlet_id &&
          (item.name.trim().toLocaleLowerCase() === normalizedName ||
            item.id === request.inventory_item_id),
      );
      const sourceItem =
        [hqItem, preferredItem].find((item) => item && Number(item.stock) >= Number(request.qty)) ||
        inventoryItems.find(
          (item) =>
            item.outlet_id !== request.outlet_id &&
            item.name.trim().toLocaleLowerCase() === normalizedName &&
            Number(item.stock) >= Number(request.qty),
        ) ||
        hqItem ||
        preferredItem;
      if (!sourceItem) {
        toast.error("Bahan baku yang diminta belum tersedia di Gudang Pusat atau cabang lain.");
        return;
      }
      // v2.0.149: konversi qty permintaan (mis. 3 pack / 2 tiang) ke satuan stok
      // dasar gudang (mis. 60 pcs / 4.000 gram) agar pengurangan stok pusat dan
      // penambahan stok cabang sama persis dengan yield bahan baku.
      const convertedRequestQty = convertStockRequestQuantityToBase({
        item: {
          name: sourceItem.name,
          unit: sourceItem.unit,
          yield_per_unit: sourceItem.yield_per_unit,
          yield_unit: sourceItem.yield_unit,
        },
        requestQty: Number(request.qty) || 0,
        requestUnit: request.unit,
      });
      if (Number(sourceItem.stock) < convertedRequestQty.quantity) {
        toast.error("Stok sumber tidak mencukupi", {
          description: `${sourceItem.name} tersedia ${sourceItem.stock} ${sourceItem.unit}, diminta ${request.qty} ${request.unit}${convertedRequestQty.quantity !== Number(request.qty) ? ` (= ${convertedRequestQty.quantity} ${sourceItem.unit})` : ""}.`,
        });
        return;
      }
      const origin = outlets.find((outlet) => outlet.id === sourceItem.outlet_id);
      const destination = outlets.find((o) => o.id === request.outlet_id) || null;

      const created = await createStockTransfer({
        origin_outlet_id: sourceItem.outlet_id || undefined,
        origin_outlet_name: origin?.name || "Gudang Pusat (HQ)",
        destination_outlet_id: request.outlet_id,
        destination_outlet_name: destination?.name || request.outlet_name,
        status: "approved",
        notes: `Disetujui dari permintaan cabang ${
          request.requested_by_name || request.outlet_name
        }${request.notes ? ` — ${request.notes}` : ""}`,
        items: [
          {
            inventory_item_id: sourceItem.id,
            item_name: sourceItem.name,
            quantity: convertedRequestQty.quantity,
            unit: sourceItem.unit || convertedRequestQty.unit || request.unit,
          },
        ],
      });

      const businessId = await resolveActiveBusinessId();
      await approveStockRequest({
        id: request.id,
        businessId,
        reviewedByName: "HQ / Owner",
        transferId: created.id,
        status: "approved",
      });

      toast.success("Permintaan disetujui & transfer dibuat", {
        description: `${request.item_name} ${Number(request.qty)} ${request.unit}${
          convertedRequestQty.quantity !== Number(request.qty)
            ? ` (= ${convertedRequestQty.quantity} ${sourceItem.unit})`
            : ""
        } dari ${origin?.name || "Gudang Pusat (HQ)"} untuk ${request.outlet_name}. Lanjutkan kirim dari daftar transfer.`,
      });
      // Push Notification Native ke tablet cabang peminta.
      pushEvents.stockRequestUpdated({
        businessId,
        outletId: request.outlet_id,
        entityId: request.id,
        itemName: request.item_name,
        status: "approved",
      });

      await Promise.all([loadData(), loadStockRequests()]);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("inventory:updated"));
        window.dispatchEvent(new CustomEvent("stock-requests:updated"));
      }
    } catch (err: any) {
      toast.error("Gagal menyetujui permintaan", { description: err.message });
    } finally {
      setBusyRequestId(null);
      setBusyRequest(false);
    }
  }

  const openEditRequest = (request: StockRequestWithOutlet) => {
    if (!canEditStockRequestStatus(request.status)) return;
    setEditRequestTarget(request);
    setEditRequestItems([
      {
        id: request.id,
        inventory_item_id: request.inventory_item_id || null,
        item_name: request.item_name,
        qty: Number(request.qty) || 0,
        unit: normalizeStockRequestUnit(request.unit),
        notes: request.notes || "",
        urgency: request.urgency || "normal",
      },
    ]);
    setEditRequestNotes(request.notes || "");
  };

  const patchEditRequestItem = (index: number, patch: Partial<StockRequestEditItem>) => {
    setEditRequestItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  };

  const handleSaveRequestEdit = async () => {
    if (!editRequestTarget) return;
    const items = editRequestItems.map((it) => ({
      ...it,
      notes: it.notes?.trim() ? it.notes.trim() : editRequestNotes.trim() || null,
    }));
    const validation = validateStockRequestEdit(items);
    if (!validation.valid) {
      toast.error(validation.reason || "Permintaan tidak valid");
      return;
    }
    setSavingRequestEdit(true);
    try {
      const businessId = await resolveActiveBusinessId();
      for (const item of validation.items) {
        if (!item.id) {
          toast.error("Item baru tidak dapat ditambahkan dari HQ");
          continue;
        }
        await updateStockRequest({
          id: item.id,
          businessId,
          itemName: item.item_name,
          inventoryItemId: item.inventory_item_id ?? null,
          qty: item.qty,
          unit: item.unit,
          notes: item.notes ?? (editRequestNotes.trim() || null),
          urgency: item.urgency === "urgent" ? "urgent" : "normal",
        });
      }
      toast.success("Permintaan stok diperbarui", { description: editRequestTarget.item_name });
      setEditRequestTarget(null);
      setEditRequestItems([]);
      setEditRequestNotes("");
      await loadStockRequests();
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("stock-requests:updated"));
    } catch (err: any) {
      toast.error("Gagal menyimpan perubahan permintaan", { description: err.message });
    } finally {
      setSavingRequestEdit(false);
    }
  };

  async function handleRejectRequest() {
    if (!rejectTarget) return;
    if (!rejectNotes.trim()) {
      toast.error("Tulis alasan penolakan agar cabang tahu penyebabnya");
      return;
    }
    setBusyRequest(true);
    try {
      const businessId = await resolveActiveBusinessId();
      await rejectStockRequest({
        id: rejectTarget.id,
        businessId,
        reviewNotes: rejectNotes,
        reviewedByName: "HQ / Owner",
      });
      toast.success("Permintaan ditolak", { description: rejectTarget.item_name });
      pushEvents.stockRequestUpdated({
        businessId,
        outletId: rejectTarget.outlet_id,
        entityId: rejectTarget.id,
        itemName: rejectTarget.item_name,
        status: "rejected",
        reason: rejectNotes,
      });
      setRejectTarget(null);
      setRejectNotes("");
      await loadStockRequests();
    } catch (err: any) {
      toast.error("Gagal menolak permintaan", { description: err.message });
    } finally {
      setBusyRequest(false);
    }
  }

  async function handleStatusChange(
    transfer: StockTransferRecord,
    nextStatus: "approved" | "sent" | "received" | "cancelled",
  ) {
    if (updatingTransferId) return;
    setUpdatingTransferId(transfer.id);
    try {
      await updateStockTransferStatus(transfer.id, nextStatus);
      if (nextStatus === "sent") {
        toast.success(`Barang ${transfer.transfer_number} sedang dalam perjalanan kirim!`);
      } else if (nextStatus === "received") {
        toast.success(`Barang ${transfer.transfer_number} berhasil diterima oleh outlet tujuan!`);
      } else if (nextStatus === "approved") {
        toast.success(`Transfer ${transfer.transfer_number} disetujui!`);
      } else {
        toast.success(`Status transfer berhasil diubah menjadi ${nextStatus}`);
      }
      // Permintaan cabang yang tertaut ke transfer ini mengikuti statusnya.
      try {
        const businessId = await resolveActiveBusinessId();
        await syncStockRequestWithTransfer({
          transferId: transfer.id,
          businessId,
          transferStatus: nextStatus,
        });
        await loadStockRequests();
      } catch {}
      await loadData();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("inventory:updated"));
      }
    } catch (err: any) {
      toast.error("Gagal mengubah status transfer", { description: err.message });
    } finally {
      setUpdatingTransferId(null);
    }
  }

  const filteredTransfers = useMemo(() => {
    return transfers.filter((t) => {
      const matchSearch =
        t.transfer_number.toLowerCase().includes(search.toLowerCase()) ||
        (t.origin_outlet_name &&
          t.origin_outlet_name.toLowerCase().includes(search.toLowerCase())) ||
        (t.destination_outlet_name &&
          t.destination_outlet_name.toLowerCase().includes(search.toLowerCase()));

      const matchStatus = statusFilter === "all" || t.status === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [transfers, search, statusFilter]);

  return (
    <div className="space-y-6 w-full max-w-none">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-primary font-bold text-sm mb-1">
            <ArrowLeftRight className="size-4" />
            <span>Distribusi Antar Cabang</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
            Transfer Stok Antar Outlet
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Kirim bahan baku dari gudang pusat ke cabang atau antar cabang outlet secara terpusat.
          </p>
        </div>
        <div className="flex items-center gap-2">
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
            onClick={handleOpenCreateModal}
            className="rounded-2xl gap-2 font-bold shadow-brand"
          >
            <Plus className="size-4" />
            <span>Buat Transfer Stok</span>
          </Button>
        </div>
      </div>

      {/* 2. Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-[1.5rem] border border-border bg-card/80 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">Total Dokumen Transfer</p>
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ArrowLeftRight className="size-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-black">{transfers.length}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Seluruh pergerakan transfer</p>
        </div>

        <div className="rounded-[1.5rem] border border-border bg-card/80 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">Dalam Pengiriman</p>
            <div className="flex size-9 items-center justify-center rounded-xl bg-muted text-foreground/75">
              <Truck className="size-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-black text-foreground/75">
            {transfers.filter((t) => t.status === "sent").length}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">Barang sedang dalam perjalanan</p>
        </div>

        <div className="rounded-[1.5rem] border border-border bg-card/80 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">Selesai Diterima</p>
            <div className="flex size-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
              <CheckCircle2 className="size-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-black text-emerald-600">
            {transfers.filter((t) => t.status === "received").length}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">Berhasil sampai di cabang tujuan</p>
        </div>
      </div>

      {/* 2b. Tab halaman: Dokumen Transfer vs Permintaan Cabang */}
      <div
        role="tablist"
        aria-label="Transfer stok atau permintaan cabang"
        className="flex items-stretch gap-1 overflow-x-auto border-b border-border no-scrollbar [&::-webkit-scrollbar]:hidden"
      >
        {[
          { key: "transfers" as const, label: "Dokumen Transfer", count: transfers.length },
          {
            key: "requests" as const,
            label: "Permintaan Cabang",
            count: pendingRequestCount,
          },
        ].map((item) => {
          const active = pageTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setPageTab(item.key)}
              className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2 pt-1.5 text-sm font-black transition-colors ${
                active
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.key === "requests" ? (
                <PackageCheck className="size-3.5" />
              ) : (
                <Truck className="size-3.5" />
              )}
              {item.label}
              <span
                className={`rounded-md px-1.5 tabular-nums text-[11px] font-black ${
                  active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
              >
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      {pageTab === "requests" ? (
        <StockRequestsPanel
          requests={stockRequests}
          inventoryItems={inventoryItems}
          outlets={outlets}
          loading={requestsLoading}
          error={requestsError}
          busyRequestId={busyRequestId}
          onApprove={(request) => void handleApproveRequest(request)}
          onReject={(request) => {
            setRejectTarget(request);
            setRejectNotes("");
          }}
          onEdit={openEditRequest}
        />
      ) : (
        <>
          {/* 3. Controls & Filter */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
              <div className="relative max-w-md flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="Cari No. Transfer, Outlet asal / tujuan..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-10 rounded-2xl h-11"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: "all", label: "Semua" },
                  { key: "requested", label: "Diajukan" },
                  { key: "approved", label: "Disetujui" },
                  { key: "sent", label: "Dikirim" },
                  { key: "received", label: "Diterima" },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setStatusFilter(tab.key as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                      statusFilter === tab.key
                        ? "bg-primary text-primary-foreground shadow-brand"
                        : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Table */}
            <div className="rounded-[1.75rem] border border-border bg-card overflow-hidden shadow-soft">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs sm:text-sm">
                  <thead className="bg-muted border-b border-border text-muted-foreground uppercase text-xs sm:text-xs tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3 font-bold">No. Transfer</th>
                      <th className="py-2.5 px-3 font-bold">Outlet Asal</th>
                      <th className="py-2.5 px-3 font-bold text-center">Arah</th>
                      <th className="py-2.5 px-3 font-bold">Outlet Tujuan</th>
                      <th className="py-2.5 px-3 font-bold text-center">Jumlah Item</th>
                      <th className="py-2.5 px-3 font-bold text-center">Status</th>
                      <th className="sticky right-0 z-20 bg-muted border-l border-border shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] py-2.5 px-3 font-bold text-right whitespace-nowrap">
                        Aksi
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {loading ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-muted-foreground">
                          <RefreshCw className="mx-auto size-6 animate-spin text-primary mb-2" />
                          <span>Memuat riwayat transfer...</span>
                        </td>
                      </tr>
                    ) : filteredTransfers.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-muted-foreground">
                          <ArrowLeftRight className="mx-auto size-8 text-muted-foreground/40 mb-2" />
                          <p className="font-bold">Tidak ada catatan transfer stok</p>
                          <p className="text-xs mt-1">
                            Buat transfer stok baru untuk mendistribusikan bahan.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      filteredTransfers.map((t) => (
                        <tr key={t.id} className="hover:bg-muted/20">
                          <td className="py-2.5 px-3 font-bold text-foreground whitespace-nowrap">
                            {t.transfer_number}
                          </td>
                          <td className="py-2.5 px-3 font-medium">
                            {t.origin_outlet_name ||
                              outlets.find((o) => o.id === t.origin_outlet_id)?.name ||
                              "Gudang Utama"}
                          </td>
                          <td className="py-2.5 px-3 text-center text-muted-foreground">
                            <ArrowRight className="inline-block size-3.5 text-primary" />
                          </td>
                          <td className="py-2.5 px-3 font-medium">
                            {t.destination_outlet_name ||
                              outlets.find((o) => o.id === t.destination_outlet_id)?.name ||
                              "Outlet Cabang"}
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold">
                            {t.items && t.items.length > 0 ? (
                              <div>
                                <span className="font-black text-foreground">
                                  {t.items.length} item
                                </span>
                                <span className="block text-xs text-muted-foreground font-normal max-w-[150px] truncate mx-auto">
                                  {t.items
                                    .map((it) => `${it.quantity} ${it.unit || ""} ${it.item_name}`)
                                    .join(", ")}
                                </span>
                              </div>
                            ) : (
                              "0 item"
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            {t.status === "received" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-600">
                                <CheckCircle2 className="size-3" />
                                Diterima
                              </span>
                            ) : t.status === "sent" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-bold text-foreground/75">
                                <Truck className="size-3" />
                                Dalam Pengiriman
                              </span>
                            ) : t.status === "approved" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold text-primary">
                                Disetujui
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground">
                                Diajukan
                              </span>
                            )}
                          </td>
                          <td className="sticky right-0 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)] border-l border-border z-10 py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {t.status === "requested" && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={updatingTransferId === t.id}
                                    onClick={() => handleStatusChange(t, "approved")}
                                    className="h-8 px-2.5 text-xs font-bold rounded-xl text-primary border-primary/30"
                                  >
                                    <span>Setujui</span>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="hero"
                                    disabled={updatingTransferId === t.id}
                                    onClick={() => handleStatusChange(t, "received")}
                                    className="h-8 px-2.5 text-xs font-bold rounded-xl gap-1 bg-emerald-600 hover:bg-emerald-700 shadow-brand"
                                  >
                                    <PackageCheck className="size-3.5" />
                                    <span>Setujui & Terima</span>
                                  </Button>
                                </>
                              )}

                              {t.status === "approved" && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={updatingTransferId === t.id}
                                    onClick={() => handleStatusChange(t, "sent")}
                                    className="h-8 px-2.5 text-xs font-bold rounded-xl gap-1 text-foreground/75 border-border"
                                  >
                                    <Truck className="size-3" />
                                    <span>Kirim</span>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="hero"
                                    disabled={updatingTransferId === t.id}
                                    onClick={() => handleStatusChange(t, "received")}
                                    className="h-8 px-2.5 text-xs font-bold rounded-xl gap-1 bg-emerald-600 hover:bg-emerald-700 shadow-brand"
                                  >
                                    <PackageCheck className="size-3.5" />
                                    <span>Konfirmasi Terima</span>
                                  </Button>
                                </>
                              )}

                              {t.status === "sent" && (
                                <Button
                                  size="sm"
                                  variant="hero"
                                  disabled={updatingTransferId === t.id}
                                  onClick={() => handleStatusChange(t, "received")}
                                  className="h-8 px-2.5 text-xs font-bold rounded-xl gap-1 bg-emerald-600 hover:bg-emerald-700 shadow-brand"
                                >
                                  <PackageCheck className="size-3.5" />
                                  <span>Konfirmasi Terima</span>
                                </Button>
                              )}

                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setSelectedTransfer(t);
                                  setDetailModalOpen(true);
                                }}
                                className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground rounded-xl"
                              >
                                <Eye className="size-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* MODAL: Buat Transfer Baru */}
      {createModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/60 p-4 animate-in fade-in">
            <div className="relative z-[9999] flex max-h-[90vh] w-full max-w-3xl flex-col rounded-[2rem] border border-border bg-white dark:bg-slate-900 opacity-100 shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-border p-5 bg-muted shrink-0">
                <div className="flex items-center gap-3">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <ArrowLeftRight className="size-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black">Formulir Transfer Stok</h3>
                    <p className="text-xs text-muted-foreground">
                      Distribusi bahan baku antar outlet / gudang
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
                >
                  <X className="size-4" />
                </button>
              </div>

              <form
                onSubmit={handleCreateTransfer}
                className="flex-1 flex flex-col overflow-hidden"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-5 border-b border-border bg-card">
                  <div>
                    <label className="text-xs font-bold text-muted-foreground">Outlet Asal *</label>
                    <select
                      value={originOutletId}
                      onChange={(e) => handleOriginOutletChange(e.target.value)}
                      aria-label="Outlet asal transfer stok"
                      className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <option value={HQ_ORIGIN_OUTLET_ID}>Gudang Pusat (HQ)</option>
                      {outlets.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-muted-foreground">
                      Outlet Tujuan *
                    </label>
                    <select
                      value={destinationOutletId}
                      onChange={(e) => setDestinationOutletId(e.target.value)}
                      aria-label="Outlet tujuan transfer stok"
                      required
                      disabled={destinationOutlets.length === 0}
                      className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60"
                    >
                      {destinationOutlets.length === 0 ? (
                        <option value="">-- Belum ada cabang aktif --</option>
                      ) : (
                        destinationOutlets.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>

                {/* Items */}
                <div className="flex-1 overflow-y-auto p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Item Bahan Baku yang Dikirim
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddLineItem}
                      disabled={originOutletItems.length === 0}
                      className="rounded-xl h-8 px-3 text-xs font-bold gap-1 text-primary border-primary/30"
                    >
                      <Plus className="size-3.5" />
                      <span>Tambah Baris</span>
                    </Button>
                  </div>

                  {originOutletItems.length === 0 && (
                    <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                      Belum ada bahan baku yang tercatat untuk sumber ini.
                    </p>
                  )}

                  <div className="rounded-2xl border border-border overflow-x-auto">
                    <table className="w-full min-w-[480px] text-left text-xs">
                      <thead className="bg-muted border-b border-border text-muted-foreground font-bold uppercase text-xs">
                        <tr>
                          <th className="py-2.5 px-3">Bahan Baku</th>
                          <th className="py-2.5 px-3 w-32 text-right">Kuantitas</th>
                          <th className="py-2.5 px-3 w-24">Satuan</th>
                          <th className="sticky right-0 z-20 bg-muted border-l border-border shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] py-2.5 px-3 w-12 text-center">
                            Hapus
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {transferItems.map((item, idx) => (
                          <tr key={idx} className="hover:bg-muted/10">
                            <td className="py-2 px-3">
                              <select
                                value={item.inventory_item_id}
                                onChange={(e) =>
                                  handleItemChange(idx, "inventory_item_id", e.target.value)
                                }
                                aria-label={`Bahan baku transfer baris ${idx + 1}`}
                                className="w-full rounded-xl border border-input bg-background p-2 text-xs font-medium focus-visible:outline-none"
                              >
                                {originOutletItems.length === 0 && (
                                  <option value="">-- Tidak ada bahan baku --</option>
                                )}
                                {originOutletItems.map((inv) => (
                                  <option key={inv.id} value={inv.id}>
                                    {inv.name} (Tersedia: {inv.stock} {inv.unit})
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-3 text-right">
                              <Input
                                type="text"
                                inputMode="numeric"
                                value={item.quantity > 0 ? stripLeadingZeros(item.quantity) : ""}
                                onChange={(e) =>
                                  handleItemChange(
                                    idx,
                                    "quantity",
                                    sanitizeQuantityInput(e.target.value),
                                  )
                                }
                                placeholder="1"
                                className="h-8 text-right rounded-xl font-bold text-xs"
                              />
                            </td>
                            <td className="py-2 px-3 font-semibold text-muted-foreground">
                              {item.unit}
                            </td>
                            <td className="sticky right-0 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)] py-2 px-3 text-center">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                disabled={transferItems.length <= 1}
                                onClick={() => handleRemoveLineItem(idx)}
                                className="h-7 w-7 text-rose-500 hover:text-rose-600 rounded-lg"
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-muted-foreground">
                      Catatan / Surat Jalan
                    </label>
                    <Input
                      value={transferNotes}
                      onChange={(e) => setTransferNotes(e.target.value)}
                      placeholder="Keterangan kurir, plat nomor kendaraan, atau instruksi handling..."
                      className="mt-1 rounded-2xl"
                    />
                  </div>
                </div>

                {/* Footer */}
                <div className="border-t border-border p-4 bg-muted/20 flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setCreateModalOpen(false)}
                    className="rounded-2xl"
                  >
                    Batal
                  </Button>
                  <Button
                    type="submit"
                    variant="hero"
                    disabled={submitting || !destinationOutletId || originOutletItems.length === 0}
                    className="rounded-2xl font-bold shadow-brand gap-2"
                  >
                    <Send className="size-4" />
                    <span>Ajukan Transfer Stok</span>
                  </Button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* MODAL: Detail Transfer */}
      {detailModalOpen &&
        selectedTransfer &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/60 p-4 animate-in fade-in">
            <div className="relative z-[9999] flex max-h-[90vh] w-full max-w-2xl flex-col rounded-[2rem] border border-border bg-white dark:bg-slate-900 opacity-100 p-6 shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-border pb-4 mb-4">
                <div>
                  <h3 className="text-lg font-black">{selectedTransfer.transfer_number}</h3>
                  <p className="text-xs text-muted-foreground">
                    Dari: {selectedTransfer.origin_outlet_name || "Pusat"} &rarr; Ke:{" "}
                    {selectedTransfer.destination_outlet_name || "Cabang"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailModalOpen(false)}
                  className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
                >
                  <X className="size-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-3">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/40 border-b border-border text-muted-foreground font-bold uppercase text-xs">
                    <tr>
                      <th className="py-2 px-3">Bahan Baku</th>
                      <th className="py-2 px-3 text-right">Kuantitas</th>
                      <th className="py-2 px-3">Satuan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {selectedTransfer.items?.map((item, i) => (
                      <tr key={i} className="hover:bg-muted/10">
                        <td className="py-2.5 px-3 font-semibold">{item.item_name}</td>
                        <td className="py-2.5 px-3 text-right font-black">{item.quantity}</td>
                        <td className="py-2.5 px-3 text-muted-foreground">{item.unit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {selectedTransfer.notes && (
                  <div className="rounded-xl border border-border p-3 text-xs">
                    <span className="font-bold text-muted-foreground">Catatan:</span>
                    <p className="mt-0.5">{selectedTransfer.notes}</p>
                  </div>
                )}
              </div>

              <div className="border-t border-border pt-4 mt-4 flex justify-end">
                <Button
                  variant="outline"
                  onClick={() => setDetailModalOpen(false)}
                  className="rounded-2xl"
                >
                  Tutup
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* MODAL v2.0.133 (Fitur E): Edit permintaan cabang pending. */}
      {editRequestTarget &&
        createPortal(
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-md rounded-3xl border border-border bg-card p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black">Edit Permintaan Stok</h3>
                <button
                  type="button"
                  onClick={() => setEditRequestTarget(null)}
                  className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
                >
                  <X className="size-4" />
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                {editRequestTarget.outlet_name} · masih menunggu respon HQ.
              </p>
              {editRequestItems.map((item, idx) => (
                <div key={item.id || idx} className="space-y-2 rounded-2xl border border-border bg-muted/20 p-3">
                  <Input
                    value={item.item_name}
                    onChange={(e) => patchEditRequestItem(idx, { item_name: e.target.value })}
                    placeholder="Nama bahan"
                    className="h-9 rounded-xl text-xs font-bold"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={item.qty ? String(item.qty) : ""}
                      onChange={(e) =>
                        patchEditRequestItem(idx, {
                          qty: Number(sanitizeQuantityInput(e.target.value)) || 0,
                        })
                      }
                      className="h-9 rounded-xl text-xs font-bold"
                    />
                    <select
                      value={item.unit}
                      onChange={(e) => patchEditRequestItem(idx, { unit: e.target.value })}
                      className="h-9 rounded-xl border border-border bg-background px-2 text-xs font-bold"
                    >
                      {Array.from(new Set([item.unit, ...STOCK_REQUEST_UNIT_OPTIONS])).map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
              <Input
                value={editRequestNotes}
                onChange={(e) => setEditRequestNotes(e.target.value)}
                placeholder="Catatan permintaan"
                className="rounded-xl"
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={savingRequestEdit}
                  onClick={() => setEditRequestTarget(null)}
                  className="rounded-xl"
                >
                  Batal
                </Button>
                <Button
                  disabled={savingRequestEdit}
                  onClick={() => void handleSaveRequestEdit()}
                  className="rounded-xl font-bold gap-1.5"
                >
                  <Save className="size-3.5" />
                  {savingRequestEdit ? "Menyimpan…" : "Simpan Perubahan"}
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* MODAL: Tolak permintaan cabang + alasan wajib. */}
      {rejectTarget &&
        createPortal(
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-md rounded-3xl border border-border bg-card p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black">Tolak Permintaan Stok</h3>
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
                >
                  <X className="size-4" />
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                {rejectTarget.outlet_name} meminta {rejectTarget.item_name} (
                {Number(rejectTarget.qty)} {rejectTarget.unit}). Alasan akan tampil di POS cabang.
              </p>
              <Input
                value={rejectNotes}
                onChange={(e) => setRejectNotes(e.target.value)}
                placeholder="Contoh: stok gudang habis, ajukan minggu depan"
                className="rounded-xl"
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={busyRequest}
                  onClick={() => setRejectTarget(null)}
                  className="rounded-xl"
                >
                  Batal
                </Button>
                <Button
                  variant="destructive"
                  disabled={busyRequest || !rejectNotes.trim()}
                  onClick={() => void handleRejectRequest()}
                  className="rounded-xl font-bold"
                >
                  Tolak Permintaan
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * Tab "Permintaan Cabang": daftar permintaan stok dari POS dengan aksi 1-klik.
 * Nama cabang, bahan, jumlah, catatan urgent, dan waktu WIB selalu terlihat.
 */
function StockRequestsPanel({
  requests,
  inventoryItems,
  outlets,
  loading,
  error,
  busyRequestId,
  onApprove,
  onReject,
  onEdit,
}: {
  requests: StockRequestWithOutlet[];
  inventoryItems: InventoryItemDetail[];
  outlets: MenuOutletInfo[];
  loading: boolean;
  error: string | null;
  busyRequestId: string | null;
  onApprove: (request: StockRequestWithOutlet) => void;
  onReject: (request: StockRequestWithOutlet) => void;
  onEdit?: (request: StockRequestWithOutlet) => void;
}) {
  const pending = requests.filter((row) => row.status === "pending");
  const others = requests.filter((row) => row.status !== "pending");

  if (error) {
    return (
      <div className="rounded-2xl border border-border bg-muted/40 px-4 py-3 text-xs font-semibold text-muted-foreground">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="stock-requests-panel">
      <section className="rounded-[1.75rem] border border-border bg-card shadow-soft overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-black text-foreground">
            Menunggu Respon HQ
            <span className="ml-1.5 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-black text-primary-foreground tabular-nums">
              {pending.length}
            </span>
          </h2>
          {loading && <span className="text-[11px] text-muted-foreground">Memuat…</span>}
        </div>

        {pending.length === 0 ? (
          <p className="px-4 py-6 text-xs text-muted-foreground">
            Tidak ada permintaan cabang yang menunggu. Permintaan baru dari POS akan muncul di sini
            otomatis.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {pending.map((request) => (
              <li key={request.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                {(() => {
                  const sourceOutlet = chooseStockRequestOriginOutlet(outlets, request.outlet_id);
                  const sharedSource = inventoryItems.find(
                    (item) =>
                      !item.outlet_id &&
                      item.name.trim().toLocaleLowerCase() ===
                        request.item_name.trim().toLocaleLowerCase(),
                  );
                  const branchStock = getStockForRequest({
                    inventoryItems,
                    outletId: request.outlet_id,
                    inventoryItemId: request.inventory_item_id,
                    itemName: request.item_name,
                  });
                  const sourceStock = sharedSource
                    ? Number(sharedSource.stock)
                    : sourceOutlet
                      ? getStockForRequest({
                          inventoryItems,
                          outletId: sourceOutlet.id,
                          inventoryItemId: request.inventory_item_id,
                          itemName: request.item_name,
                        })
                      : null;
                  const formatStock = (stock: number | null) =>
                    stock === null
                      ? "Belum tersedia"
                      : `${new Intl.NumberFormat("id-ID").format(stock)} ${request.unit}`;

                  return (
                    <div className="w-full rounded-lg border border-border bg-muted/30 px-2.5 py-2 text-[0.6875rem] text-muted-foreground">
                      <span className="font-bold text-foreground">Stok cabang:</span>{" "}
                      {formatStock(branchStock)}
                      <span className="mx-1.5">·</span>
                      <span className="font-bold text-foreground">
                        Stok Gudang Pusat (HQ)
                        {sourceOutlet && !sharedSource ? ` / ${sourceOutlet.name}` : ""}:
                      </span>{" "}
                      {formatStock(sourceStock)}
                    </div>
                  );
                })()}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-black text-primary-foreground">
                      <Store className="size-2.5" />
                      {request.outlet_name}
                    </span>
                    {request.urgency === "urgent" && (
                      <span className="inline-flex items-center gap-0.5 rounded border border-destructive/40 bg-destructive/10 px-1 py-px text-[11px] font-black text-destructive">
                        Urgent
                      </span>
                    )}
                    <span className="text-[11px] text-muted-foreground">
                      {new Date(request.requested_at).toLocaleString("id-ID", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      WIB
                    </span>
                  </div>
                  <p className="text-sm font-bold text-foreground">
                    {request.item_name}{" "}
                    <span className="font-black text-primary">
                      {Number(request.qty)} {request.unit}
                    </span>
                  </p>
                  {request.notes && (
                    <p className="text-[11px] text-muted-foreground">{request.notes}</p>
                  )}
                  {request.requested_by_name && (
                    <p className="text-[11px] text-muted-foreground">
                      Pelapor: {request.requested_by_name}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {onEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onEdit(request)}
                      className="h-8 rounded-xl px-2.5 text-xs font-bold gap-1"
                    >
                      <Pencil className="size-3.5" />
                      Edit
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={busyRequestId === request.id}
                    onClick={() => onApprove(request)}
                    className="h-8 rounded-xl bg-primary px-2.5 text-xs font-bold text-primary-foreground gap-1"
                  >
                    <CheckCircle2 className="size-3.5" />
                    Setujui &amp; Kirim
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyRequestId === request.id}
                    onClick={() => onReject(request)}
                    className="h-8 rounded-xl px-2.5 text-xs font-bold"
                  >
                    <XCircle className="size-3.5" />
                    Tolak
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {others.length > 0 && (
        <section className="rounded-[1.75rem] border border-border bg-card shadow-soft overflow-hidden">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-black text-foreground">Sudah Diproses</h2>
          </div>
          <ul className="divide-y divide-border">
            {others.slice(0, 20).map((request) => (
              <li
                key={request.id}
                className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-xs"
              >
                <span className="font-bold text-foreground">{request.outlet_name}</span>
                <span className="text-muted-foreground">
                  {request.item_name} · {Number(request.qty)} {request.unit}
                </span>
                <span
                  className={`ml-auto rounded-md border px-1.5 py-0.5 text-[11px] font-black ${
                    request.status === "rejected" || request.status === "cancelled"
                      ? "border-border bg-muted text-muted-foreground"
                      : "border-success/30 bg-success-soft text-success"
                  }`}
                >
                  {STOCK_REQUEST_STATUS_LABEL[request.status]}
                </span>
                {request.review_notes && (
                  <span className="w-full text-[11px] text-muted-foreground">
                    Catatan HQ: {request.review_notes}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
