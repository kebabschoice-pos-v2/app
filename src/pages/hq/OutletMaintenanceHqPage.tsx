import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  Clock,
  Coins,
  Filter,
  Image as ImageIcon,
  MessageSquare,
  PackageCheck,
  PackagePlus,
  RotateCw,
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
  isPurchaseRequestRejected,
  listMaintenanceTicketsForHq,
  maintenanceRequestStatusLabel,
  updateMaintenanceTicketHq,
  type MaintenanceStatus,
  type MaintenanceTicketWithOutlet,
} from "@/services/outlet-maintenance.service";
import {
  createWakeThrottle,
  LIST_REFRESH_INTERVAL_MS,
  WAKE_THROTTLE_MS,
} from "@/lib/egress-budget";
import { useMaintenanceTicketPhoto } from "@/hooks/useMaintenanceTicketPhoto";
import {
  countMaintenanceByStatus,
  filterMaintenanceTickets,
  nextMaintenanceStatus,
  previousMaintenanceStatus,
  summarizeMaintenanceTickets,
  toWibMonthKey,
  filterMaintenanceRequests,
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
import { listLatestOutletMessageTimes } from "@/services/outlet-maintenance-messages.service";
import { pushEvents } from "@/services/push-notifications.service";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";
import {
  createNotificationSeenId,
  isNotificationUnread,
  markNotificationsSeen,
} from "@/lib/notification-state";

/** Tab status ala Shopee: Dilaporkan / Diproses / Selesai / Semua. */
const STATUS_TABS: Array<{ value: MaintenanceFilterStatus; label: string }> = [
  { value: "reported", label: "Dilaporkan" },
  { value: "in_progress", label: "Diproses" },
  { value: "resolved", label: "Selesai" },
  { value: "all", label: "Semua" },
];

const STATUS_BADGE_CLASS: Record<MaintenanceStatus, string> = {
  reported: "border-[var(--brand-primary)]/30 bg-[#F8FAFC] text-[var(--brand-text)]",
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
  const [latestOutletMessageAt, setLatestOutletMessageAt] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<"maintenance" | "purchase">("maintenance");
  const [outletFilter, setOutletFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<MaintenanceFilterStatus>("reported");
  const [categoryFilter, setCategoryFilter] = useState<MaintenanceCategoryFilter>("all");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [activeTicket, setActiveTicket] = useState<MaintenanceTicketWithOutlet | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [seenVersion, setSeenVersion] = useState(0);

  const reload = useCallback(async (markSeenTicketId?: string) => {
    if (!businessId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await listMaintenanceTicketsForHq(businessId);
      const messages = await listLatestOutletMessageTimes({
        businessId,
        ticketIds: next.map((row) => row.id),
      }).catch(() => ({ latestByTicket: {} as Record<string, string>, available: false }));
      const seenTicket = markSeenTicketId ? next.find((row) => row.id === markSeenTicketId) : undefined;
      if (seenTicket) {
        markNotificationsSeen([{
          id: createNotificationSeenId("maintenance", businessId, seenTicket.id),
          latestServerTimestampMs: seenTicket.updated_at || seenTicket.created_at,
        }]);
        setSeenVersion((value) => value + 1);
      }
      setRows(next);
      setLatestOutletMessageAt(messages.latestByTicket);
      setActiveTicket((prev) => (prev ? (next.find((row) => row.id === prev.id) ?? prev) : prev));
    } catch {
      toast.error("Gagal memuat tiket perbaikan");
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void reload();
    }, LIST_REFRESH_INTERVAL_MS);
    const throttle = createWakeThrottle(WAKE_THROTTLE_MS);
    const onWake = () => {
      if (!throttle.shouldRun()) return;
      void reload();
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    const stopListeningForPush = listenForPushDataUpdated(() => void reload());
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
      stopListeningForPush();
    };
  }, [reload]);

  const tabRows = useMemo(
    () => filterMaintenanceRequests(rows, tab),
    [rows, tab],
  );

  const unreadByTab = useMemo(() => {
    const hasUnread = (tickets: MaintenanceTicketWithOutlet[]) => tickets.some((row) =>
      isNotificationUnread(
        createNotificationSeenId("maintenance", businessId, row.id),
        row.updated_at || row.created_at,
      ) || isNotificationUnread(
        createNotificationSeenId("maintenance-chat", businessId, row.id),
        latestOutletMessageAt[row.id] || 0,
      ),
    );
    return {
      maintenance: hasUnread(filterMaintenanceRequests(rows, "maintenance")),
      purchase: hasUnread(filterMaintenanceRequests(rows, "purchase")),
    };
  }, [rows, latestOutletMessageAt, businessId, seenVersion]);

  const markTicketSeen = useCallback((row: MaintenanceTicketWithOutlet) => {
    markNotificationsSeen([{
      id: createNotificationSeenId("maintenance", businessId, row.id),
      latestServerTimestampMs: row.updated_at || row.created_at,
    }]);
    setSeenVersion((value) => value + 1);
  }, [businessId]);

  const markChatSeen = useCallback((row: MaintenanceTicketWithOutlet) => {
    markNotificationsSeen([{
      id: createNotificationSeenId("maintenance-chat", businessId, row.id),
      latestServerTimestampMs: latestOutletMessageAt[row.id] || 0,
    }]);
    setSeenVersion((value) => value + 1);
  }, [businessId, latestOutletMessageAt]);

  const isTicketUnread = (row: MaintenanceTicketWithOutlet) =>
    isNotificationUnread(
      createNotificationSeenId("maintenance", businessId, row.id),
      row.updated_at || row.created_at,
    ) || isNotificationUnread(
      createNotificationSeenId("maintenance-chat", businessId, row.id),
      latestOutletMessageAt[row.id] || 0,
    );

  const isChatUnread = (row: MaintenanceTicketWithOutlet) =>
    isNotificationUnread(
      createNotificationSeenId("maintenance-chat", businessId, row.id),
      latestOutletMessageAt[row.id] || 0,
    );

  useEffect(() => {
    if (activeTicket) markTicketSeen(activeTicket);
  }, [activeTicket, markTicketSeen]);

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
        ? tabRows
        : outletFilter === "__unknown_outlet__"
          ? tabRows.filter((row) => !String(row.outlet_id || "").trim())
          : tabRows.filter(
              (row) =>
                String(row.outlet_id || "").trim().toLowerCase() ===
                outletFilter.trim().toLowerCase(),
            );
    if (tab === "purchase") return base;
    return filterMaintenanceTickets(base, {
      category: categoryFilter,
      urgentOnly,
    });
  }, [tabRows, tab, outletFilter, categoryFilter, urgentOnly]);

  const statusCounts = useMemo(() => countMaintenanceByStatus(scopedRows), [scopedRows]);

  const filtered = useMemo(
    () =>
      statusFilter === "all" ? scopedRows : scopedRows.filter((row) => row.status === statusFilter),
    [scopedRows, statusFilter],
  );

  // Ringkasan kerusakan mengikuti filter cabang, bukan filter status/urgensi.
  const summaryRows = tab === "maintenance" ? scopedRows : [];
  const summary = useMemo(
    () => summarizeMaintenanceTickets(summaryRows, toWibMonthKey()),
    [summaryRows],
  );

  return (
    <div className="w-full max-w-none space-y-3 xl:max-w-5xl">
      <div className="flex items-center gap-2">
        <Wrench className="size-5 text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]" />
        <h1 className="text-lg font-black">Perbaikan &amp; Pengajuan</h1>
        <button
          type="button"
          onClick={() => void reload()}
          className="ml-auto text-[0.6875rem] font-bold text-muted-foreground hover:text-foreground"
        >
          Muat ulang
        </button>
      </div>

      <div role="tablist" aria-label="Jenis tiket outlet" className="grid grid-cols-2 border-b border-border">
        {([
          ["maintenance", "Kerusakan", Wrench],
          ["purchase", "Pengajuan Barang", PackagePlus],
        ] as const).map(([value, label, Icon]) => (
          <button
            key={value}
            role="tab"
            aria-selected={tab === value}
            type="button"
            onClick={() => {
              setTab(value);
              setStatusFilter("reported");
            }}
            data-testid={`hq-maintenance-tab-${value}`}
            className={cn(
              "relative -mb-px inline-flex items-center justify-center gap-1.5 border-b-2 px-2 py-2.5 text-xs font-black",
              tab === value ? "border-[var(--brand-primary)] text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]" : "border-transparent text-muted-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {label}
            {unreadByTab[value] && <span aria-label="Ada pengajuan atau chat baru" className="size-2 rounded-full bg-red-500" />}
          </button>
        ))}
      </div>

      {/* Baris ringkasan padat — empat angka dalam satu baris di layar sempit. */}
      {tab === "maintenance" && <section className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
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
      </section>}

      {/* Tab status ala Shopee: garis bawah hijau untuk tab aktif + angka jumlah. */}
      <div
        role="tablist"
        aria-label={tab === "purchase" ? "Status pengajuan barang" : "Status tiket perbaikan"}
        className="flex items-stretch gap-1 overflow-x-auto border-b border-border no-scrollbar [&::-webkit-scrollbar]:hidden"
      >
        {STATUS_TABS.map((statusTab) => {
          const count = statusTab.value === "all" ? statusCounts.all : statusCounts[statusTab.value];
          const active = statusFilter === statusTab.value;
          return (
            <button
              key={statusTab.value}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setStatusFilter(statusTab.value)}
              className={cn(
                "-mb-px shrink-0 border-b-2 px-2.5 pb-1.5 pt-1 text-xs font-black transition-colors",
                active
                  ? "border-[var(--brand-primary)] text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {tab === "purchase" && statusTab.label === "Dilaporkan" ? "Diajukan" : statusTab.label}
              <span className="ml-1 tabular-nums font-bold">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Filter ringkas; kategori dan urgensi hanya relevan untuk kerusakan. */}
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
        {tab === "maintenance" && <>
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
                ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                : "border-border bg-card text-muted-foreground",
            )}
          >
            Urgent saja
          </button>
        </>}
        <span className="ml-auto text-[0.6875rem] font-bold tabular-nums text-muted-foreground">
          {filtered.length} {tab === "purchase" ? "pengajuan" : "tiket"}
        </span>
      </div>

      {/* Daftar ringkas 1-2 baris; detail lengkap ada di drawer. */}
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {loading && tabRows.length === 0 ? (
          <p className="p-4 text-xs text-muted-foreground">Memuat tiket…</p>
        ) : filtered.length === 0 ? (
          <p className="p-4 text-xs text-muted-foreground">{tab === "purchase" ? "Tidak ada pengajuan barang pada filter ini." : "Tidak ada tiket pada filter ini."}</p>
        ) : (
          filtered.map((row) => (
            <TicketRow key={row.id} row={row} unread={isTicketUnread(row)} onOpen={() => { markTicketSeen(row); setActiveTicket(row); }} />
            ))
        )}
      </div>

      {activeTicket && (
        <TicketDetailDrawer
          row={activeTicket}
          businessId={businessId}
          unreadChat={isChatUnread(activeTicket)}
          onClose={() => setActiveTicket(null)}
          onChatOpened={() => markChatSeen(activeTicket)}
          onChanged={(updated) => {
            markTicketSeen(updated);
            setRows((current) => current.map((row) => row.id === updated.id ? updated : row));
            setActiveTicket(updated);
            void reload(updated.id);
          }}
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
        tone === "accent" && "border-[#E2E8F0] bg-[#F8FAFC]",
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

function TicketRow({ row, unread, onOpen }: { row: MaintenanceTicketWithOutlet; unread: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="maintenance-hq-row"
      className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left hover:bg-muted/40"
    >
      {/*
        Daftar tidak memuat foto base64 (hemat Egress 2.0.48). Thumbnail di sini
        dulu menarik ± 100 KB per baris setiap poller. Ikon ringan dipakai
        sebagai penanda "ada foto"; foto asli dimuat saat tiket dibuka.
      */}
      <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
        <ImageIcon className="size-4 text-muted-foreground" />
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
          <span className="inline-flex max-w-[9rem] items-center gap-0.5 truncate rounded bg-[var(--brand-primary)] px-1 py-px font-black text-white">
            <Store className="size-2.5 shrink-0" />
            <span className="truncate">{row.outlet_name}</span>
          </span>
          {row.request_type === "purchase" ? (
            <span className="truncate">{row.quantity || 1} barang · {row.estimated_price == null ? "Harga belum diisi" : formatRupiah(row.estimated_price)}</span>
          ) : (
            <span className="truncate">{MAINTENANCE_CATEGORY_LABEL[row.category]}</span>
          )}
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
        {maintenanceRequestStatusLabel(row)}
      </span>
      {unread && <span aria-label="Tiket atau chat belum dibaca" className="size-2 shrink-0 rounded-full bg-red-500" />}
    </button>
  );
}

function TicketDetailDrawer({
  row,
  businessId,
  unreadChat,
  onClose,
  onChatOpened,
  onChanged,
  onZoomPhoto,
}: {
  row: MaintenanceTicketWithOutlet;
  businessId: string;
  unreadChat: boolean;
  onClose: () => void;
  onChatOpened: () => void;
  onChanged: (updated: MaintenanceTicketWithOutlet) => void;
  onZoomPhoto: (src: string) => void;
}) {
  const [notes, setNotes] = useState(row.hq_notes ?? "");
  const [cost, setCost] = useState(row.repair_cost ? String(row.repair_cost) : "");
  const [busy, setBusy] = useState(false);
  const [isFullChatOpen, setIsFullChatOpen] = useState(false);
  // Foto bukti dimuat sekali saat drawer dibuka (tidak ikut query daftar).
  const { photo, loading: photoLoading } = useMaintenanceTicketPhoto(row.id);

  useEffect(() => {
    setNotes(row.hq_notes ?? "");
    setCost(row.repair_cost ? String(row.repair_cost) : "");
  }, [row.id, row.hq_notes, row.repair_cost]);

  useEffect(() => {
    if (isFullChatOpen && unreadChat) onChatOpened();
  }, [isFullChatOpen, unreadChat, onChatOpened]);

  const saveUpdate = async (patch: { status?: MaintenanceStatus; hqNotes?: string | null }) => {
    setBusy(true);
    try {
      const parsedCost = cost.trim() === "" ? undefined : Number(cost.replace(/[^\d.-]/g, ""));
      await updateMaintenanceTicketHq(row.id, businessId, {
        status: patch.status,
        hqNotes: patch.hqNotes !== undefined ? patch.hqNotes : notes.trim() || null,
        repairCost: Number.isFinite(parsedCost as number) ? parsedCost : undefined,
      });
      const updatedAt = new Date().toISOString();
      onChanged({
        ...row,
        status: patch.status ?? row.status,
        hq_notes: patch.hqNotes !== undefined ? patch.hqNotes : notes.trim() || row.hq_notes,
        repair_cost: Number.isFinite(parsedCost as number) ? parsedCost as number : row.repair_cost,
        resolved_at: patch.status === "resolved" ? updatedAt : row.resolved_at,
        updated_at: updatedAt,
      });
      toast.success(row.request_type === "purchase" ? "Pengajuan diperbarui" : "Tiket diperbarui");
      // Push Notification Native ke tablet cabang pemilik tiket.
      pushEvents.maintenanceTicketUpdated({
        businessId,
        outletId: row.outlet_id,
        entityId: row.id,
        title: row.title,
        status: patch.status || row.status,
      });
    } catch {
      toast.error("Gagal memperbarui tiket");
    } finally {
      setBusy(false);
    }
  };

  const rejectPurchase = () => {
    const reason = window.prompt("Masukkan alasan penolakan pengajuan barang")?.trim();
    if (!reason) return;
    setNotes(`Ditolak: ${reason}`);
    void saveUpdate({ status: "resolved", hqNotes: `Ditolak: ${reason}` });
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
          <h2 className="min-w-0 flex-1 truncate text-sm font-black">
            {row.request_type === "purchase" ? "Pengajuan Barang" : "Detail Kerusakan"}: {row.title}
          </h2>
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
            <span className="inline-flex items-center gap-1 rounded bg-[var(--brand-primary)] px-1.5 py-0.5 text-[0.625rem] font-black text-white">
              <Store className="size-2.5" />
              {row.outlet_name}
            </span>
            {row.request_type === "purchase" ? (
              <span className="rounded border border-border bg-card px-1.5 py-0.5 text-[0.625rem] font-bold">
                {row.quantity || 1} unit · {row.estimated_price == null ? "Estimasi belum diisi" : formatRupiah(row.estimated_price)}
              </span>
            ) : (
              <span className="rounded border border-border bg-card px-1.5 py-0.5 text-[0.625rem] font-bold">
                {MAINTENANCE_CATEGORY_LABEL[row.category]}
              </span>
            )}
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

          {row.request_type === "purchase" && isPurchaseRequestRejected(row) && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs font-bold text-destructive">
              Status: Ditolak
            </p>
          )}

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

          {photo ? (
            <button
              type="button"
              onClick={() => onZoomPhoto(photo)}
              className="block w-full overflow-hidden rounded-lg border border-border bg-muted"
              title="Klik untuk memperbesar foto"
            >
              <img
                src={photo}
                alt="Foto kerusakan"
                className="max-h-56 w-full object-contain"
              />
            </button>
          ) : photoLoading ? (
            <p className="rounded-lg border border-dashed border-border p-2 text-center text-[0.625rem] text-muted-foreground">
              Memuat foto…
            </p>
          ) : (
            <p className="rounded-lg border border-dashed border-border p-2 text-center text-[0.625rem] text-muted-foreground">
              Tidak ada foto bukti kerusakan.
            </p>
          )}

          {row.request_type === "purchase" ? (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="h-8 text-[0.6875rem] font-bold"
                onClick={() => void saveUpdate({ status: "in_progress", hqNotes: isPurchaseRequestRejected(row) ? null : undefined })}
              >
                <RotateCw className="mr-1 size-3" /> Setujui / Diproses
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busy}
                className="flex min-h-9 flex-wrap items-center justify-center whitespace-normal px-3 text-center leading-tight bg-[var(--brand-primary)] text-[0.6875rem] font-bold text-white hover:bg-[var(--brand-primary-hover)]"
                onClick={() => void saveUpdate({ status: "resolved", hqNotes: isPurchaseRequestRejected(row) ? null : undefined })}
              >
                <PackageCheck className="mr-1 size-3 shrink-0" /> Sudah Dibeli
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="h-8 border-destructive/40 text-[0.6875rem] font-bold text-destructive hover:bg-destructive/5"
                onClick={rejectPurchase}
              >
                Tolak
              </Button>
            </div>
          ) : (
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
                    nextStep === "resolved" && "bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)]",
                  )}
                  onClick={() => void saveUpdate({ status: nextStep })}
                >
                  {nextStep === "in_progress" ? "Tandai" : "Selesai"}{" "}
                  {MAINTENANCE_STATUS_LABEL[nextStep]}
                  <ArrowRight className="ml-1 size-3" />
                </Button>
              )}
            </div>
          )}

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
                className="text-[0.625rem] font-bold text-[var(--brand-text)] hover:underline dark:text-[var(--brand-text-on-dark)]"
              >
                Buka Tugas Owner
              </Link>
            </div>
          </div>

          {/* Detail tiket berisi info, tracker, foto, dan tindak lanjut.
              Ruang chat penuh hanya dibuka lewat tombol "Chat Cabang". */}
          <Button
            type="button"
            className="h-9 w-full bg-[var(--brand-primary)] text-xs font-black text-white hover:bg-[var(--brand-primary-hover)]"
            onClick={() => { onChatOpened(); setIsFullChatOpen(true); }}
          >
            <MessageSquare className="mr-1.5 size-3.5" />
            Chat Cabang
            {unreadChat && <span aria-label="Pesan baru dari outlet belum dibaca" className="ml-auto size-2 rounded-full bg-red-500 ring-2 ring-white" />}
          </Button>
        </div>
      </aside>
      {isFullChatOpen && createPortal(
        <div
          data-testid="hq-maintenance-full-chat"
          data-backdrop-locked="true"
          className="fixed inset-0 z-[10040] flex items-center justify-center bg-black/60 p-2 sm:p-4"
        >
          <div className="flex h-[min(92dvh,760px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl">
            <header className="flex shrink-0 items-center gap-3 border-b border-[#E2E8F0] bg-white px-5 py-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-black text-[#0F172A]">Chat Cabang</h3>
              </div>
              <button
                type="button"
                aria-label="Kembali ke Detail Tiket"
                onClick={() => setIsFullChatOpen(false)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-2 py-1.5 text-[0.6875rem] font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" />
                Detail Tiket
              </button>
              <button
                type="button"
                aria-label="Tutup chat Cabang"
                onClick={() => setIsFullChatOpen(false)}
                className="rounded-lg p-2 hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </header>
            <div className="shrink-0 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4 text-xs text-[#0F172A]">
              <p className="font-bold">{row.title}</p>
              <p className="mt-1 text-[0.6875rem] text-muted-foreground">{row.outlet_name} · {toWibDateTimeLabel(row.created_at)}</p>
            </div>
            <MaintenanceTicketChat
              businessId={businessId}
              ticketId={row.id}
              senderRole="hq"
              senderName="HQ / Owner"
              onActivity={() => onChanged(row)}
              expanded
              className="min-h-0 flex-1"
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
