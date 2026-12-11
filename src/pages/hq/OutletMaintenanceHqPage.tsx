import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowRight,
  CalendarPlus,
  ChevronDown,
  Clock,
  Coins,
  Filter,
  Image as ImageIcon,
  MessageSquare,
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
  countMaintenanceByStatus,
  filterMaintenanceTickets,
  nextMaintenanceStatus,
  previousMaintenanceStatus,
  summarizeMaintenanceTickets,
  toWibMonthKey,
  type MaintenanceCategoryFilter,
  type MaintenanceFilterStatus,
} from "@/lib/maintenance-agenda";
import {
  buildOwnerTaskFromMaintenanceTicket,
  formatRelativeWibTime as formatRelativeTime,
  toWibDateTimeLabel,
} from "@/lib/owner-agenda";
import { createOwnerTask } from "@/services/owner-tasks.service";
import { MaintenanceStatusTracker } from "@/components/maintenance/MaintenanceStatusTracker";
import { MaintenanceTicketChat } from "@/components/maintenance/MaintenanceTicketChat";

/** Tab status ala Shopee: Dilaporkan / Diproses / Selesai / Semua. */
const STATUS_TABS: Array<{ value: MaintenanceFilterStatus; label: string }> = [
  { value: "reported", label: "Dilaporkan" },
  { value: "in_progress", label: "Diproses" },
  { value: "resolved", label: "Selesai" },
  { value: "all", label: "Semua" },
];

const STATUS_BADGE_CLASS: Record<MaintenanceStatus, string> = {
  reported: "border-[#15803D]/40 bg-[#15803D]/10 text-[#0B3B22] dark:text-[#A7F3D0]",
  in_progress: "border-border bg-muted text-foreground",
  resolved: "border-border bg-card text-muted-foreground",
};

const CATEGORY_FILTER_OPTIONS: Array<{ value: MaintenanceCategoryFilter; label: string }> = [
  { value: "all", label: "Semua alat" },
  { value: "printer_tablet", label: "Printer / Tablet" },
  { value: "kompor_gas", label: "Kompor / Gas" },
  { value: "freezer_kulkas", label: "Freezer / Kulkas" },
  { value: "listrik_air", label: "Listrik / Air" },
  { value: "lainnya", label: "Lainnya" },
];

export function OutletMaintenanceHqPage({ businessId }: { businessId: string }) {
  const [rows, setRows] = useState<MaintenanceTicketWithOutlet[]>([]);
  const [outletFilter, setOutletFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<MaintenanceFilterStatus>("reported");
  const [categoryFilter, setCategoryFilter] = useState<MaintenanceCategoryFilter>("all");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [activeTicket, setActiveTicket] = useState<MaintenanceTicketWithOutlet | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!businessId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await listMaintenanceTicketsForHq(businessId);
      setRows(next);
      setActiveTicket((prev) => (prev ? (next.find((row) => row.id === prev.id) ?? prev) : prev));
    } catch {
      toast.error("Gagal memuat tiket perbaikan");
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Opsi filter cabang diambil dari tiket yang benar-benar ada, tetapi selalu
  // memakai nama cabang asli (lookup public.outlets). Tiket lama tanpa cabang
  // valid mendapat satu opsi fallback yang jelas, bukan badge kosong.
  const outletOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of rows) {
      const key = String(row.outlet_id || "").trim();
      if (!key) continue;
      if (!seen.has(key)) seen.set(key, row.outlet_name);
    }
    const options = Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1], "id"));
    if (rows.some((row) => !String(row.outlet_id || "").trim())) {
      options.push(["__unknown_outlet__", "Cabang tidak terdaftar"]);
    }
    return options;
  }, [rows]);

  // Filter cabang + kategori dipakai bersama oleh tab status & badge angkanya.
  const scopedRows = useMemo(() => {
    const base =
      outletFilter === "all"
        ? rows
        : outletFilter === "__unknown_outlet__"
          ? rows.filter((row) => !String(row.outlet_id || "").trim())
          : rows.filter(
              (row) =>
                String(row.outlet_id || "").trim().toLowerCase() ===
                outletFilter.trim().toLowerCase(),
            );
    return filterMaintenanceTickets(base, {
      category: categoryFilter,
      urgentOnly,
    });
  }, [rows, outletFilter, categoryFilter, urgentOnly]);

  const statusCounts = useMemo(() => countMaintenanceByStatus(scopedRows), [scopedRows]);

  const filtered = useMemo(
    () =>
      statusFilter === "all" ? scopedRows : scopedRows.filter((row) => row.status === statusFilter),
    [scopedRows, statusFilter],
  );

  // Ringkasan atas mengikuti filter cabang, bukan filter status/urgensi.
  const summaryRows = scopedRows;
  const summary = useMemo(
    () => summarizeMaintenanceTickets(summaryRows, toWibMonthKey()),
    [summaryRows],
  );

  return (
    <div className="w-full max-w-none space-y-3 xl:max-w-5xl">
      <div className="flex items-center gap-2">
        <Wrench className="size-5 text-[#15803D] dark:text-[#A7F3D0]" />
        <h1 className="text-lg font-black">Perbaikan Outlet</h1>
        <button
          type="button"
          onClick={() => void reload()}
          className="ml-auto text-[0.6875rem] font-bold text-muted-foreground hover:text-foreground"
        >
          Muat ulang
        </button>
      </div>

      {/* Baris ringkasan padat — empat angka dalam satu baris di layar sempit. */}
      <section className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        <SummaryChip label="Terbuka" value={String(summary.open)} tone="accent" />
        <SummaryChip
          label="Urgent"
          value={String(summary.urgent)}
          tone={summary.urgent > 0 ? "danger" : "muted"}
        />
        <SummaryChip label="Selesai" value={String(summary.resolved)} tone="muted" />
        <SummaryChip
          label="Biaya bulan ini"
          value={formatRupiah(summary.monthlyRepairCost)}
          tone="muted"
        />
      </section>

      {/* Tab status ala Shopee: garis bawah hijau untuk tab aktif + angka jumlah. */}
      <div
        role="tablist"
        aria-label="Status tiket perbaikan"
        className="flex items-stretch gap-1 overflow-x-auto border-b border-border no-scrollbar [&::-webkit-scrollbar]:hidden"
      >
        {STATUS_TABS.map((tab) => {
          const count = tab.value === "all" ? statusCounts.all : statusCounts[tab.value];
          const active = statusFilter === tab.value;
          return (
            <button
              key={tab.value}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setStatusFilter(tab.value)}
              className={cn(
                "-mb-px shrink-0 border-b-2 px-2.5 pb-1.5 pt-1 text-xs font-black transition-colors",
                active
                  ? "border-[#15803D] text-[#15803D] dark:text-[#A7F3D0]"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
              <span className="ml-1 tabular-nums font-bold">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Filter ringkas: cabang + kategori alat (melacak kerusakan berulang). */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">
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
          value={categoryFilter}
          onChange={(value) => setCategoryFilter(value as MaintenanceCategoryFilter)}
          options={CATEGORY_FILTER_OPTIONS.map((option) => ({ ...option }))}
        />
        <button
          type="button"
          onClick={() => setUrgentOnly((prev) => !prev)}
          className={cn(
            "h-8 rounded-lg border px-2.5 text-[0.6875rem] font-bold",
            urgentOnly
              ? "border-[#15803D] bg-[#15803D] text-white"
              : "border-border bg-card text-muted-foreground",
          )}
        >
          Urgent saja
        </button>
        <span className="ml-auto text-[0.6875rem] font-bold tabular-nums text-muted-foreground">
          {filtered.length} tiket
        </span>
      </div>

      {/* Daftar ringkas 1-2 baris; detail lengkap ada di drawer. */}
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {loading && rows.length === 0 ? (
          <p className="p-4 text-xs text-muted-foreground">Memuat tiket…</p>
        ) : filtered.length === 0 ? (
          <p className="p-4 text-xs text-muted-foreground">Tidak ada tiket pada filter ini.</p>
        ) : (
          filtered.map((row) => (
            <TicketRow key={row.id} row={row} onOpen={() => setActiveTicket(row)} />
          ))
        )}
      </div>

      {activeTicket && (
        <TicketDetailDrawer
          row={activeTicket}
          businessId={businessId}
          onClose={() => setActiveTicket(null)}
          onChanged={() => void reload()}
          onZoomPhoto={setZoomPhoto}
        />
      )}

      {zoomPhoto &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[10030] flex items-center justify-center bg-black/85 p-3"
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

function SummaryChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "accent" | "danger" | "muted";
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border px-2 py-1.5",
        tone === "accent" && "border-[#15803D]/35 bg-[#F5F0DC] dark:bg-[#15803D]/10",
        tone === "danger" && "border-destructive/40 bg-destructive/5",
        tone === "muted" && "border-border bg-card",
      )}
    >
      <p className="truncate text-[0.625rem] font-bold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "truncate text-sm font-black tabular-nums",
          tone === "danger" ? "text-destructive" : "text-foreground",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function TicketRow({ row, onOpen }: { row: MaintenanceTicketWithOutlet; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="maintenance-hq-row"
      className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left hover:bg-muted/40"
    >
      <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
        {row.photo_data_url ? (
          <img src={row.photo_data_url} alt="" className="size-12 object-cover" />
        ) : (
          <ImageIcon className="size-4 text-muted-foreground" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-xs font-black">{row.title}</span>
          {row.urgency === "urgent" && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-destructive/40 bg-destructive/10 px-1 text-[0.5625rem] font-black text-destructive">
              <TriangleAlert className="size-2.5" />
              Urgent
            </span>
          )}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[0.625rem] text-muted-foreground">
          <span className="inline-flex max-w-[9rem] items-center gap-0.5 truncate rounded bg-[#15803D] px-1 py-px font-black text-white">
            <Store className="size-2.5 shrink-0" />
            <span className="truncate">{row.outlet_name}</span>
          </span>
          <span className="truncate">{MAINTENANCE_CATEGORY_LABEL[row.category]}</span>
          <span className="tabular-nums">· {formatRelativeTime(row.created_at)}</span>
          {Boolean(row.message_count) && (
            <span className="inline-flex items-center gap-0.5 font-bold tabular-nums">
              <MessageSquare className="size-2.5" />
              {row.message_count}
            </span>
          )}
        </span>
      </span>
      <span
        className={cn(
          "shrink-0 rounded-md border px-1.5 py-0.5 text-[0.5625rem] font-black",
          STATUS_BADGE_CLASS[row.status],
        )}
      >
        {MAINTENANCE_STATUS_LABEL[row.status]}
      </span>
    </button>
  );
}

function TicketDetailDrawer({
  row,
  businessId,
  onClose,
  onChanged,
  onZoomPhoto,
}: {
  row: MaintenanceTicketWithOutlet;
  businessId: string;
  onClose: () => void;
  onChanged: () => void;
  onZoomPhoto: (src: string) => void;
}) {
  const [notes, setNotes] = useState(row.hq_notes ?? "");
  const [cost, setCost] = useState(row.repair_cost ? String(row.repair_cost) : "");
  const [busy, setBusy] = useState(false);
  const [isFullChatOpen, setIsFullChatOpen] = useState(false);

  useEffect(() => {
    setNotes(row.hq_notes ?? "");
    setCost(row.repair_cost ? String(row.repair_cost) : "");
  }, [row.id, row.hq_notes, row.repair_cost]);

  const saveUpdate = async (patch: { status?: MaintenanceStatus }) => {
    setBusy(true);
    try {
      const parsedCost = cost.trim() === "" ? undefined : Number(cost.replace(/[^\d.-]/g, ""));
      await updateMaintenanceTicketHq(row.id, businessId, {
        status: patch.status,
        hqNotes: notes.trim() || null,
        repairCost: Number.isFinite(parsedCost as number) ? parsedCost : undefined,
      });
      toast.success("Tiket diperbarui");
      onChanged();
    } catch {
      toast.error("Gagal memperbarui tiket");
    } finally {
      setBusy(false);
    }
  };

  const convertToTask = async () => {
    setBusy(true);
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
      setBusy(false);
    }
  };

  const nextStep = nextMaintenanceStatus(row.status);
  const prevStep = previousMaintenanceStatus(row.status);

  return createPortal(
    <div className="fixed inset-0 z-[10020] flex justify-end bg-black/50">
      <button
        type="button"
        aria-label="Tutup detail tiket"
        onClick={onClose}
        className="flex-1 cursor-default"
      />
      <aside
        data-testid="maintenance-ticket-drawer"
        className="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-border bg-background"
      >
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-background/95 px-3 py-2 backdrop-blur">
          <h2 className="min-w-0 flex-1 truncate text-sm font-black">{row.title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg p-1.5 hover:bg-muted"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="space-y-3 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded bg-[#15803D] px-1.5 py-0.5 text-[0.625rem] font-black text-white">
              <Store className="size-2.5" />
              {row.outlet_name}
            </span>
            <span className="rounded border border-border bg-card px-1.5 py-0.5 text-[0.625rem] font-bold">
              {MAINTENANCE_CATEGORY_LABEL[row.category]}
            </span>
            {row.urgency === "urgent" && (
              <span className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[0.625rem] font-black text-destructive">
                <TriangleAlert className="size-2.5" />
                Urgent
              </span>
            )}
            <span className="ml-auto inline-flex items-center gap-1 text-[0.625rem] text-muted-foreground">
              <Clock className="size-2.5" />
              {formatRelativeTime(row.created_at)}
            </span>
          </div>

          <MaintenanceStatusTracker status={row.status} />

          <p className="flex flex-wrap items-center gap-2 text-[0.625rem] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <User className="size-2.5" />
              {row.reported_by_name}
            </span>
            <span>· {toWibDateTimeLabel(row.created_at)}</span>
          </p>

          {row.description && (
            <p className="text-xs leading-relaxed whitespace-pre-wrap">{row.description}</p>
          )}

          {row.photo_data_url ? (
            <button
              type="button"
              onClick={() => onZoomPhoto(row.photo_data_url as string)}
              className="block w-full overflow-hidden rounded-lg border border-border bg-muted"
              title="Klik untuk memperbesar foto"
            >
              <img
                src={row.photo_data_url}
                alt="Foto kerusakan"
                className="max-h-56 w-full object-contain"
              />
            </button>
          ) : (
            <p className="rounded-lg border border-dashed border-border p-2 text-center text-[0.625rem] text-muted-foreground">
              Tidak ada foto bukti kerusakan.
            </p>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            {prevStep && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="h-8 text-[0.6875rem] font-bold"
                onClick={() => void saveUpdate({ status: prevStep })}
              >
                {MAINTENANCE_STATUS_LABEL[prevStep]}
              </Button>
            )}
            {nextStep && (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                className={cn(
                  "h-8 text-[0.6875rem] font-bold",
                  nextStep === "resolved" && "bg-[#15803D] text-white hover:bg-[#166534]",
                )}
                onClick={() => void saveUpdate({ status: nextStep })}
              >
                {nextStep === "in_progress" ? "Tandai" : "Selesai"}{" "}
                {MAINTENANCE_STATUS_LABEL[nextStep]}
                <ArrowRight className="ml-1 size-3" />
              </Button>
            )}
          </div>

          <div className="space-y-1.5 rounded-xl border border-border bg-card p-2">
            <label className="block space-y-1">
              <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">
                Catatan balasan HQ
              </span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tindak lanjut untuk cabang (terlihat di tablet kasir)"
                className="min-h-14 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs"
              />
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="flex items-center gap-1 text-[0.625rem] font-bold text-muted-foreground">
                <Coins className="size-3" />
                Biaya
                <input
                  inputMode="numeric"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                  placeholder="0"
                  className="h-7 w-24 rounded-lg border border-border bg-background px-1.5 text-xs font-bold tabular-nums"
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="h-7 text-[0.6875rem] font-bold"
                onClick={() => void saveUpdate({})}
              >
                Simpan catatan
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="h-7 text-[0.6875rem] font-bold"
                onClick={() => void convertToTask()}
              >
                <CalendarPlus className="mr-1 size-3" />
                Jadikan Jadwal/Tugas Owner
              </Button>
              <Link
                to="/owner-tasks"
                className="text-[0.625rem] font-bold text-[#15803D] hover:underline dark:text-[#A7F3D0]"
              >
                Buka Tugas Owner
              </Link>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="h-9 w-full text-xs font-bold"
            onClick={() => setIsFullChatOpen(true)}
          >
            <MessageSquare className="mr-1.5 size-3.5" />
            Chat Cabang
          </Button>

          <MaintenanceTicketChat
            businessId={businessId}
            ticketId={row.id}
            senderRole="hq"
            senderName="HQ / Owner"
            onActivity={onChanged}
          />
        </div>
      </aside>
      {isFullChatOpen && createPortal(
        <div
          data-testid="hq-maintenance-full-chat"
          data-backdrop-locked="true"
          className="fixed inset-0 z-[10040] flex items-center justify-center bg-black/60 p-2 sm:p-4"
        >
          <div className="flex h-[min(92dvh,760px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl">
            <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-black">Chat Cabang</h3>
                <p className="truncate text-[0.6875rem] text-muted-foreground">{row.outlet_name} · {row.title}</p>
              </div>
              <button
                type="button"
                aria-label="Tutup chat Cabang"
                onClick={() => setIsFullChatOpen(false)}
                className="rounded-lg p-2 hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </header>
            <MaintenanceTicketChat
              businessId={businessId}
              ticketId={row.id}
              senderRole="hq"
              senderName="HQ / Owner"
              onActivity={onChanged}
              expanded
              className="p-3"
            />
          </div>
        </div>,
        document.body,
      )}
    </div>,
    document.body,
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
        className="h-8 appearance-none rounded-lg border border-border bg-card pl-2 pr-6 text-[0.6875rem] font-bold text-foreground focus:outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}
