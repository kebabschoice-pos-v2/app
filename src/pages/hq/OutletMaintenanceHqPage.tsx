import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  listMaintenanceTicketsForHq,
  updateMaintenanceTicketHq,
  MAINTENANCE_CATEGORY_LABEL,
  MAINTENANCE_STATUS_LABEL,
  type MaintenanceTicketRow,
  type MaintenanceStatus,
} from "@/services/outlet-maintenance.service";

export function OutletMaintenanceHqPage({ businessId }: { businessId: string }) {
  const [rows, setRows] = useState<MaintenanceTicketRow[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const reload = useCallback(async () => {
    setRows(await listMaintenanceTicketsForHq(businessId));
  }, [businessId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setStatus = async (id: string, status: MaintenanceStatus) => {
    try {
      await updateMaintenanceTicketHq(id, businessId, {
        status,
        hqNotes: notes[id] ?? null,
        repairCost: undefined,
      });
      toast.success("Status diperbarui");
      await reload();
    } catch {
      toast.error("Gagal memperbarui");
    }
  };

  return (
    <div className="space-y-4 w-full max-w-none xl:max-w-4xl">
      <div className="flex items-center gap-2">
        <Wrench className="size-5 text-emerald-700" />
        <h1 className="text-xl font-black">Perbaikan Outlet</h1>
      </div>
      <div className="grid gap-3">
        {rows.filter((r) => r.status !== "resolved").map((row) => (
          <article key={row.id} className="rounded-2xl border bg-card p-4 space-y-3">
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black break-words">{row.title}</p>
                <p className="text-xs text-muted-foreground">
                  {MAINTENANCE_CATEGORY_LABEL[row.category]} · {row.urgency === "urgent" ? "Urgent" : "Normal"}
                </p>
              </div>
              <span className="text-xs font-bold">{MAINTENANCE_STATUS_LABEL[row.status]}</span>
            </header>
            {row.photo_data_url && (
              <img src={row.photo_data_url} alt="Foto kerusakan" className="max-h-48 rounded-lg border object-contain w-full bg-muted" />
            )}
            <p className="text-xs">{row.description}</p>
            <textarea
              value={notes[row.id] ?? row.hq_notes ?? ""}
              onChange={(e) => setNotes((p) => ({ ...p, [row.id]: e.target.value }))}
              placeholder="Catatan HQ"
              className="w-full min-h-[72px] rounded-lg border p-2 text-xs"
            />
            <div className="flex flex-wrap gap-2">
              {row.status === "reported" && (
                <Button type="button" size="sm" className="font-bold text-xs" onClick={() => void setStatus(row.id, "in_progress")}>
                  Tandai Diproses
                </Button>
              )}
              {row.status !== "resolved" && (
                <Button
                  type="button"
                  size="sm"
                  className="font-bold text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                  onClick={() => void setStatus(row.id, "resolved")}
                >
                  Selesai
                </Button>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
