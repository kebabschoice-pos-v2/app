import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  CalendarPlus,
  ChevronDown,
  Clock,
  Coins,
  Filter,
  Store,
  TriangleAlert,
  User,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import {
  MAINTENANCE_CATEGORY_LABEL,
  MAINTENANCE_STATUS_LABEL,
  listMaintenanceTicketsForHq,
  updateMaintenanceTicketHq,
  type MaintenanceStatus,
  type MaintenanceTicketWithOutlet,
} from "@/services/outlet-maintenance.service";
import {
  MAINTENANCE_PROGRESS_STEPS,
  filterMaintenanceTickets,
  maintenanceProgressIndex,
  summarizeMaintenanceTickets,
  toWibMonthKey,
  type MaintenanceFilterStatus,
} from "@/lib/maintenance-agenda";
import {
  buildOwnerTaskFromMaintenanceTicket,
  formatRelativeWibTime as formatRelativeTime,
  toWibDateTimeLabel,
} from "@/lib/owner-agenda";
import { createOwnerTask } from "@/services/owner-tasks.service";

const STATUS_FILTER_LABEL: Record<MaintenanceFilterStatus, string> = {
  all: "Semua status",
  reported: "Terbuka",
  in_progress: "Diproses",
  resolved: "Selesai",
};

const STATUS_BADGE_CLASS: Record<MaintenanceStatus, string> = {
  reported: "border-[#15803D]/40 bg-[#15803D]/10 text-[#0B3B22] dark:text-[#A7F3D0]",
  in_progress: "border-border bg-muted text-foreground",
  resolved: "border-border bg-card text-muted-foreground",
};

export function OutletMaintenanceHqPage({ businessId }: { businessId: string }) {
  const [rows, setRows] = useState<MaintenanceTicketWithOutlet[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [outletFilter, setOutletFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<MaintenanceFilterStatus>("all");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!businessId) return;
    const next = await listMaintenanceTicketsForHq(businessId);
    setRows(next);
  }, [businessId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const outletOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of rows) seen.set(row.outlet_id, row.outlet_name);
    return Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1], "id"));
  }, [rows]);

  const filtered = useMemo(
    () =>
      filterMaintenanceTickets(rows, {
        outletId: outletFilter === "all" ? "all" : outletFilter,
        status: statusFilter,
        urgentOnly,
      }),
    [rows, outletFilter, statusFilter, urgentOnly],
  );

  // Ringkasan mengikuti filter cabang, bukan filter status/urgensi.
  const summaryRows = useMemo(
    () => (outletFilter === "all" ? rows : rows.filter((row) => row.outlet_id === outletFilter)),
    [rows, outletFilter],
  );
  const summary = useMemo(
    () => summarizeMaintenanceTickets(summaryRows, toWibMonthKey()),
    [summaryRows],
  );

  const saveUpdate = async (
    row: MaintenanceTicketWithOutlet,
    patch: { status?: MaintenanceStatus; repairCost?: number },
  ) => {
    setBusy(row.id);
    try {
      const hqNotes = notes[row.id] ?? row.hq_notes ?? null;
      const rawCost = costs[row.id];
      const repairCost =
        patch.repairCost !== undefined
          ? patch.repairCost
          : rawCost !== undefined && rawCost !== ""
            ? Number(rawCost.replace(/[^\d.-]/g, ""))
            : undefined;
      await updateMaintenanceTicketHq(row.id, businessId, {
        status: patch.status,
        hqNotes,
        repairCost: Number.isFinite(repairCost as number) ? repairCost : undefined,
      });
      toast.success("Tiket diperbarui");
      await reload();
    } catch {
      toast.error("Gagal memperbarui tiket");
    } finally {
      setBusy(null);
    }
  };

  const convertToTask = async (row: MaintenanceTicketWithOutlet) => {
    setBusy(row.id);
    try {
      const seed = buildOwnerTaskFromMaintenanceTicket(row, row.outlet_name);
      await createOwnerTask({
        businessId,
        outletId: seed.outlet_id,
        title: seed.title,
        description: seed.description,
        priority: seed.priority,
        category: seed.category,
        entryType: "task",
      });
      toast.success("Tugas owner dibuat — isi tanggal di halaman Tugas Owner");
    } catch {
      toast.error("Gagal membuat tugas owner");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4 w-full max-w-none xl:max-w-5xl">
      <div className="flex items-center gap-2">
        <Wrench className="size-5 text-[#15803D]" />
        <h1 className="text-xl font-black">Perbaikan Outlet</h1>
      </div>

      <section className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <SummaryTile
          label="Tiket terbuka"
          value={String(summary.open)}
          icon={<Wrench className="size-3.5" />}
        />
        <SummaryTile
          label="Tiket urgent"
          value={String(summary.urgent)}
          icon={<TriangleAlert className="size-3.5" />}
          emphasis={summary.urgent > 0}
        />
        <SummaryTile
          label="Selesai"
          value={String(summary.resolved)}
          icon={<Clock className="size-3.5" />}
        />
        <SummaryTile
          label="Biaya perbaikan bulan ini"
          value={formatRupiah(summary.monthlyRepairCost)}
          icon={<Coins className="size-3.5" />}
          compact
        />
      </section>

      <section className="rounded-2xl border border-border bg-[#F5F0DC]/50 dark:bg-muted/30 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[0.6875rem] font-black text-muted-foreground">
            <Filter className="size-3" />
            Filter
          </span>
          <FilterSelect
            value={outletFilter}
            onChange={setOutletFilter}
            options={[
              { value: "all", label: "Semua Cabang" },
              ...outletOptions.map(([id, name]) => ({ value: id, label: name })),
            ]}
          />
          <FilterSelect
            value={statusFilter}
            onChange={(value) => setStatusFilter(value as MaintenanceFilterStatus)}
            options={(Object.keys(STATUS_FILTER_LABEL) as MaintenanceFilterStatus[]).map((key) => ({
              value: key,
              label: STATUS_FILTER_LABEL[key],
            }))}
          />
          <button
            type="button"
            onClick={() => setUrgentOnly((prev) => !prev)}
            className={cn(
              "h-9 rounded-lg border px-3 text-xs font-bold",
              urgentOnly
                ? "border-[#15803D] bg-[#15803D] text-white"
                : "border-border bg-card text-muted-foreground",
            )}
          >
            Urgent saja
          </button>
          <span className="ml-auto text-[0.6875rem] font-bold text-muted-foreground tabular-nums">
            {filtered.length} tiket
          </span>
        </div>
      </section>

      <div className="grid gap-3">
        {filtered.length === 0 ? (
          <p className="text-xs text-muted-foreground">Tidak ada tiket pada filter ini.</p>
        ) : (
          filtered.map((row) => {
            const progressIdx = maintenanceProgressIndex(row.status);
            const resolved = row.status === "resolved";
            return (
              <article
                key={row.id}
                className="rounded-2xl border border-border bg-card p-4 space-y-3"
              >
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#15803D] px-2 py-0.5 text-[0.6875rem] font-black text-white">
                        <Store className="size-3" />
                        {row.outlet_name}
                      </span>
                      <span
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-[0.6875rem] font-bold",
                          STATUS_BADGE_CLASS[row.status],
                        )}
                      >
                        {MAINTENANCE_STATUS_LABEL[row.status]}
                      </span>
                      {row.urgency === "urgent" && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[0.6875rem] font-black text-destructive">
                          <TriangleAlert className="size-3" />
                          Urgent
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-black break-words">{row.title}</p>
                    <p className="text-[0.6875rem] text-muted-foreground">
                      {MAINTENANCE_CATEGORY_LABEL[row.category]}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-[0.6875rem] text-muted-foreground">
                    <p className="inline-flex items-center gap-1 font-bold text-foreground">
                      <Clock className="size-3" />
                      {formatRelativeTime(row.created_at)}
                    </p>
                    <p>{toWibDateTimeLabel(row.created_at)}</p>
                    <p className="mt-1 inline-flex items-center gap-1">
                      <User className="size-3" />
                      {row.reported_by_name}
                    </p>
                  </div>
                </header>

                <ProgressTrail activeIndex={progressIdx} />

                {row.photo_data_url && (
                  <button
                    type="button"
                    onClick={() => setZoomPhoto(row.photo_data_url)}
                    className="block w-full overflow-hidden rounded-lg border border-border bg-muted"
                    title="Klik untuk memperbesar foto"
                  >
                    <img
                      src={row.photo_data_url}
                      alt="Foto kerusakan"
                      className="max-h-48 w-full object-contain"
                    />
                  </button>
                )}

                {row.description && <p className="text-xs">{row.description}</p>}

                <label className="block space-y-1">
                  <span className="text-[0.6875rem] font-bold text-muted-foreground">
                    Catatan balasan HQ
                  </span>
                  <textarea
                    value={notes[row.id] ?? row.hq_notes ?? ""}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [row.id]: e.target.value }))}
                    placeholder="Tulis tindak lanjut untuk cabang (terlihat di tablet kasir)"
                    className="w-full min-h-[64px] rounded-lg border px-2 py-1.5 text-xs bg-background"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[0.6875rem] font-bold text-muted-foreground">
                    <Coins className="size-3" />
                    Biaya
                    <input
                      inputMode="numeric"
                      value={costs[row.id] ?? (row.repair_cost ? String(row.repair_cost) : "")}
                      onChange={(e) => setCosts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                      placeholder="0"
                      className="h-8 w-24 rounded-lg border px-2 text-xs font-bold tabular-nums bg-background"
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy === row.id}
                    className="font-bold text-xs"
                    onClick={() => void saveUpdate(row, {})}
                  >
                    Simpan catatan
                  </Button>
                  {row.status === "reported" && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy === row.id}
                      className="font-bold text-xs"
                      onClick={() => void saveUpdate(row, { status: "in_progress" })}
                    >
                      Tandai Diproses
                    </Button>
                  )}
                  {!resolved && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy === row.id}
                      className="font-bold text-xs bg-[#15803D] hover:bg-[#166534] text-white"
                      onClick={() => void saveUpdate(row, { status: "resolved" })}
                    >
                      Selesai
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy === row.id}
                    className="font-bold text-xs"
                    onClick={() => void convertToTask(row)}
                  >
                    <CalendarPlus className="size-3.5 mr-1" />
                    Jadikan Jadwal/Tugas Owner
                  </Button>
                  <Link
                    to="/owner-tasks"
                    className="text-[0.6875rem] font-bold text-[#15803D] dark:text-[#A7F3D0] hover:underline"
                  >
                    Buka Tugas Owner
                  </Link>
                </div>
              </article>
            );
          })
        )}
      </div>

      {zoomPhoto &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[10020] flex items-center justify-center bg-black/80 p-3"
            onClick={() => setZoomPhoto(null)}
            role="presentation"
          >
            <button
              type="button"
              aria-label="Tutup foto"
              onClick={() => setZoomPhoto(null)}
              className="absolute right-4 top-4 rounded-lg bg-white/10 p-2 text-white hover:bg-white/20"
            >
              <X className="size-5" />
            </button>
            <img
              src={zoomPhoto}
              alt="Foto kerusakan diperbesar"
              className="max-h-[92dvh] max-w-full rounded-lg object-contain"
            />
          </div>,
          document.body,
        )}
    </div>
  );
}

function SummaryTile({
  label,
  value,
  icon,
  emphasis,
  compact,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  emphasis?: boolean;
  compact?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-3 min-w-0">
      <p className="inline-flex items-center gap-1.5 text-[0.6875rem] font-bold text-muted-foreground">
        {icon}
        {label}
      </p>
      <p
        className={cn(
          "mt-1 font-black tabular-nums break-words",
          compact ? "text-base" : "text-xl",
          emphasis ? "text-destructive" : "text-foreground",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function FilterSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 appearance-none rounded-lg border border-border bg-card pl-2 pr-7 text-xs font-bold text-foreground focus:outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}

function ProgressTrail({ activeIndex }: { activeIndex: number }) {
  return (
    <div className="flex items-center gap-1.5 text-[0.625rem] font-bold">
      {MAINTENANCE_PROGRESS_STEPS.map((step, idx) => (
        <span key={step} className="inline-flex items-center gap-1.5">
          {idx > 0 && <span className="text-muted-foreground/50">-</span>}
          <span
            className={cn(
              "rounded-md px-1.5 py-0.5",
              idx <= activeIndex
                ? "bg-[#15803D]/10 text-[#0B3B22] dark:text-[#A7F3D0]"
                : "bg-muted text-muted-foreground",
            )}
          >
            {MAINTENANCE_STATUS_LABEL[step]}
          </span>
        </span>
      ))}
    </div>
  );
}
