import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { compressPhotoToDataUrl } from "@/lib/photo-compress";
import {
  createMaintenanceTicket,
  listMaintenanceTicketsForOutlet,
  MAINTENANCE_CATEGORY_LABEL,
  MAINTENANCE_STATUS_LABEL,
  type MaintenanceCategory,
  type MaintenanceTicketRow,
} from "@/services/outlet-maintenance.service";

export function PosMaintenanceReportPanel({
  businessId,
  outletId,
  reporterName,
}: {
  businessId: string;
  outletId: string | null;
  reporterName: string;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<MaintenanceTicketRow[]>([]);
  const [category, setCategory] = useState<MaintenanceCategory>("printer_tablet");
  const [urgency, setUrgency] = useState<"normal" | "urgent">("normal");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reload = useCallback(async () => {
    if (!businessId || !outletId) return;
    setRows(await listMaintenanceTicketsForOutlet(businessId, outletId));
  }, [businessId, outletId]);

  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  const onFile = async (file: File | null) => {
    if (!file) {
      setPhoto(null);
      return;
    }
    try {
      setPhoto(await compressPhotoToDataUrl(file));
    } catch {
      toast.error("Gagal mengompres foto");
    }
  };

  const submit = async () => {
    if (!outletId || !title.trim()) {
      toast.error("Isi judul laporan");
      return;
    }
    setSubmitting(true);
    try {
      await createMaintenanceTicket({
        businessId,
        outletId,
        reportedByName: reporterName,
        category,
        urgency,
        title,
        description,
        photoDataUrl: photo,
      });
      toast.success("Laporan kerusakan terkirim ke HQ");
      setTitle("");
      setDescription("");
      setPhoto(null);
      await reload();
    } catch {
      toast.error("Gagal mengirim laporan");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-2 text-[0.6875rem] font-bold text-muted-foreground hover:text-foreground"
        title="Lapor kerusakan outlet ke HQ"
      >
        <Wrench className="size-3" />
        Lapor Kerusakan
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[10015] flex items-center justify-center bg-black/55 p-3">
          <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black">Lapor Kerusakan Outlet</h3>
              <button type="button" onClick={() => setOpen(false)} aria-label="Tutup" className="p-2 rounded-lg hover:bg-muted"><X className="size-4" /></button>
            </div>
            <select value={category} onChange={(e) => setCategory(e.target.value as MaintenanceCategory)} className="w-full h-10 rounded-lg border px-2 text-xs font-bold bg-background">
              {(Object.keys(MAINTENANCE_CATEGORY_LABEL) as MaintenanceCategory[]).map((k) => (
                <option key={k} value={k}>{MAINTENANCE_CATEGORY_LABEL[k]}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={urgency === "normal" ? "h-9 rounded-lg bg-emerald-600 text-white font-bold text-xs" : "h-9 rounded-lg border font-bold text-xs"} onClick={() => setUrgency("normal")}>Normal</button>
              <button type="button" className={urgency === "urgent" ? "h-9 rounded-lg bg-emerald-600 text-white font-bold text-xs" : "h-9 rounded-lg border font-bold text-xs"} onClick={() => setUrgency("urgent")}>Urgent</button>
            </div>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Judul singkat" className="w-full h-10 rounded-lg border px-3 text-sm" />
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Catatan" className="w-full min-h-[80px] rounded-lg border p-2 text-sm" />
            <input type="file" accept="image/*" capture="environment" onChange={(e) => void onFile(e.target.files?.[0] ?? null)} className="text-xs" />
            <Button type="button" disabled={submitting} className="w-full font-bold bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => void submit()}>Kirim ke HQ</Button>
            {rows.length > 0 && (
              <div className="border-t pt-3 space-y-2">
                <p className="text-xs font-black">Status laporan outlet</p>
                {rows.slice(0, 8).map((r) => (
                  <div key={r.id} className="text-xs rounded-lg border px-2 py-1.5 flex justify-between gap-2">
                    <span className="font-semibold truncate">{r.title}</span>
                    <span className="shrink-0 text-muted-foreground">{MAINTENANCE_STATUS_LABEL[r.status]}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>, document.body)}
    </>
  );
}
