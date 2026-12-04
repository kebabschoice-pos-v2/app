import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createVoucher,
  deleteVoucher,
  listVouchers,
  updateVoucher,
  type VoucherInput,
} from "@/services/voucher.service";
import { getOutletList } from "@/services/outlet.service";
import type { VoucherRecord } from "@/lib/loyalty-voucher";
import { normalizeVoucherCode } from "@/lib/loyalty-voucher";

const emptyForm: VoucherInput = {
  code: "",
  name: "",
  discount_type: "percent",
  discount_value: 10,
  min_order_amount: 0,
  max_discount_amount: null,
  valid_from: null,
  valid_until: null,
  usage_limit: null,
  is_active: true,
  outlet_id: null,
};

export function VoucherManagementPage() {
  const [rows, setRows] = useState<VoucherRecord[]>([]);
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<VoucherInput>(emptyForm);
  const [saving, setSaving] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [vouchers, outletList] = await Promise.all([listVouchers(), getOutletList()]);
      setRows(vouchers);
      setOutlets(
        outletList.map((o) => ({
          id: o.id,
          name: o.outlet_name || o.name || o.code || "Outlet",
        })),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal memuat voucher");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function openCreate() {
    setEditingId(null);
    setForm({ ...emptyForm, code: "PROMO" + Date.now().toString().slice(-6) });
    setModalOpen(true);
  }

  function openEdit(v: VoucherRecord) {
    setEditingId(v.id || null);
    setForm({
      code: v.code,
      name: v.name,
      discount_type: v.discount_type,
      discount_value: v.discount_value,
      min_order_amount: v.min_order_amount ?? 0,
      max_discount_amount: v.max_discount_amount ?? null,
      valid_from: v.valid_from ?? null,
      valid_until: v.valid_until ?? null,
      usage_limit: v.usage_limit ?? null,
      is_active: v.is_active !== false,
      outlet_id: v.outlet_id ?? null,
    });
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.code.trim() || !form.name.trim()) {
      toast.error("Kode dan nama promo wajib diisi");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        code: normalizeVoucherCode(form.code),
      };
      if (editingId) {
        await updateVoucher(editingId, payload);
        toast.success("Voucher diperbarui");
      } else {
        await createVoucher(payload);
        toast.success("Voucher dibuat");
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Hapus voucher ini?")) return;
    try {
      await deleteVoucher(id);
      toast.success("Voucher dihapus");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus");
    }
  }

  async function toggleActive(v: VoucherRecord) {
    if (!v.id) return;
    try {
      await updateVoucher(v.id, { is_active: !(v.is_active !== false) });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengubah status");
    }
  }

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground">Voucher dan Promo</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Kelola kode diskon untuk POS cabang (aktifkan fitur di pengaturan outlet).
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button size="sm" onClick={openCreate} className="font-bold bg-[#1B7F4E] hover:bg-[#166B41]">
            <Plus className="h-4 w-4 mr-1" />
            Tambah Voucher
          </Button>
        </div>
      </div>

      <div className="rounded-xl border border-border overflow-hidden bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2 font-bold">Kode</th>
              <th className="px-3 py-2 font-bold">Nama</th>
              <th className="px-3 py-2 font-bold">Diskon</th>
              <th className="px-3 py-2 font-bold">Kuota</th>
              <th className="px-3 py-2 font-bold">Status</th>
              <th className="px-3 py-2 font-bold w-28" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                  {loading ? "Memuat..." : "Belum ada voucher"}
                </td>
              </tr>
            ) : (
              rows.map((v) => (
                <tr key={v.id} className="border-t border-border/60">
                  <td className="px-3 py-2 font-mono font-bold">{v.code}</td>
                  <td className="px-3 py-2">{v.name}</td>
                  <td className="px-3 py-2">
                    {v.discount_type === "percent"
                      ? `${v.discount_value}%`
                      : `Rp ${Number(v.discount_value).toLocaleString("id-ID")}`}
                  </td>
                  <td className="px-3 py-2">
                    {v.used_count ?? 0}
                    {v.usage_limit != null ? ` / ${v.usage_limit}` : ""}
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => void toggleActive(v)}
                      className={`text-xs font-bold px-2 py-1 rounded ${
                        v.is_active !== false
                          ? "bg-[#1B7F4E]/15 text-[#1B7F4E]"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {v.is_active !== false ? "Aktif" : "Nonaktif"}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex gap-1 justify-end">
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(v)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive"
                        onClick={() => v.id && void handleDelete(v.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="w-full max-w-lg rounded-xl bg-card border border-border p-4 space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <h2 className="font-bold text-lg">{editingId ? "Edit Voucher" : "Voucher Baru"}</h2>
            <Input
              placeholder="Kode (otomatis huruf besar)"
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
            />
            <Input
              placeholder="Nama promo"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                className="h-10 rounded-md border border-input px-2 text-sm"
                value={form.discount_type}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    discount_type: e.target.value as "percent" | "fixed",
                  }))
                }
              >
                <option value="percent">Persen (%)</option>
                <option value="fixed">Nominal (Rp)</option>
              </select>
              <Input
                type="number"
                min={0}
                value={form.discount_value}
                onChange={(e) => setForm((f) => ({ ...f, discount_value: Number(e.target.value) || 0 }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="number"
                placeholder="Min belanja"
                value={form.min_order_amount ?? 0}
                onChange={(e) =>
                  setForm((f) => ({ ...f, min_order_amount: Number(e.target.value) || 0 }))
                }
              />
              {form.discount_type === "percent" ? (
                <Input
                  type="number"
                  placeholder="Maks potongan %"
                  value={form.max_discount_amount ?? ""}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      max_discount_amount:
                        e.target.value === "" ? null : Number(e.target.value) || 0,
                    }))
                  }
                />
              ) : (
                <Input type="number" placeholder="Batas kuota" value={form.usage_limit ?? ""} onChange={(e) => setForm((f) => ({ ...f, usage_limit: e.target.value === "" ? null : Number(e.target.value) || 0 }))} />
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="datetime-local"
                value={form.valid_from ? form.valid_from.slice(0, 16) : ""}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    valid_from: e.target.value ? new Date(e.target.value).toISOString() : null,
                  }))
                }
              />
              <Input
                type="datetime-local"
                value={form.valid_until ? form.valid_until.slice(0, 16) : ""}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    valid_until: e.target.value ? new Date(e.target.value).toISOString() : null,
                  }))
                }
              />
            </div>
            <select
              className="h-10 w-full rounded-md border border-input px-2 text-sm"
              value={form.outlet_id ?? ""}
              onChange={(e) =>
                setForm((f) => ({ ...f, outlet_id: e.target.value ? e.target.value : null }))
              }
            >
              <option value="">Semua cabang</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            {form.discount_type === "percent" && (
              <Input
                type="number"
                placeholder="Batas kuota pemakaian"
                value={form.usage_limit ?? ""}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    usage_limit: e.target.value === "" ? null : Number(e.target.value) || 0,
                  }))
                }
              />
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.is_active !== false}
                onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
              />
              Aktif
            </label>
            <div className="flex gap-2 justify-end pt-2">
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={saving} className="bg-[#1B7F4E] hover:bg-[#166B41]">
                Simpan
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
