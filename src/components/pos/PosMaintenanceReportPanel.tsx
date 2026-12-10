import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { MessageSquare, Store, Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { compressPhotoToDataUrl } from "@/lib/photo-compress";
import {
  createMaintenanceTicket,
  listMaintenanceTicketsForOutlet,
  MAINTENANCE_CATEGORY_LABEL,
  MAINTENANCE_STATUS_LABEL,
  type MaintenanceCategory,
  type MaintenanceTicketWithOutlet,
} from "@/services/outlet-maintenance.service";
import { formatRelativeWibTime, toWibDateTimeLabel } from "@/lib/owner-agenda";
import { maintenanceProgressIndex } from "@/lib/maintenance-agenda";

const STATUS_CHIP_CLASS: Record<string, string> = {
  reported: "border-[#15803D]/40 bg-[#15803D]/10 text-[#0B3B22] dark:text-[#A7F3D0]",
  in_progress: "border-border bg-muted text-foreground",
  resolved: "border-border bg-card text-muted-foreground",
};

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
  const [rows, setRows] = useState<MaintenanceTicketWithOutlet[]>([]);
  const [category, setCategory] = useState<MaintenanceCategory>("printer_tablet");
  const [urgency, setUrgency] = useState<"normal" | "urgent">("normal");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reload = useCallback(async () => {
    if (!businessId || !outletId) return;
    try {
      setRows(await listMaintenanceTicketsForOutlet(businessId, outletId));
    } catch {
      setRows([]);
    }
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
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[10015] flex items-center justify-center bg-black/55 p-3">
            <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black">Lapor Kerusakan Outlet</h3>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Tutup"
                  className="p-2 rounded-lg hover:bg-muted"
                >
                  <X className="size-4" />
                </button>
              </div>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MaintenanceCategory)}
                className="w-full h-10 rounded-lg border px-2 text-xs font-bold bg-background"
              >
                {(Object.keys(MAINTENANCE_CATEGORY_LABEL) as MaintenanceCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {MAINTENANCE_CATEGORY_LABEL[k]}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={
                    urgency === "normal"
                      ? "h-9 rounded-lg bg-[#15803D] text-white font-bold text-xs"
                      : "h-9 rounded-lg border font-bold text-xs"
                  }
                  onClick={() => setUrgency("normal")}
                >
                  Normal
                </button>
                <button
                  type="button"
                  className={
                    urgency === "urgent"
                      ? "h-9 rounded-lg bg-[#15803D] text-white font-bold text-xs"
                      : "h-9 rounded-lg border font-bold text-xs"
                  }
                  onClick={() => setUrgency("urgent")}
                >
                  Urgent
                </button>
              </div>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Judul singkat"
                className="w-full h-10 rounded-lg border px-3 text-sm"
              />
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Catatan"
                className="w-full min-h-[80px] rounded-lg border p-2 text-sm"
              />
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => void onFile(e.target.files?.[0] ?? null)}
                className="text-xs"
              />
              <Button
                type="button"
                disabled={submitting}
                className="w-full font-bold bg-[#15803D] hover:bg-[#166534] text-white"
                onClick={() => void submit()}
              >
                Kirim ke HQ
              </Button>

              <div className="border-t pt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-black">Laporan outlet &amp; tindak lanjut HQ</p>
                  <button
                    type="button"
                    onClick={() => void reload()}
                    className="text-[0.6875rem] font-bold text-muted-foreground hover:text-foreground"
                  >
                    Muat ulang
                  </button>
                </div>
                {rows.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Belum ada laporan dari outlet ini.
                  </p>
                ) : (
                  rows.slice(0, 10).map((row) => {
                    const activeIndex = maintenanceProgressIndex(row.status);
                    const hasReply = Boolean(row.hq_notes && row.hq_notes.trim());
                    return (
                      <div
                        key={row.id}
                        className="rounded-lg border border-border bg-background p-2 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="min-w-0 truncate text-xs font-bold">{row.title}</span>
                          <span
                            className={cn(
                              "shrink-0 rounded-md border px-1.5 py-0.5 text-[0.625rem] font-black",
                              STATUS_CHIP_CLASS[row.status],
                            )}
                          >
                            {MAINTENANCE_STATUS_LABEL[row.status]}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[0.625rem] text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <Store className="size-2.5" />
                            {row.outlet_name}
                          </span>
                          <span>{formatRelativeWibTime(row.created_at)}</span>
                          <span>{toWibDateTimeLabel(row.created_at)}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          {[0, 1, 2].map((step) => (
                            <span
                              key={step}
                              className={cn(
                                "h-1 flex-1 rounded-full",
                                step <= activeIndex ? "bg-[#15803D]" : "bg-muted",
                              )}
                            />
                          ))}
                        </div>
                        {hasReply ? (
                          <div className="flex items-start gap-1.5 rounded-md border border-[#15803D]/30 bg-[#15803D]/5 p-1.5 text-[0.6875rem]">
                            <MessageSquare className="mt-0.5 size-3 shrink-0 text-[#15803D] dark:text-[#A7F3D0]" />
                            <span className="min-w-0 break-words text-foreground">
                              {row.hq_notes}
                            </span>
                          </div>
                        ) : (
                          <p className="text-[0.625rem] text-muted-foreground">
                            Belum ada balasan HQ.
                          </p>
                        )}
                        {row.repair_cost > 0 && (
                          <p className="text-[0.625rem] font-bold text-muted-foreground">
                            Biaya perbaikan:{" "}
                            {new Intl.NumberFormat("id-ID").format(row.repair_cost)}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
