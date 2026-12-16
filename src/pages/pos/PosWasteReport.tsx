import { useCallback, useEffect, useMemo, useState } from "react";
import { ImagePlus, LoaderCircle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { compressPhotoToDataUrl } from "@/lib/photo-compress";
import {
  createWasteIdempotencyKeyStore,
  expandWasteBom,
  isWastePending,
} from "@/lib/waste-feature";
import { getMenuItems, resolveActiveBusinessId, type MenuItem } from "@/services/menu.service";
import { resolveActiveStaffOutlet } from "@/services/outlet.service";
import {
  getInventoryItems,
  getWasteRecords,
  submitWasteRecord,
  type InventoryItemDetail,
  type WasteRecordDetail,
} from "@/services/inventory.service";
import { pushEvents } from "@/services/push-notifications.service";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";

const REASONS = ["Expired", "Rusak", "Salah produksi", "Tumpah", "Makan Karyawan", "Lainnya"];

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Kesalahan tidak diketahui";
}

export function PosWasteReport() {
  const [inventory, setInventory] = useState<InventoryItemDetail[]>([]);
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [reports, setReports] = useState<WasteRecordDetail[]>([]);
  const [businessId, setBusinessId] = useState("");
  const [outletId, setOutletId] = useState("");
  const [outletName, setOutletName] = useState("");
  const [mode, setMode] = useState<"ingredient" | "menu">("ingredient");
  const [selectedId, setSelectedId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState(REASONS[0]!);
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [wasteIdempotency] = useState(() => createWasteIdempotencyKeyStore("pos"));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [bid, outlet, items, menuRows] = await Promise.all([
        resolveActiveBusinessId(),
        resolveActiveStaffOutlet(),
        getInventoryItems(),
        getMenuItems().catch(() => [] as MenuItem[]),
      ]);
      if (!outlet?.outletId) throw new Error("Outlet aktif belum terdeteksi");
      setBusinessId(bid);
      setOutletId(outlet.outletId);
      setOutletName(outlet.outletName || "Outlet");
      setInventory(items.filter((item) => !item.outlet_id || item.outlet_id === outlet.outletId));
      setMenus(menuRows.filter((item) => item.active));
      setReports(await getWasteRecords(bid));
    } catch (error: unknown) {
      toast.error("Gagal memuat laporan waste", { description: getErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const stopPushRefresh = listenForPushDataUpdated(() => void load());
    window.addEventListener("waste:updated", load);
    return () => {
      stopPushRefresh();
      window.removeEventListener("waste:updated", load);
    };
  }, [load]);

  const selectedIngredient = inventory.find((item) => item.id === selectedId);
  const selectedMenu = menus.find((item) => item.id === selectedId);
  const qty = Number(quantity.replace(",", "."));
  const wasteLines = useMemo(() => {
    if (mode === "ingredient") {
      return selectedIngredient && qty > 0
        ? [
            {
              inventory_item_id: selectedIngredient.id,
              item_name: selectedIngredient.name,
              quantity: qty,
              unit: selectedIngredient.unit,
              unit_cost: selectedIngredient.cost_price || 0,
            },
          ]
        : [];
    }
    if (!selectedMenu || qty <= 0) return [];
    const recipe = selectedMenu.recipe;
    try {
      return expandWasteBom(
        (recipe?.items || selectedMenu.recipe_items || []).flatMap((line) => {
          const item = inventory.find((candidate) => candidate.id === line.inventory_item_id);
          if (!line.inventory_item_id || !item) return [];
          return [
            {
              inventory_item_id: item.id,
              item_name: item.name,
              quantity: Number(line.quantity),
              unit: line.unit,
              inventory_unit: item.unit,
              yield_per_unit: item.yield_per_unit,
              yield_unit: item.yield_unit,
              unit_cost: item.cost_price,
            },
          ];
        }),
        qty,
        recipe?.yield_portions || 1,
      );
    } catch {
      return [];
    }
  }, [mode, selectedIngredient, selectedMenu, inventory, qty]);

  const estimatedLoss = wasteLines.reduce(
    (sum, line) => sum + line.quantity * (Number(line.unit_cost) || 0),
    0,
  );
  const pendingReports = reports.filter((report) => isWastePending(report.status || "approved"));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!outletId) {
      toast.error("Outlet aktif belum terdeteksi");
      return;
    }
    if (wasteLines.length === 0) {
      toast.error(mode === "menu" ? "Pilih menu dengan BOM yang lengkap" : "Pilih bahan baku");
      return;
    }
    setSubmitting(true);
    try {
      const saved = await submitWasteRecord({
        business_id: businessId,
        source: "pos",
        outlet_id: outletId,
        outlet_name: outletName,
        waste_mode: mode,
        inventory_item_id: mode === "ingredient" ? selectedId : undefined,
        menu_item_id: mode === "menu" ? selectedId : undefined,
        quantity: qty,
        reason,
        notes: notes.trim(),
        photo_data_url: photo || null,
        idempotency_key: wasteIdempotency.get(),
      });
      wasteIdempotency.clear();
      pushEvents.wasteReportCreated({
        businessId,
        outletId,
        outletName,
        entityId: saved.id,
        itemName: saved.item_name,
        qty,
        unit: saved.unit,
      });
      toast.success("Laporan waste terkirim dan menunggu persetujuan HQ");
      setQuantity("1");
      setNotes("");
      setPhoto("");
      await load();
    } catch (error: unknown) {
      toast.error("Laporan waste gagal dikirim", { description: getErrorMessage(error) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border bg-white p-4 shadow-xs dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2">
          <Trash2 className="size-4 text-[var(--brand-text)]" />
          <div>
            <h2 className="text-sm font-black">Laporkan Waste</h2>
            <p className="text-xs text-muted-foreground">
              {outletName} · stok tidak berkurang sebelum disetujui HQ
            </p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            {(["ingredient", "menu"] as const).map((nextMode) => (
              <button
                key={nextMode}
                type="button"
                onClick={() => {
                  setMode(nextMode);
                  setSelectedId("");
                }}
                className={`rounded-lg px-2 py-2 text-xs font-bold transition-all duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] ${mode === nextMode ? "bg-white text-[var(--brand-text)] shadow-sm dark:bg-slate-700" : "text-muted-foreground"}`}
              >
                {nextMode === "menu" ? "Per Menu (BOM)" : "Per Bahan Baku"}
              </button>
            ))}
          </div>
          <label className="block text-xs font-bold text-muted-foreground">
            {mode === "menu" ? "Menu" : "Bahan Baku"}
            <select
              key={mode}
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              required
              className="ios-data-enter mt-1 h-10 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="">Pilih...</option>
              {(mode === "menu" ? menus : inventory).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-bold text-muted-foreground">
              Jumlah
              <Input
                type="number"
                min="0.001"
                step="0.001"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                className="mt-1 rounded-xl"
                required
              />
            </label>
            <label className="text-xs font-bold text-muted-foreground">
              Alasan
              <select
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground"
              >
                {REASONS.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          {mode === "menu" && (
            <div className="rounded-xl border border-border bg-slate-50 p-3 text-xs dark:bg-slate-800/50">
              <p className="font-bold text-[var(--brand-text)]">Estimasi pengurangan BOM</p>
              {wasteLines.length ? (
                wasteLines.map((line) => (
                  <p key={line.inventory_item_id} className="mt-1 text-muted-foreground">
                    {line.item_name}: {line.quantity.toLocaleString("id-ID")} {line.unit}
                  </p>
                ))
              ) : (
                <p className="mt-1 text-muted-foreground">
                  Pilih menu dengan resep/BOM yang lengkap.
                </p>
              )}
            </div>
          )}
          <p className="text-xs font-bold text-muted-foreground">
            Estimasi kerugian: {formatRupiah(estimatedLoss)}
          </p>
          <Input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Catatan kejadian (opsional)"
            className="rounded-xl"
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <ImagePlus className="size-4 text-[var(--brand-text)]" /> Foto bukti opsional
            <input
              type="file"
              accept="image/*"
              className="max-w-[200px] text-xs"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) {
                  setPhoto("");
                  return;
                }
                try {
                  setPhoto(await compressPhotoToDataUrl(file, 1000, 0.72));
                } catch (error: unknown) {
                  toast.error("Foto gagal diproses", { description: getErrorMessage(error) });
                }
              }}
            />
          </label>
          {photo && (
            <img
              src={photo}
              alt="Pratinjau bukti waste"
              className="max-h-32 rounded-lg border border-border object-contain"
            />
          )}
          <Button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[var(--brand-primary)] text-white hover:bg-emerald-800"
          >
            {submitting ? (
              <>
                <LoaderCircle className="mr-2 size-4 animate-spin" /> Mengirim...
              </>
            ) : (
              "Kirim untuk Persetujuan HQ"
            )}
          </Button>
        </form>
      </section>

      <section className="rounded-2xl border border-border bg-white p-4 shadow-xs dark:bg-slate-900">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-black">Riwayat Waste</h2>
          {pendingReports.length > 0 && (
            <span
              aria-label="Laporan waste menunggu persetujuan"
              className="size-2.5 rounded-full bg-[var(--brand-primary)]"
            />
          )}
        </div>
        {loading ? (
          <p className="text-xs text-muted-foreground">Memuat riwayat...</p>
        ) : reports.length === 0 ? (
          <p className="text-xs text-muted-foreground">Belum ada laporan waste.</p>
        ) : (
          reports.map((report) => (
            <div
              key={report.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2.5"
            >
              <div>
                <p className="text-xs font-bold">
                  {report.item_name} · {report.quantity} {report.unit}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {report.reason} · {new Date(report.created_at).toLocaleString("id-ID")}
                </p>
                {report.approval_reason && (
                  <p className="text-[11px] text-muted-foreground">
                    Catatan HQ: {report.approval_reason}
                  </p>
                )}
                {report.photo_url && (
                  <a
                    className="text-[11px] font-bold text-primary underline"
                    href={report.photo_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Lihat foto
                  </a>
                )}
              </div>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold dark:bg-slate-800">
                {report.status === "rejected"
                  ? "Ditolak"
                  : report.status === "approved"
                    ? "Disetujui"
                    : "Menunggu HQ"}
              </span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
