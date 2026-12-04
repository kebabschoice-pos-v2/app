import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { X, Plus, RefreshCw, Table as TableIcon, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { OutletItem } from "@/services/outlet.service";
import { parseOutletOperationalConfig } from "@/lib/outlet-operational-config";
import {
  deleteOutletTable,
  generateOutletTables,
  listOutletTables,
  upsertOutletTable,
} from "@/services/table-bill.service";
import type { OutletTableRecord } from "@/lib/open-bill-types";

export function OutletTablesManageModal({
  outlet,
  open,
  onClose,
}: {
  outlet: OutletItem | null;
  open: boolean;
  onClose: () => void;
}) {
  const op = useMemo(
    () => (outlet ? parseOutletOperationalConfig(outlet) : null),
    [outlet],
  );
  const [tables, setTables] = useState<OutletTableRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [genCount, setGenCount] = useState(10);
  const [genZone, setGenZone] = useState("Indoor");
  const [form, setForm] = useState({
    table_number: "",
    table_name: "",
    zone: "Indoor",
    capacity: 4,
  });

  const reload = useCallback(async () => {
    if (!outlet?.id || !outlet.business_id) return;
    setLoading(true);
    try {
      const rows = await listOutletTables(outlet.id, outlet.business_id);
      setTables(rows);
    } finally {
      setLoading(false);
    }
  }, [outlet]);

  useEffect(() => {
    if (open && outlet) void reload();
  }, [open, outlet, reload]);

  if (!open || !outlet) return null;

  const tableMgmtOn = Boolean(op?.enable_table_management);

  async function handleAddTable() {
    if (!outlet?.business_id) return;
    const num = form.table_number.trim();
    if (!num) {
      toast.error("Nomor meja wajib diisi");
      return;
    }
    const saved = await upsertOutletTable({
      business_id: outlet.business_id,
      outlet_id: outlet.id,
      table_number: num,
      table_name: form.table_name.trim() || `Meja ${num}`,
      zone: form.zone || "Indoor",
      capacity: Math.max(1, Number(form.capacity) || 4),
      status: "available",
      is_active: true,
    });
    if (saved) {
      toast.success("Meja disimpan");
      setForm({ table_number: "", table_name: "", zone: form.zone, capacity: 4 });
      void reload();
    } else {
      toast.message("Meja disimpan lokal (offline / migrasi belum dijalankan)");
      void reload();
    }
  }

  async function handleGenerate() {
    if (!outlet?.business_id) return;
    const n = Math.min(50, Math.max(1, Number(genCount) || 1));
    await generateOutletTables({
      businessId: outlet.business_id,
      outletId: outlet.id,
      count: n,
      zone: genZone,
    });
    toast.success(`Generate ${n} meja`);
    void reload();
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-foreground">Kelola Meja</h2>
            <p className="text-xs text-muted-foreground">{outlet.outlet_name}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-muted" aria-label="Tutup">
            <X className="size-5" />
          </button>
        </div>

        {!tableMgmtOn ? (
          <div className="p-6 text-sm text-muted-foreground">
            Aktifkan saklar &quot;Manajemen Meja &amp; Open Bill&quot; di pengaturan cabang untuk menggunakan fitur ini.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3 border-b border-border/60 bg-muted/20 px-5 py-4">
              <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
                <Input
                  placeholder="No. meja"
                  value={form.table_number}
                  onChange={(e) => setForm((f) => ({ ...f, table_number: e.target.value }))}
                  className="h-9 text-xs"
                />
                <Input
                  placeholder="Nama (opsional)"
                  value={form.table_name}
                  onChange={(e) => setForm((f) => ({ ...f, table_name: e.target.value }))}
                  className="h-9 text-xs"
                />
                <select
                  className="h-9 rounded-lg border border-input bg-card px-2 text-xs"
                  value={form.zone}
                  onChange={(e) => setForm((f) => ({ ...f, zone: e.target.value }))}
                >
                  <option value="Indoor">Indoor</option>
                  <option value="Outdoor">Outdoor</option>
                  <option value="VIP">VIP</option>
                </select>
                <Input
                  type="number"
                  min={1}
                  placeholder="Kapasitas"
                  value={form.capacity}
                  onChange={(e) => setForm((f) => ({ ...f, capacity: Number(e.target.value) }))}
                  className="h-9 text-xs"
                />
              </div>
              <Button type="button" size="sm" className="rounded-xl font-bold" onClick={() => void handleAddTable()}>
                <Plus className="size-4" /> Tambah
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-xs">
              <span className="font-bold text-muted-foreground">Generate cepat</span>
              <Input
                type="number"
                min={1}
                max={50}
                value={genCount}
                onChange={(e) => setGenCount(Number(e.target.value))}
                className="h-8 w-16 text-xs"
              />
              <span className="text-muted-foreground">meja, zona</span>
              <select
                className="h-8 rounded-lg border border-input bg-card px-2 text-xs"
                value={genZone}
                onChange={(e) => setGenZone(e.target.value)}
              >
                <option value="Indoor">Indoor</option>
                <option value="Outdoor">Outdoor</option>
              </select>
              <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg text-xs" onClick={() => void handleGenerate()}>
                Generate Meja
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => void reload()} disabled={loading}>
                <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 pb-5">
              {tables.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Belum ada meja terdaftar.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {tables.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-xl border border-border/70 bg-card p-3 text-xs shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <TableIcon className="size-4 text-primary" />
                          <span className="font-black text-foreground">{t.table_number}</span>
                        </div>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => {
                            void deleteOutletTable(t.id).then(() => reload());
                          }}
                          aria-label="Hapus meja"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                      <p className="mt-1 font-medium text-foreground/80">{t.table_name || "—"}</p>
                      <p className="text-muted-foreground">
                        {t.zone} · {t.capacity} org
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        <div className="border-t border-border px-5 py-3">
          <Button type="button" variant="outline" className="w-full rounded-xl" onClick={onClose}>
            Tutup
          </Button>
        </div>
      </div>
    </div>
  );
}

