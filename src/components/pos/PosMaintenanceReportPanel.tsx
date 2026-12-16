import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useAnimatedPresence } from "@/hooks/use-animated-presence";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileText,
  ImagePlus,
  Loader2,
  MessageSquare,
  RotateCw,
  Store,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { compressPhotoToDataUrl } from "@/lib/photo-compress";
import {
  createMaintenanceTicket,
  listMaintenanceTicketsForOutlet,
  resolveTicketOutletId,
  MAINTENANCE_CATEGORY_LABEL,
  MAINTENANCE_STATUS_LABEL,
  type MaintenanceCategory,
  type MaintenanceStatus,
  type MaintenanceTicketWithOutlet,
} from "@/services/outlet-maintenance.service";
import { formatRelativeWibTime, toWibDateTimeLabel } from "@/lib/owner-agenda";
import {
  countMaintenanceByStatus,
  filterMaintenanceRequests,
  maintenanceProgressIndex,
  type MaintenanceFilterStatus,
} from "@/lib/maintenance-agenda";
import { MaintenanceStatusTracker } from "@/components/maintenance/MaintenanceStatusTracker";
import { MaintenanceTicketChat } from "@/components/maintenance/MaintenanceTicketChat";
import { listLatestHqMessageTimes } from "@/services/outlet-maintenance-messages.service";
import {
  createWakeThrottle,
  LIST_REFRESH_INTERVAL_MS,
  WAKE_THROTTLE_MS,
} from "@/lib/egress-budget";
import { useMaintenanceTicketPhoto } from "@/hooks/useMaintenanceTicketPhoto";
import { pushEvents } from "@/services/push-notifications.service";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";
import {
  createNotificationSeenId,
  isNotificationUnread,
  markNotificationsSeen,
} from "@/lib/notification-state";

type PosView = "form" | "list" | "detail";

/** Tiga ikon status ala Shopee di layar utama. */
const STATUS_ICON_TABS: Array<{
  value: Exclude<MaintenanceFilterStatus, "all">;
  label: string;
  Icon: typeof FileText;
}> = [
  { value: "reported", label: "Dilaporkan", Icon: FileText },
  { value: "in_progress", label: "Diproses", Icon: Clock3 },
  { value: "resolved", label: "Selesai", Icon: CheckCircle2 },
];

const CATEGORY_ORDER: MaintenanceCategory[] = [
  "printer_tablet",
  "kompor_gas",
  "freezer_kulkas",
  "listrik_air",
  "lainnya",
];

export function PosMaintenanceReportPanel({
  businessId,
  outletId,
  reporterName,
  compactLabel = false,
}: {
  businessId: string;
  outletId: string | null;
  reporterName: string;
  /** Teks ringkas ("Lapor") untuk toolbar tablet yang sempit. */
  compactLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const isOpenMounted = useAnimatedPresence(open);
  const [view, setView] = useState<PosView>("form");
  const [listStatus, setListStatus] = useState<Exclude<MaintenanceFilterStatus, "all">>("reported");
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [rows, setRows] = useState<MaintenanceTicketWithOutlet[]>([]);
  const [latestHqMessageAt, setLatestHqMessageAt] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [seenVersion, setSeenVersion] = useState(0);

  const [category, setCategory] = useState<MaintenanceCategory>("printer_tablet");
  const [urgency, setUrgency] = useState<"normal" | "urgent">("normal");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!businessId) {
      setRows([]);
      return;
    }
    setLoading(true);
    try {
      // Daftar POS tetap milik cabang ini: bila sesi lokal kosong, resolve dulu
      // ke UUID cabang asli agar tiket baru langsung terlihat di tab status.
      const resolvedOutletId = await resolveTicketOutletId({ businessId, outletId });
      if (!resolvedOutletId) {
        setRows([]);
        return;
      }
      const nextRows = filterMaintenanceRequests(
        await listMaintenanceTicketsForOutlet(businessId, resolvedOutletId),
        "maintenance",
      );
      const latestMessages = await listLatestHqMessageTimes({
        businessId,
        ticketIds: nextRows.map((row) => row.id),
      }).catch(() => ({ latestByTicket: {} as Record<string, string>, available: false }));
      setLatestHqMessageAt(latestMessages.latestByTicket);
      setRows(nextRows);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [businessId, outletId]);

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

  const counts = useMemo(() => countMaintenanceByStatus(rows), [rows]);
  const statusRows = useMemo(
    () => rows.filter((row) => row.status === listStatus),
    [rows, listStatus],
  );
  const activeTicket = useMemo(
    () => rows.find((row) => row.id === activeTicketId) ?? null,
    [rows, activeTicketId],
  );
  /** Pesan HQ yang lebih baru dari kunjungan terakhir ke tiket tersebut. */
  const unreadChatCountFor = useCallback(
    (ticketId: string): number => {
      const latestHqAt = latestHqMessageAt[ticketId];
      if (!latestHqAt) return 0;
      return isNotificationUnread(
        createNotificationSeenId("maintenance-chat", businessId, ticketId),
        latestHqAt,
      ) ? 1 : 0;
    },
    [latestHqMessageAt, businessId],
  );

  const hasUnreadUpdates = useMemo(() => {
    return rows.some((row) => isNotificationUnread(
      createNotificationSeenId("maintenance", businessId, row.id),
      row.updated_at || row.created_at,
    ) || isNotificationUnread(
      createNotificationSeenId("maintenance-chat", businessId, row.id),
      latestHqMessageAt[row.id] || 0,
    ));
  }, [rows, latestHqMessageAt, businessId, seenVersion]);

  const markTicketSeen = useCallback((row: MaintenanceTicketWithOutlet) => {
    markNotificationsSeen([{
      id: createNotificationSeenId("maintenance", businessId, row.id),
      latestServerTimestampMs: row.updated_at || row.created_at,
    }]);
    setSeenVersion((version) => version + 1);
  }, [businessId]);

  useEffect(() => {
    if (view === "detail" && activeTicket) markTicketSeen(activeTicket);
  }, [view, activeTicket, markTicketSeen]);

  const markChatSeen = useCallback((row: MaintenanceTicketWithOutlet) => {
    markNotificationsSeen([{
      id: createNotificationSeenId("maintenance-chat", businessId, row.id),
      latestServerTimestampMs: latestHqMessageAt[row.id] || 0,
    }]);
    setSeenVersion((version) => version + 1);
  }, [businessId, latestHqMessageAt]);

  const isTicketUnread = (row: MaintenanceTicketWithOutlet) =>
    isNotificationUnread(
      createNotificationSeenId("maintenance", businessId, row.id),
      row.updated_at || row.created_at,
    ) || isNotificationUnread(
      createNotificationSeenId("maintenance-chat", businessId, row.id),
      latestHqMessageAt[row.id] || 0,
    );

  const closePanel = () => {
    setOpen(false);
    setView("form");
    setActiveTicketId(null);
  };

  const openStatusList = (status: Exclude<MaintenanceFilterStatus, "all">) => {
    setListStatus(status);
    setView("list");
    void reload();
  };

  const onFile = async (file: File | null) => {
    if (!file) return;
    try {
      setPhoto(await compressPhotoToDataUrl(file));
    } catch {
      toast.error("Gagal mengompres foto");
    }
  };

  const submit = async () => {
    if (!businessId) {
      toast.error("Bisnis aktif belum terdeteksi. Muat ulang aplikasi.");
      return;
    }
    if (!title.trim()) {
      toast.error("Isi judul laporan");
      return;
    }
    setSubmitting(true);
    try {
      // Jangan pernah mengirim "" / "all" / "default": resolve ke UUID cabang
      // asli dari sesi/akun cabang aktif sebelum insert.
      const resolvedOutletId = await resolveTicketOutletId({ businessId, outletId });
      if (!resolvedOutletId) {
        toast.error("Cabang aktif belum terdeteksi", {
          description: "Pilih cabang di POS lalu kirim ulang laporan.",
        });
        return;
      }
      const createdTicket = await createMaintenanceTicket({
        businessId,
        outletId: resolvedOutletId,
        requestType: "maintenance",
        reportedByName: reporterName,
        category,
        urgency,
        title,
        description,
        photoDataUrl: photo,
      });
      markNotificationsSeen([{
        id: createNotificationSeenId("maintenance", businessId, createdTicket.id),
        latestServerTimestampMs: createdTicket.updated_at || createdTicket.created_at,
      }]);
      toast.success("Laporan terkirim ke HQ");
      pushEvents.maintenanceTicketCreated({
        businessId,
        outletId: resolvedOutletId,
        title: title.trim(),
        requestType: "maintenance",
      });
      setTitle("");
      setDescription("");
      setPhoto(null);
      setUrgency("normal");
      await reload();
      setListStatus("reported");
      setView("list");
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
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-2 relative text-[0.6875rem] font-bold text-muted-foreground hover:text-foreground"
        title="Lapor kerusakan outlet ke HQ"
      >
        <Wrench className="size-3" />
        {compactLabel ? "Lapor" : "Lapor Kerusakan"}
        {hasUnreadUpdates && <span aria-label="Update dari HQ belum dilihat" className="absolute -right-1 -top-1 size-2.5 rounded-full bg-red-500 ring-2 ring-background" />}
      </button>

      {isOpenMounted &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-state={open ? "open" : "closed"}
            data-backdrop-locked="true"
            className="ios-modal-overlay fixed inset-0 z-[10015] flex items-center justify-center p-2 sm:p-3"
          >
            <div
              data-state={open ? "open" : "closed"}
              className="ios-modal-surface flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card"
            >
              <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
                {view !== "form" ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (view === "detail") setView("list");
                      else setView("form");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[0.6875rem] font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <ArrowLeft className="size-3.5" />
                    {view === "detail" ? "Daftar" : "Form Lapor"}
                  </button>
                ) : (
                  <Wrench className="size-4 text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]" />
                )}
                <h3 className="min-w-0 flex-1 truncate text-xs font-black">
                  {view === "form"
                    ? "Lapor Kerusakan Outlet"
                    : view === "list"
                      ? `${STATUS_ICON_TABS.find((tab) => tab.value === listStatus)?.label ?? "Laporan"} (${statusRows.length})`
                      : "Detail Tiket"}
                </h3>
                <button
                  type="button"
                  onClick={() => void reload()}
                  aria-label="Muat ulang"
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <RotateCw className={cn("size-3.5", loading && "animate-spin")} />
                </button>
                <button
                  type="button"
                  onClick={closePanel}
                  aria-label="Tutup"
                  className="rounded-lg p-1.5 hover:bg-muted"
                >
                  <X className="size-4" />
                </button>
              </header>

              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {view === "form" && (
                  <ReportForm
                    category={category}
                    setCategory={setCategory}
                    urgency={urgency}
                    setUrgency={setUrgency}
                    title={title}
                    setTitle={setTitle}
                    description={description}
                    setDescription={setDescription}
                    photo={photo}
                    onFile={(file) => void onFile(file)}
                    onClearPhoto={() => setPhoto(null)}
                    submitting={submitting}
                    onSubmit={() => void submit()}
                    statusCounts={{
                      reported: counts.reported,
                      in_progress: counts.in_progress,
                      resolved: counts.resolved,
                    }}
                    onOpenStatus={openStatusList}
                  />
                )}

                {view === "list" && (
                  <StatusTicketList
                    status={listStatus}
                    onChangeStatus={openStatusList}
                    rows={statusRows}
                    loading={loading}
                    isTicketUnread={isTicketUnread}
                    onOpenTicket={(id) => {
                      const row = rows.find((candidate) => candidate.id === id);
                      if (row) markTicketSeen(row);
                      setActiveTicketId(id);
                      setView("detail");
                    }}
                    onBackToForm={() => setView("form")}
                  />
                )}

                {view === "detail" && activeTicket && (
                  <TicketDetail
                    row={activeTicket}
                    businessId={businessId}
                    reporterName={reporterName}
                    unreadChatCount={unreadChatCountFor(activeTicket.id)}
                    onZoomPhoto={setZoomPhoto}
                    onChatActivity={() => void reload()}
                    onChatOpened={() => markChatSeen(activeTicket)}
                  />
                )}

                {view === "detail" && !activeTicket && (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Tiket tidak ditemukan. Muat ulang daftar.
                  </p>
                )}
              </div>
            </div>
          </div>,
          document.body,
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
    </>
  );
}

function ReportForm({
  category,
  setCategory,
  urgency,
  setUrgency,
  title,
  setTitle,
  description,
  setDescription,
  photo,
  onFile,
  onClearPhoto,
  submitting,
  onSubmit,
  statusCounts,
  onOpenStatus,
}: {
  category: MaintenanceCategory;
  setCategory: (value: MaintenanceCategory) => void;
  urgency: "normal" | "urgent";
  setUrgency: (value: "normal" | "urgent") => void;
  title: string;
  setTitle: (value: string) => void;
  description: string;
  setDescription: (value: string) => void;
  photo: string | null;
  onFile: (file: File | null) => void;
  onClearPhoto: () => void;
  submitting: boolean;
  onSubmit: () => void;
  statusCounts: { reported: number; in_progress: number; resolved: number };
  onOpenStatus: (status: Exclude<MaintenanceFilterStatus, "all">) => void;
}) {
  return (
    <div className="space-y-3">
      {/* Ikon status ala Shopee: badge angka, tanpa emoji, tanpa warna amber. */}
      <div className="grid grid-cols-3 gap-1.5">
        {STATUS_ICON_TABS.map(({ value, label, Icon }) => {
          const count = statusCounts[value];
          return (
            <button
              key={value}
              type="button"
              data-testid={`pos-maintenance-status-${value}`}
              onClick={() => onOpenStatus(value)}
              className="relative flex flex-col items-center gap-0.5 rounded-xl border border-border bg-background px-1 py-2 font-bold text-muted-foreground hover:border-[var(--brand-primary)]/40 hover:text-foreground"
            >
              <Icon className="size-4 text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]" />
              <span className="text-[0.5625rem] leading-tight">{label}</span>
              {count > 0 && (
                <span className="absolute -right-1 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-[var(--brand-primary)] px-1 text-[0.5625rem] font-black tabular-nums text-white">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <label className="block space-y-1">
        <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">
          Kategori alat
        </span>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as MaintenanceCategory)}
          className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-bold"
        >
          {CATEGORY_ORDER.map((key) => (
            <option key={key} value={key}>
              {MAINTENANCE_CATEGORY_LABEL[key]}
            </option>
          ))}
        </select>
      </label>

      <div className="space-y-1">
        <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">
          Tingkat urgensi
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setUrgency("normal")}
            className={cn(
              "h-8 rounded-lg text-[0.6875rem] font-black",
              urgency === "normal"
                ? "bg-[var(--brand-primary)] text-white"
                : "border border-border text-muted-foreground",
            )}
          >
            Normal
          </button>
          <button
            type="button"
            onClick={() => setUrgency("urgent")}
            className={cn(
              "inline-flex h-8 items-center justify-center gap-1 rounded-lg text-[0.6875rem] font-black",
              urgency === "urgent"
                ? "bg-destructive text-white"
                : "border border-border text-muted-foreground",
            )}
          >
            <TriangleAlert className="size-3" />
            Urgent
          </button>
        </div>
      </div>

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Judul singkat (mis. printer struk macet)"
        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
      />
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Catatan tambahan (opsional)"
        className="min-h-16 w-full rounded-lg border border-border bg-background p-2 text-xs"
      />

      {photo ? (
        <div className="relative">
          <img
            src={photo}
            alt="Pratinjau foto bukti"
            className="max-h-40 w-full rounded-lg border border-border object-contain"
          />
          <button
            type="button"
            onClick={onClearPhoto}
            aria-label="Hapus foto"
            className="absolute right-1.5 top-1.5 rounded-full bg-destructive p-1 text-white"
          >
            <X className="size-3" />
          </button>
        </div>
      ) : (
        <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-xs font-black text-[#0F172A]">
          <ImagePlus className="size-4" />
          Ambil Foto / Pilih Foto Bukti
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => onFile(e.target.files?.[0] ?? null)}
          />
        </label>
      )}

      <Button
        type="button"
        disabled={submitting}
        onClick={onSubmit}
        className="h-10 w-full font-black bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)]"
      >
        {submitting ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
        Kirim Laporan
      </Button>
    </div>
  );
}

function StatusTicketList({
  status,
  onChangeStatus,
  rows,
  loading,
  isTicketUnread,
  onOpenTicket,
  onBackToForm,
}: {
  status: Exclude<MaintenanceFilterStatus, "all">;
  onChangeStatus: (status: Exclude<MaintenanceFilterStatus, "all">) => void;
  rows: MaintenanceTicketWithOutlet[];
  loading: boolean;
  isTicketUnread: (row: MaintenanceTicketWithOutlet) => boolean;
  onOpenTicket: (id: string) => void;
  onBackToForm: () => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex gap-1.5">
        {STATUS_ICON_TABS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            onClick={() => onChangeStatus(value)}
            className={cn(
              "inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg text-[0.625rem] font-black",
              status === value
                ? "bg-[var(--brand-primary)] text-white"
                : "border border-border text-muted-foreground",
            )}
          >
            <Icon className="size-3" />
            {label}
          </button>
        ))}
      </div>

      {loading && rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">Memuat laporan…</p>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          Tidak ada laporan berstatus {MAINTENANCE_STATUS_LABEL[status as MaintenanceStatus]}.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onOpenTicket(row.id)}
                className="flex w-full items-center gap-2 px-2 py-2 text-left hover:bg-muted/40"
              >
                {/* Foto tidak ikut query daftar (hemat Egress 2.0.48). */}
                <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
                  <ImagePlus className="size-3.5 text-muted-foreground" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1">
                    <span className="truncate text-xs font-black">{row.title}</span>
                    {row.urgency === "urgent" && (
                      <TriangleAlert className="size-3 shrink-0 text-destructive" />
                    )}
                  </span>
                  <span className="flex items-center gap-1 text-[0.625rem] text-muted-foreground">
                    <span className="truncate">{MAINTENANCE_CATEGORY_LABEL[row.category]}</span>
                    <span className="shrink-0">· {formatRelativeWibTime(row.created_at)}</span>
                    {Boolean(row.message_count) && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 font-bold tabular-nums">
                        <MessageSquare className="size-2.5" />
                        {row.message_count}
                      </span>
                    )}
                  </span>
                </span>
                {isTicketUnread(row) && <span aria-label="Tiket atau chat belum dibaca" className="size-2 shrink-0 rounded-full bg-red-500" />}
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <Button
        type="button"
        variant="outline"
        onClick={onBackToForm}
        className="h-8 w-full text-[0.6875rem] font-bold"
      >
        <ArrowLeft className="mr-1 size-3" />
        Kembali ke Form Lapor
      </Button>
    </div>
  );
}

function TicketDetail({
  row,
  businessId,
  reporterName,
  onZoomPhoto,
  onChatActivity,
  onChatOpened,
  unreadChatCount = 0,
}: {
  row: MaintenanceTicketWithOutlet;
  businessId: string;
  reporterName: string;
  onZoomPhoto: (src: string) => void;
  onChatActivity: () => void;
  onChatOpened: () => void;
  unreadChatCount?: number;
}) {
  const activeIndex = maintenanceProgressIndex(row.status);
  const hasReply = Boolean(row.hq_notes && row.hq_notes.trim());
  const [isFullChatOpen, setIsFullChatOpen] = useState(false);
  // Foto bukti dimuat sekali saat detail dibuka (tidak ikut query daftar).
  const { photo, loading: photoLoading } = useMaintenanceTicketPhoto(row.id);

  useEffect(() => {
    if (isFullChatOpen && unreadChatCount > 0) onChatOpened();
  }, [isFullChatOpen, unreadChatCount, onChatOpened]);

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-sm font-black break-words">{row.title}</p>
        <p className="flex flex-wrap items-center gap-1.5 text-[0.625rem] text-muted-foreground">
          <span className="inline-flex items-center gap-0.5 font-bold">
            <Store className="size-2.5" />
            {row.outlet_name}
          </span>
          <span>· {MAINTENANCE_CATEGORY_LABEL[row.category]}</span>
          <span>· {toWibDateTimeLabel(row.created_at)}</span>
          {row.urgency === "urgent" && (
            <span className="inline-flex items-center gap-0.5 font-black text-destructive">
              <TriangleAlert className="size-2.5" />
              Urgent
            </span>
          )}
        </p>
      </div>

      <MaintenanceStatusTracker status={row.status} compact />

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
            className="max-h-44 w-full object-contain"
          />
        </button>
      ) : photoLoading ? (
        <p className="rounded-lg border border-dashed border-border p-2 text-center text-[0.625rem] text-muted-foreground">
          Memuat foto…
        </p>
      ) : (
        <p className="rounded-lg border border-dashed border-border p-2 text-center text-[0.625rem] text-muted-foreground">
          Tidak ada foto bukti.
        </p>
      )}

      <div className="space-y-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
        <p className="inline-flex items-center gap-1 text-[0.625rem] font-black uppercase tracking-wide text-[var(--brand-text)]">
          <Wrench className="size-3" />
          Tindak lanjut HQ
        </p>
        {hasReply ? (
          <p className="text-[0.6875rem] leading-snug break-words text-foreground">
            {row.hq_notes}
          </p>
        ) : (
          <p className="text-[0.625rem] text-muted-foreground">
            {activeIndex >= 2 ? "Tiket selesai." : "Belum ada balasan HQ."}
          </p>
        )}
        {row.repair_cost > 0 && (
          <p className="text-[0.625rem] font-bold tabular-nums text-muted-foreground">
            Biaya perbaikan: {new Intl.NumberFormat("id-ID").format(row.repair_cost)}
          </p>
        )}
      </div>

      {/* Detail tiket = info + tracker + foto + tindak lanjut HQ + tombol chat.
          Ruang chat penuh (dengan Balas Cepat & input pesan) hanya dibuka lewat
          tombol "Chat HQ" supaya tidak ada dua kotak chat bertumpuk. */}
      <button
        type="button"
        onClick={() => { onChatOpened(); setIsFullChatOpen(true); }}
        className="relative inline-flex h-10 w-full items-center justify-center rounded-lg border border-[var(--brand-primary)]/40 bg-white text-xs font-black text-[var(--brand-text)] hover:bg-[#F8FAFC]"
      >
        <MessageSquare className="mr-1.5 size-3.5" />
        Chat HQ
        {unreadChatCount > 0 && (
          <span
            aria-label={`${unreadChatCount} pesan HQ belum dibaca`}
            className="absolute -right-1 -top-1 size-2.5 rounded-full bg-red-500 ring-2 ring-white"
          />
        )}
      </button>

      {isFullChatOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-testid="pos-maintenance-full-chat"
            data-backdrop-locked="true"
            className="fixed inset-0 z-[10040] flex items-center justify-center bg-black/60 p-2 sm:p-4"
          >
            <div className="flex h-[min(92dvh,760px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl">
              <header className="flex shrink-0 items-center gap-3 border-b border-[#E2E8F0] bg-white px-5 py-4">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-black text-[#0F172A]">Chat HQ</h3>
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
                    aria-label="Tutup chat HQ"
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
                senderRole="outlet"
                senderName={reporterName}
                onActivity={onChatActivity}
                expanded
                className="min-h-0 flex-1"
              />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
