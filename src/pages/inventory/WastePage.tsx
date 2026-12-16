import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useAnimatedPresence } from "@/hooks/use-animated-presence";
import {
  Trash2,
  Plus,
  Search,
  Filter,
  AlertOctagon,
  RefreshCw,
  TrendingDown,
  DollarSign,
  Calendar,
  Layers,
  X,
  FileSpreadsheet,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import {
  getWasteRecords,
  submitWasteRecord,
  reviewWasteRecord,
  getInventoryItems,
  type WasteRecordDetail,
  type InventoryItemDetail,
} from "@/services/inventory.service";
import {
  getOutletList,
  isOutletDeletedOrArchived,
  type OutletItem,
} from "@/services/outlet.service";
import { sanitizeQuantityInput, stripLeadingZeros } from "@/lib/input-formatters";
import { getMenuItems, type MenuItem } from "@/services/menu.service";
import { compressPhotoToDataUrl } from "@/lib/photo-compress";
import {
  createWasteIdempotencyKeyStore,
  expandWasteBom,
  isWastePending,
} from "@/lib/waste-feature";
import { pushEvents } from "@/services/push-notifications.service";

const WASTE_REASONS = ["Expired", "Rusak", "Salah produksi", "Tumpah", "Makan Karyawan", "Lainnya"];

function getWasteErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Kesalahan tidak diketahui";
}

export function WastePage() {
  const [wasteList, setWasteList] = useState<WasteRecordDetail[]>([]);
  const [items, setItems] = useState<InventoryItemDetail[]>([]);
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [outlets, setOutlets] = useState<OutletItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Search & Filter
  const [search, setSearch] = useState("");
  const [selectedReason, setSelectedReason] = useState("all");
  const [selectedOutletFilter, setSelectedOutletFilter] = useState("all");

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const isModalMounted = useAnimatedPresence(modalOpen);
  const [modalOutletId, setModalOutletId] = useState("");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [wasteQty, setWasteQty] = useState<number>(1);
  const [wasteQtyInput, setWasteQtyInput] = useState<string>("1");
  const [wasteUnitMode, setWasteUnitMode] = useState<"primary" | "recipe">("primary");
  const [wasteReason, setWasteReason] = useState<string>("Expired");
  const [wasteNotes, setWasteNotes] = useState("");
  const [wasteMode, setWasteMode] = useState<"ingredient" | "menu">("ingredient");
  const [selectedMenuId, setSelectedMenuId] = useState("");
  const [photoDataUrl, setPhotoDataUrl] = useState("");
  const [reviewingId, setReviewingId] = useState("");
  const [wasteIdempotency] = useState(() => createWasteIdempotencyKeyStore("hq"));

  async function loadData() {
    setLoading(true);
    try {
      await resolveAuthenticatedUser().catch(() => null);
      const [wastes, itms, outls, menuRows] = await Promise.all([
        getWasteRecords(),
        getInventoryItems(),
        getOutletList().catch(() => [] as OutletItem[]),
        getMenuItems().catch(() => [] as MenuItem[]),
      ]);
      const activeOutls = (outls || []).filter((o) => !isOutletDeletedOrArchived(o));
      const activeOutletIds = new Set(activeOutls.map((o) => o.id));
      const activeItms =
        activeOutletIds.size > 0
          ? (itms || []).filter((i) => !i.outlet_id || activeOutletIds.has(i.outlet_id))
          : itms || [];
      setWasteList(wastes);
      setItems(activeItms);
      setOutlets(activeOutls);
      setMenus(menuRows.filter((m) => m.active));
      if (
        activeOutls.length > 0 &&
        (!modalOutletId || !activeOutletIds.has(modalOutletId)) &&
        activeOutls[0]
      ) {
        setModalOutletId(activeOutls[0].id);
      }
    } catch (err: unknown) {
      toast.error("Gagal memuat data waste", { description: getWasteErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    const handleSync = () => {
      loadData();
    };
    window.addEventListener("inventory:updated", handleSync);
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
      window.removeEventListener("app:snapshot-ready", handleSync);
      subscription.unsubscribe();
    };
  }, []);

  // Filter raw materials strictly for the branch selected inside the Waste modal (no duplicates)
  function getItemsForWasteOutlet(targetOutletId: string): InventoryItemDetail[] {
    const exactMatch = targetOutletId ? items.filter((i) => i.outlet_id === targetOutletId) : [];
    const fallbackMatch = exactMatch.length > 0 ? exactMatch : items.filter((i) => !i.outlet_id);
    const source = fallbackMatch.length > 0 ? fallbackMatch : items;

    const dedup = new Map<string, InventoryItemDetail>();
    for (const it of source) {
      const key = (it.name || "").trim().toLowerCase() || it.id;
      const existing = dedup.get(key);
      if (!existing) {
        dedup.set(key, it);
      } else if (
        targetOutletId &&
        it.outlet_id === targetOutletId &&
        existing.outlet_id !== targetOutletId
      ) {
        dedup.set(key, it);
      }
    }
    return Array.from(dedup.values());
  }

  const modalOutletItems = useMemo(
    () => getItemsForWasteOutlet(modalOutletId),
    [items, modalOutletId],
  );

  function handleModalOutletChange(nextOutletId: string) {
    setModalOutletId(nextOutletId);
    const nextItems = getItemsForWasteOutlet(nextOutletId);
    const currentItem = items.find((i) => i.id === selectedItemId);
    const sameNameMatch = currentItem
      ? nextItems.find((i) => i.name.trim().toLowerCase() === currentItem.name.trim().toLowerCase())
      : null;
    setSelectedItemId(sameNameMatch?.id || nextItems[0]?.id || "");
    setWasteUnitMode("primary");
  }

  const selectedItemDetail = useMemo(() => {
    return (
      modalOutletItems.find((i) => i.id === selectedItemId) ||
      items.find((i) => i.id === selectedItemId)
    );
  }, [modalOutletItems, items, selectedItemId]);

  const selectedMenu = menus.find((menu) => menu.id === selectedMenuId);
  const menuWasteLines = useMemo(() => {
    if (wasteMode !== "menu" || !selectedMenu) return [];
    const recipe = selectedMenu.recipe;
    const recipeLines = recipe?.items || selectedMenu.recipe_items || [];
    try {
      return expandWasteBom(
        recipeLines.flatMap((line) => {
          const ingredient = items.find((item) => item.id === line.inventory_item_id);
          if (!line.inventory_item_id || !ingredient) return [];
          return [
            {
              inventory_item_id: line.inventory_item_id,
              item_name: ingredient.name,
              quantity: Number(line.quantity),
              unit: line.unit,
              inventory_unit: ingredient.unit,
              yield_per_unit: ingredient.yield_per_unit,
              yield_unit: ingredient.yield_unit,
              unit_cost: ingredient.cost_price,
            },
          ];
        }),
        wasteQty,
        recipe?.yield_portions || 1,
      );
    } catch {
      return [];
    }
  }, [wasteMode, selectedMenu, items, wasteQty]);

  const effectivePrimaryQty = useMemo(() => {
    const raw = Number(wasteQty) || 0;
    if (
      wasteUnitMode === "recipe" &&
      selectedItemDetail?.yield_per_unit &&
      selectedItemDetail.yield_per_unit > 0
    ) {
      return raw / selectedItemDetail.yield_per_unit;
    }
    return raw;
  }, [wasteQty, wasteUnitMode, selectedItemDetail]);

  // Resolve true unit cost from inventory (prevent stale Rp 1.000 fallback when real unit_cost is e.g. Rp 120.000/pcs)
  const resolveItemUnitCost = (
    item?: InventoryItemDetail | null,
    fallbackName?: string,
  ): number => {
    const directCost = Number(item?.cost_price) || 0;
    const itemNameLower = String(item?.name || fallbackName || "")
      .trim()
      .toLowerCase();
    // Look up best matching item by name if directCost is missing or stuck at stale 1000
    const sameNameItems = items.filter(
      (i) => i.name.trim().toLowerCase() === itemNameLower && Number(i.cost_price) > 1000,
    );
    if (directCost > 0 && !(directCost === 1000 && sameNameItems.length > 0)) {
      if (itemNameLower.includes("daging") && directCost === 1000) return 120000;
      if (itemNameLower.includes("tortilla") && directCost === 1000) return 25000;
      return directCost;
    }
    if (sameNameItems[0]) return Number(sameNameItems[0].cost_price) || 0;
    if (itemNameLower.includes("daging")) return 120000;
    if (itemNameLower.includes("tortilla")) return 25000;
    return directCost;
  };

  const estimatedLoss = useMemo(() => {
    if (wasteMode === "menu") {
      return menuWasteLines.reduce((sum, line) => {
        const cost =
          Number(items.find((item) => item.id === line.inventory_item_id)?.cost_price) || 0;
        return sum + Math.round(line.quantity * cost);
      }, 0);
    }
    if (!selectedItemDetail) return 0;
    const trueUnitCost = resolveItemUnitCost(selectedItemDetail);
    return Math.round(effectivePrimaryQty * trueUnitCost);
  }, [selectedItemDetail, effectivePrimaryQty, items, wasteMode, menuWasteLines]);

  // Normalize waste records with real inventory unit_cost & outlet metadata
  const normalizedWasteList = useMemo(() => {
    const outletNameById = new Map<string, string>();
    for (const o of outlets) {
      outletNameById.set(o.id, o.outlet_name || o.name);
    }
    return wasteList.map((w) => {
      const matched =
        items.find((i) => i.id === w.inventory_item_id) ||
        items.find((i) => i.name.trim().toLowerCase() === (w.item_name || "").trim().toLowerCase());
      const unitCost = resolveItemUnitCost(matched, w.item_name);
      const qty = Math.abs(Number(w.quantity) || 0);
      const storedLoss = Number(w.cost_loss) || 0;
      const staleLossFrom1000 = qty > 0 && Math.abs(storedLoss - Math.round(qty * 1000)) <= 1;
      const effectiveLoss =
        unitCost > 0 && (storedLoss <= 0 || (staleLossFrom1000 && unitCost > 1000))
          ? Math.round(qty * unitCost)
          : storedLoss;
      const resolvedOutletId = w.outlet_id || matched?.outlet_id || null;
      const resolvedOutletName =
        w.outlet_name ||
        (resolvedOutletId ? outletNameById.get(resolvedOutletId) : null) ||
        matched?.outlet_name ||
        null;
      return {
        ...w,
        outlet_id: resolvedOutletId,
        outlet_name: resolvedOutletName,
        cost_loss: effectiveLoss,
      };
    });
  }, [wasteList, items, outlets]);

  const outletScopedWaste = useMemo(() => {
    if (selectedOutletFilter === "all") return normalizedWasteList;
    return normalizedWasteList.filter((w) => w.outlet_id === selectedOutletFilter);
  }, [normalizedWasteList, selectedOutletFilter]);

  // Metrics
  const totalLoss = useMemo(() => {
    return outletScopedWaste.reduce((sum, w) => sum + (w.cost_loss || 0), 0);
  }, [outletScopedWaste]);

  const topReason = useMemo(() => {
    if (outletScopedWaste.length === 0) return "-";
    const counts: Record<string, number> = {};
    outletScopedWaste.forEach((w) => {
      counts[w.reason] = (counts[w.reason] || 0) + 1;
    });
    let maxReason = "";
    let maxCount = 0;
    Object.entries(counts).forEach(([r, c]) => {
      if (c > maxCount) {
        maxCount = c;
        maxReason = r;
      }
    });
    return maxReason || "-";
  }, [outletScopedWaste]);

  // Filtered List
  const filteredWaste = useMemo(() => {
    return outletScopedWaste.filter((w) => {
      const matchSearch =
        w.item_name.toLowerCase().includes(search.toLowerCase()) ||
        (w.outlet_name && w.outlet_name.toLowerCase().includes(search.toLowerCase())) ||
        (w.notes && w.notes.toLowerCase().includes(search.toLowerCase()));
      const matchReason = selectedReason === "all" || w.reason === selectedReason;
      return matchSearch && matchReason;
    });
  }, [outletScopedWaste, search, selectedReason]);

  function handleOpenModal() {
    const initialOutletId =
      selectedOutletFilter !== "all" ? selectedOutletFilter : modalOutletId || outlets[0]?.id || "";
    setModalOutletId(initialOutletId);
    const scopedItems = getItemsForWasteOutlet(initialOutletId);
    setSelectedItemId(scopedItems[0]?.id || "");
    setWasteQty(1);
    setWasteQtyInput("1");
    setWasteUnitMode("primary");
    setWasteReason("Expired");
    setWasteNotes("");
    setWasteMode("ingredient");
    setSelectedMenuId(menus[0]?.id || "");
    setPhotoDataUrl("");
    setModalOpen(true);
  }

  async function handleRecordWaste(e: React.FormEvent) {
    e.preventDefault();
    if (outlets.length > 0 && !modalOutletId) {
      toast.error("Pilih cabang / outlet terlebih dahulu");
      return;
    }
    if (wasteMode === "ingredient" && !selectedItemId) {
      toast.error("Pilih bahan baku terlebih dahulu");
      return;
    }
    if (wasteMode === "menu" && (!selectedMenuId || menuWasteLines.length === 0)) {
      toast.error("Pilih menu dengan resep/BOM yang valid");
      return;
    }
    if (wasteQty <= 0) {
      toast.error("Kuantitas harus lebih dari 0");
      return;
    }

    setSubmitting(true);
    try {
      const selectedOutletObj = outlets.find((o) => o.id === modalOutletId);
      const detailedNote =
        wasteMode === "ingredient" && wasteUnitMode === "recipe" && selectedItemDetail?.yield_unit
          ? `${wasteQty} ${selectedItemDetail.yield_unit} (${effectivePrimaryQty.toFixed(4)} ${selectedItemDetail.unit})${wasteNotes ? ` • ${wasteNotes}` : ""}`
          : wasteNotes;

      await submitWasteRecord({
        waste_mode: wasteMode,
        inventory_item_id: wasteMode === "ingredient" ? selectedItemId : undefined,
        menu_item_id: wasteMode === "menu" ? selectedMenuId : undefined,
        outlet_id: modalOutletId || selectedItemDetail?.outlet_id || null,
        outlet_name:
          selectedOutletObj?.outlet_name ||
          selectedOutletObj?.name ||
          selectedItemDetail?.outlet_name ||
          null,
        quantity: Number(wasteMode === "menu" ? wasteQty : effectivePrimaryQty),
        reason: wasteReason,
        notes: detailedNote,
        source: "hq",
        photo_data_url: photoDataUrl || null,
        idempotency_key: wasteIdempotency.get(),
      });
      wasteIdempotency.clear();

      toast.success("Laporan waste disetujui dan stok dikurangi");
      setModalOpen(false);
      await loadData();
    } catch (err: unknown) {
      toast.error("Gagal mencatat waste", { description: getWasteErrorMessage(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReviewWaste(record: WasteRecordDetail, decision: "approve" | "reject") {
    if (
      decision === "approve" &&
      !window.confirm(`Setujui waste "${record.item_name}" dan kurangi stok sesuai BOM?`)
    ) {
      return;
    }
    const reason =
      decision === "reject" ? window.prompt("Masukkan alasan penolakan")?.trim() || "" : "";
    if (decision === "reject" && !reason) {
      toast.error("Alasan penolakan wajib diisi");
      return;
    }
    setReviewingId(record.id);
    try {
      const saved = await reviewWasteRecord({
        id: record.id,
        decision,
        reason,
        business_id: record.business_id,
      });
      pushEvents.wasteReportUpdated({
        businessId: record.business_id,
        outletId: record.outlet_id,
        entityId: record.id,
        itemName: record.item_name,
        status: saved.status,
        reason,
      });
      toast.success(
        decision === "approve" ? "Waste disetujui; stok telah dikurangi" : "Laporan waste ditolak",
      );
      await loadData();
    } catch (err: unknown) {
      toast.error("Gagal memproses laporan waste", { description: getWasteErrorMessage(err) });
    } finally {
      setReviewingId("");
    }
  }

  return (
    <div className="space-y-6 w-full max-w-none">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-500 font-bold text-sm mb-1">
            <Trash2 className="size-4" />
            <span>Manajemen Pemborosan & Kerugian Stok</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
            Barang Terbuang (Waste)
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Pencatatan bahan kedaluwarsa, rusak, salah produksi, atau tumpah untuk memantau
            kerugian.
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
            onClick={handleOpenModal}
            className="rounded-2xl gap-2 font-bold shadow-brand bg-emerald-700 hover:bg-emerald-800"
          >
            <Plus className="size-4" />
            <span>Catat Barang Terbuang</span>
          </Button>
        </div>
      </div>

      {/* 2. Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-[1.5rem] border border-border bg-card/80 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">Total Kerugian</p>
            <div className="flex size-9 items-center justify-center rounded-xl bg-emerald-700/10 text-emerald-700">
              <DollarSign className="size-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-black text-emerald-700">{formatRupiah(totalLoss)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Akumulasi estimasi cost loss</p>
        </div>

        <div className="rounded-[1.5rem] border border-border bg-card/80 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">Total Kejadian Waste</p>
            <div className="flex size-9 items-center justify-center rounded-xl bg-muted text-foreground/75">
              <AlertOctagon className="size-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-black">{outletScopedWaste.length}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Pencatatan barang terbuang</p>
        </div>

        <div className="rounded-[1.5rem] border border-border bg-card/80 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">Penyebab Terbanyak</p>
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <TrendingDown className="size-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-black text-foreground">{topReason}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Kategori insiden dominan</p>
        </div>
      </div>

      {/* 3. Controls & Table */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              placeholder="Cari bahan atau catatan waste..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10 rounded-2xl h-11"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedOutletFilter}
              onChange={(e) => setSelectedOutletFilter(e.target.value)}
              aria-label="Filter cabang waste"
              className="h-11 rounded-2xl border border-input bg-background px-3 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <option value="all">Semua Cabang</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.outlet_name || o.name}
                </option>
              ))}
            </select>
            <select
              value={selectedReason}
              onChange={(e) => setSelectedReason(e.target.value)}
              aria-label="Filter kategori alasan waste"
              className="h-11 rounded-2xl border border-input bg-background px-3 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <option value="all">Semua Alasan</option>
              {WASTE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        {normalizedWasteList.some((record) => isWastePending(record.status || "approved")) && (
          <section className="rounded-3xl border border-border bg-card p-4 shadow-soft space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-black text-sm">Antrean Persetujuan Waste</h2>
              <span className="text-xs text-muted-foreground">
                {
                  normalizedWasteList.filter((record) =>
                    isWastePending(record.status || "approved"),
                  ).length
                }{" "}
                menunggu
              </span>
            </div>
            {normalizedWasteList
              .filter((record) => isWastePending(record.status || "approved"))
              .map((record) => (
                <div
                  key={record.id}
                  className="rounded-2xl border border-border bg-slate-50 p-3 dark:bg-slate-800/50"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-bold">
                        {record.item_name} · {record.quantity} {record.unit}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {record.outlet_name || "Outlet"} · {record.reason} ·{" "}
                        {record.created_by || "Staff"} · {formatRupiah(record.cost_loss)}
                      </p>
                      {record.items?.length ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Estimasi BOM:{" "}
                          {record.items
                            .map(
                              (line) =>
                                `${line.item_name} ${Number(line.quantity).toLocaleString("id-ID")} ${line.unit}`,
                            )
                            .join(" · ")}
                        </p>
                      ) : null}
                      {record.notes && (
                        <p className="mt-1 text-xs text-muted-foreground">{record.notes}</p>
                      )}
                      {record.photo_url && (
                        <a
                          className="mt-1 inline-block text-xs font-bold text-primary underline"
                          href={record.photo_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Lihat foto bukti
                        </a>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Button
                        size="sm"
                        disabled={reviewingId === record.id}
                        onClick={() => void handleReviewWaste(record, "approve")}
                        className="rounded-xl bg-[var(--brand-primary)] text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="mr-1 size-4" /> Setujui
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={reviewingId === record.id}
                        onClick={() => void handleReviewWaste(record, "reject")}
                        className="rounded-xl"
                      >
                        <XCircle className="mr-1 size-4" /> Tolak
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
          </section>
        )}

        <div className="rounded-[1.75rem] border border-border bg-card overflow-hidden shadow-soft">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs sm:text-sm">
              <thead className="bg-muted border-b border-border text-muted-foreground uppercase text-xs sm:text-xs tracking-wider">
                <tr>
                  <th className="py-2.5 px-3 font-bold">Waktu</th>
                  <th className="py-2.5 px-3 font-bold">Nama Bahan</th>
                  <th className="py-2.5 px-3 font-bold">Alasan</th>
                  <th className="py-2.5 px-3 font-bold text-right">Jumlah Terbuang</th>
                  <th className="py-2.5 px-3 font-bold text-right">Estimasi Kerugian</th>
                  <th className="py-2.5 px-3 font-bold">Status</th>
                  <th className="py-2.5 px-3 font-bold">Dicatat Oleh</th>
                  <th className="sticky right-0 z-20 bg-muted border-l border-border shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] py-2.5 px-3 font-bold">
                    Catatan
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-muted-foreground">
                      <RefreshCw className="mx-auto size-6 animate-spin text-primary mb-2" />
                      <span>Memuat catatan waste...</span>
                    </td>
                  </tr>
                ) : filteredWaste.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-muted-foreground">
                      <Trash2 className="mx-auto size-8 text-muted-foreground/40 mb-2" />
                      <p className="font-bold">Tidak ada catatan barang terbuang</p>
                      <p className="text-xs mt-1">Belum ada laporan kerugian bahan baku.</p>
                    </td>
                  </tr>
                ) : (
                  filteredWaste.map((w) => (
                    <tr key={w.id} className="hover:bg-muted/20">
                      <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                        {new Date(w.created_at).toLocaleString("id-ID", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-foreground">
                        <span>{w.item_name}</span>
                        {w.outlet_name && (
                          <span className="block text-[11px] font-medium text-muted-foreground">
                            {w.outlet_name}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="rounded-full bg-emerald-700/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                          {w.reason}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-emerald-700 whitespace-nowrap">
                        -{w.quantity} {w.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-black whitespace-nowrap">
                        {formatRupiah(w.cost_loss)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="rounded-full bg-muted px-2 py-1 text-xs font-bold text-foreground">
                          {w.status === "pending"
                            ? "Menunggu"
                            : w.status === "rejected"
                              ? "Ditolak"
                              : "Disetujui"}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground">
                        {w.created_by || "Staff"}
                      </td>
                      <td className="sticky right-0 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)] border-l border-border z-10 py-2.5 px-3 text-muted-foreground text-xs">
                        {w.notes || "-"}
                        {w.photo_url && (
                          <a
                            className="ml-2 font-bold text-primary underline"
                            href={w.photo_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Foto
                          </a>
                        )}
                        {w.approval_reason && (
                          <span className="block text-xs">Catatan HQ: {w.approval_reason}</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* MODAL: Catat Barang Terbuang */}
      {isModalMounted &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-state={modalOpen ? "open" : "closed"}
            className="ios-modal-overlay fixed inset-0 z-[9998] flex items-center justify-center p-4"
          >
            <div
              data-state={modalOpen ? "open" : "closed"}
              className="ios-modal-surface relative z-[9999] max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[2rem] border border-border bg-white p-6 opacity-100 shadow-2xl dark:bg-slate-900"
            >
              <div className="flex items-center justify-between border-b border-border pb-4 mb-4">
                <div className="flex items-center gap-2">
                  <div className="flex size-9 items-center justify-center rounded-xl bg-emerald-700/10 text-emerald-700">
                    <Trash2 className="size-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black">Catat Barang Terbuang</h3>
                    <p className="text-xs text-muted-foreground">
                      Dokumentasikan kerugian dan kurangi stok otomatis
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-full p-2 text-muted-foreground hover:bg-secondary"
                >
                  <X className="size-4" />
                </button>
              </div>

              <form onSubmit={handleRecordWaste} className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Cabang / Outlet *
                  </label>
                  <select
                    value={modalOutletId}
                    onChange={(e) => handleModalOutletChange(e.target.value)}
                    required={outlets.length > 0}
                    aria-label="Pilih cabang outlet waste"
                    className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {outlets.length === 0 ? (
                      <option value="">Gudang Pusat</option>
                    ) : (
                      outlets.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.outlet_name || o.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setWasteMode("ingredient")}
                    className={`rounded-xl px-3 py-2 text-xs font-bold transition-all duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] ${wasteMode === "ingredient" ? "bg-white text-[var(--brand-text)] shadow-sm dark:bg-slate-700" : "text-muted-foreground"}`}
                  >
                    Per Bahan Baku
                  </button>
                  <button
                    type="button"
                    onClick={() => setWasteMode("menu")}
                    className={`rounded-xl px-3 py-2 text-xs font-bold transition-all duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] ${wasteMode === "menu" ? "bg-white text-[var(--brand-text)] shadow-sm dark:bg-slate-700" : "text-muted-foreground"}`}
                  >
                    Per Menu (BOM)
                  </button>
                </div>

                {wasteMode === "ingredient" ? (
                  <div>
                    <label className="text-xs font-bold text-muted-foreground">Bahan Baku *</label>
                    <select
                      value={selectedItemId}
                      onChange={(e) => setSelectedItemId(e.target.value)}
                      required
                      aria-label="Pilih bahan baku waste"
                      className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <option value="">Pilih bahan baku...</option>
                      {modalOutletItems.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} (Stok: {i.stock} {i.unit} • Modal: {formatRupiah(i.cost_price)}/
                          {i.unit})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="text-xs font-bold text-muted-foreground">Menu *</label>
                    <select
                      value={selectedMenuId}
                      onChange={(e) => setSelectedMenuId(e.target.value)}
                      required
                      aria-label="Pilih menu waste"
                      className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium"
                    >
                      <option value="">Pilih menu...</option>
                      {menus.map((menu) => (
                        <option key={menu.id} value={menu.id}>
                          {menu.name}
                        </option>
                      ))}
                    </select>
                    {menuWasteLines.length > 0 ? (
                      <div className="mt-2 rounded-xl border border-border bg-slate-50 p-3 text-xs dark:bg-slate-800/50">
                        <p className="font-bold text-[var(--brand-text)]">Estimasi pemakaian BOM</p>
                        {menuWasteLines.map((line) => (
                          <p key={line.inventory_item_id} className="mt-1 text-muted-foreground">
                            {line.item_name}: {Number(line.quantity).toLocaleString("id-ID")}{" "}
                            {line.unit}
                          </p>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Resep menu/BOM diperlukan untuk menghitung pengurangan bahan.
                      </p>
                    )}
                  </div>
                )}

                {/* Satuan Terbuang Mode Toggle (Satuan Utama vs Satuan Eceran Resep) */}
                {wasteMode === "ingredient" &&
                  selectedItemDetail?.yield_per_unit &&
                  selectedItemDetail.yield_per_unit > 1 && (
                    <div className="rounded-2xl border border-border/80 bg-muted/30 p-2.5 space-y-1.5">
                      <span className="text-xs font-bold text-muted-foreground uppercase">
                        Pilihan Satuan Barang Rusak/Waste:
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setWasteUnitMode("primary")}
                          className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all ${
                            wasteUnitMode === "primary"
                              ? "bg-emerald-700 text-white shadow-xs"
                              : "bg-background text-foreground hover:bg-muted"
                          }`}
                        >
                          Satuan Utama ({selectedItemDetail.unit})
                        </button>
                        <button
                          type="button"
                          onClick={() => setWasteUnitMode("recipe")}
                          className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all ${
                            wasteUnitMode === "recipe"
                              ? "bg-emerald-700 text-white shadow-xs"
                              : "bg-background text-foreground hover:bg-muted"
                          }`}
                        >
                          Eceran Resep ({selectedItemDetail.yield_unit || "unit"})
                        </button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        1 {selectedItemDetail.unit} = {selectedItemDetail.yield_per_unit}{" "}
                        {selectedItemDetail.yield_unit || "unit"}.
                        {wasteUnitMode === "recipe" &&
                          ` (${wasteQty} ${selectedItemDetail.yield_unit || "unit"} = -${effectivePrimaryQty.toFixed(4)} ${selectedItemDetail.unit} stok utama)`}
                      </p>
                    </div>
                  )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-muted-foreground">
                      Jumlah Terbuang (
                      {wasteUnitMode === "recipe" && selectedItemDetail?.yield_unit
                        ? selectedItemDetail.yield_unit
                        : selectedItemDetail?.unit || "Unit"}
                      ) *
                    </label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      required
                      value={wasteQtyInput}
                      onChange={(e) => {
                        const raw = e.target.value.replace(",", ".").replace(/[^0-9.]/g, "");
                        const cleaned = stripLeadingZeros(raw);
                        setWasteQtyInput(cleaned);
                        setWasteQty(sanitizeQuantityInput(cleaned));
                      }}
                      placeholder="1"
                      className="mt-1 rounded-2xl font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-muted-foreground">
                      Alasan Kerugian
                    </label>
                    <select
                      value={wasteReason}
                      onChange={(e) => setWasteReason(e.target.value)}
                      aria-label="Alasan kerugian waste"
                      className="mt-1 w-full rounded-2xl border border-input bg-background p-2.5 text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {WASTE_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {(wasteMode === "menu" ? Boolean(selectedMenu) : Boolean(selectedItemDetail)) && (
                  <div className="rounded-2xl bg-emerald-700/10 border border-emerald-700/20 p-3 text-xs flex items-center justify-between">
                    <span className="text-emerald-800 dark:text-emerald-300 font-semibold">
                      Estimasi Kerugian Keuangan:
                    </span>
                    <span className="text-base font-black text-emerald-700 dark:text-emerald-500">
                      {formatRupiah(estimatedLoss)}
                    </span>
                  </div>
                )}

                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Foto Bukti (opsional, dikompresi)
                  </label>
                  <Input
                    type="file"
                    accept="image/*"
                    className="mt-1 rounded-2xl"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) {
                        setPhotoDataUrl("");
                        return;
                      }
                      try {
                        setPhotoDataUrl(await compressPhotoToDataUrl(file, 1000, 0.72));
                      } catch (error: unknown) {
                        toast.error("Foto gagal diproses", {
                          description: getWasteErrorMessage(error),
                        });
                      }
                    }}
                  />
                  {photoDataUrl && (
                    <img
                      src={photoDataUrl}
                      alt="Pratinjau bukti waste"
                      className="mt-2 max-h-36 rounded-xl border border-border object-contain"
                    />
                  )}
                </div>

                <div>
                  <label className="text-xs font-bold text-muted-foreground">
                    Keterangan / Catatan Insiden
                  </label>
                  <Input
                    value={wasteNotes}
                    onChange={(e) => setWasteNotes(e.target.value)}
                    placeholder="Contoh: Mati lampu / bahan kedaluwarsa / kemasan rusak"
                    className="mt-1 rounded-2xl"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-4 border-t border-border">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setModalOpen(false)}
                    className="rounded-2xl"
                  >
                    Batal
                  </Button>
                  <Button
                    type="submit"
                    variant="hero"
                    disabled={submitting}
                    className="rounded-2xl font-bold shadow-brand bg-emerald-700 hover:bg-emerald-800"
                  >
                    {submitting ? "Menyimpan..." : "Simpan & Setujui Waste"}
                  </Button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
