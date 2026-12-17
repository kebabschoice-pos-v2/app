import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock3,
  ImagePlus,
  Loader2,
  MessageSquare,
  RotateCw,
  Store,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { MaintenanceStatusTracker } from "@/components/maintenance/MaintenanceStatusTracker";
import { MaintenanceTicketChat } from "@/components/maintenance/MaintenanceTicketChat";
import { cn } from "@/lib/utils";
import { compressPhotoToDataUrl } from "@/lib/photo-compress";
import { formatRelativeWibTime, toWibDateTimeLabel } from "@/lib/owner-agenda";
import {
  createMaintenanceTicket,
  isPurchaseRequestRejected,
  listMaintenanceTicketsForOutlet,
  MAINTENANCE_CATEGORY_LABEL,
  MAINTENANCE_STATUS_LABEL,
  maintenanceRequestStatusLabel,
  resolveTicketOutletId,
  type MaintenanceCategory,
  type MaintenanceStatus,
  type MaintenanceTicketWithOutlet,
} from "@/services/outlet-maintenance.service";
import { pushEvents } from "@/services/push-notifications.service";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";
import { listLatestHqMessageTimes } from "@/services/outlet-maintenance-messages.service";
import {
  createWakeThrottle,
  LIST_REFRESH_INTERVAL_MS,
  WAKE_THROTTLE_MS,
} from "@/lib/egress-budget";
import { useMaintenanceTicketPhoto } from "@/hooks/useMaintenanceTicketPhoto";
import type { MaintenanceFilterStatus } from "@/lib/maintenance-agenda";
import { filterMaintenanceRequests } from "@/lib/maintenance-agenda";
import {
  createNotificationScopeId,
  createNotificationSeenId,
  isNotificationUnread,
  markNotificationsSeen,
} from "@/lib/notification-state";

type MaintenanceTab = "maintenance" | "purchase";
type TicketView = "list" | "form" | "detail";

const STATUS_TABS: Array<{ value: Exclude<MaintenanceFilterStatus, "all">; label: string; Icon: typeof Clock3 }> = [
  { value: "reported", label: "Dilaporkan", Icon: Clock3 },
  { value: "in_progress", label: "Diproses", Icon: RotateCw },
  { value: "resolved", label: "Selesai", Icon: CheckCircle2 },
];

const CATEGORIES: MaintenanceCategory[] = [
  "printer_tablet",
  "kompor_gas",
  "freezer_kulkas",
  "listrik_air",
  "lainnya",
];

function formatPrice(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(Number(value))) return "Belum diisi";
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value));
}

export function PosMaintenancePage({
  businessId,
  outletId,
  reporterName,
  notificationUserId,
}: {
  businessId: string;
  outletId: string | null;
  reporterName: string;
  notificationUserId: string;
}) {
  const [rows, setRows] = useState<MaintenanceTicketWithOutlet[]>([]);
  const [resolvedOutletId, setResolvedOutletId] = useState<string | null>(null);
  const [latestHqMessageAt, setLatestHqMessageAt] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [loadedNotificationScope, setLoadedNotificationScope] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [tab, setTab] = useState<MaintenanceTab>("maintenance");
  const [view, setView] = useState<TicketView>("list");
  const [listStatus, setListStatus] = useState<Exclude<MaintenanceFilterStatus, "all">>("reported");
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [seenVersion, setSeenVersion] = useState(0);
  const [category, setCategory] = useState<MaintenanceCategory>("printer_tablet");
  const [urgency, setUrgency] = useState<"normal" | "urgent">("normal");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [estimatedPrice, setEstimatedPrice] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const notificationScopeId = createNotificationScopeId(
    businessId,
    resolvedOutletId || outletId,
    notificationUserId,
  );
  const notificationScopeKey = resolvedOutletId || outletId
    ? `${businessId}:${resolvedOutletId || outletId}`
    : null;

  const reload = useCallback(async () => {
    if (!businessId) {
      setRows([]);
      setLoadedNotificationScope(null);
      return;
    }
    setLoading(true);
    try {
      const resolvedOutletId = await resolveTicketOutletId({ businessId, outletId });
      if (!resolvedOutletId) {
        setResolvedOutletId(null);
        setRows([]);
        setLoadedNotificationScope(null);
        return;
      }
      setResolvedOutletId(resolvedOutletId);
      const nextRows = await listMaintenanceTicketsForOutlet(businessId, resolvedOutletId);
      const messages = await listLatestHqMessageTimes({
        businessId,
        ticketIds: nextRows.map((row) => row.id),
      }).catch(() => ({ latestByTicket: {} as Record<string, string>, available: false }));
      setRows(nextRows);
      setLatestHqMessageAt(messages.latestByTicket);
      setLoadedNotificationScope(`${businessId}:${resolvedOutletId}`);
    } catch {
      toast.error("Gagal memuat tiket perbaikan dan pengajuan");
      setRows([]);
      setLoadedNotificationScope(null);
    } finally {
      setLoading(false);
    }
  }, [businessId, outletId]);

  useEffect(() => {
    void reload();
    // 60 detik + skip saat layar mati; FCM Push menangani kejadian real-time.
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

  const maintenanceRows = useMemo(
    () => filterMaintenanceRequests(rows, "maintenance"),
    [rows],
  );
  const purchaseRows = useMemo(
    () => filterMaintenanceRequests(rows, "purchase"),
    [rows],
  );
  const currentRows = tab === "maintenance" ? maintenanceRows : purchaseRows;
  const statusRows = useMemo(
    () => currentRows.filter((row) => row.status === listStatus),
    [currentRows, listStatus],
  );
  const activeTicket = rows.find((row) => row.id === activeTicketId) ?? null;
  // Foto bukti dimuat sekali saat detail dibuka (bukan saat daftar dimuat).
  const { photo: activeTicketPhoto } = useMaintenanceTicketPhoto(activeTicketId);

  const unreadByTab = useMemo(() => {
    const hasUnread = (tickets: MaintenanceTicketWithOutlet[]) => tickets.some((row) =>
      isNotificationUnread(
        createNotificationSeenId("maintenance", notificationScopeId, row.id),
        row.updated_at || row.created_at,
      ) || isNotificationUnread(
        createNotificationSeenId("maintenance-chat", notificationScopeId, row.id),
        latestHqMessageAt[row.id] || 0,
      ),
    );
    return {
      maintenance: hasUnread(maintenanceRows),
      purchase: hasUnread(purchaseRows),
    };
  }, [maintenanceRows, purchaseRows, latestHqMessageAt, notificationScopeId, seenVersion]);

  const markTabSeen = useCallback((targetTab: MaintenanceTab) => {
    const tickets = targetTab === "maintenance" ? maintenanceRows : purchaseRows;
    const seenEntries = tickets.flatMap((ticket) => {
      const entries = [
        {
          id: createNotificationSeenId("maintenance", notificationScopeId, ticket.id),
          latestServerTimestampMs: ticket.updated_at || ticket.created_at,
        },
        {
          id: createNotificationSeenId("maintenance-chat", notificationScopeId, ticket.id),
          latestServerTimestampMs: latestHqMessageAt[ticket.id] || 0,
        },
      ];
      return entries.filter((entry) =>
        isNotificationUnread(entry.id, entry.latestServerTimestampMs),
      );
    });
    if (seenEntries.length === 0) return;
    markNotificationsSeen(seenEntries);
    setSeenVersion((value) => value + 1);
  }, [latestHqMessageAt, maintenanceRows, notificationScopeId, purchaseRows]);

  const initialTabSeenScope = useRef<string | null>(null);
  useEffect(() => {
    if (
      !notificationScopeKey ||
      loadedNotificationScope !== notificationScopeKey ||
      initialTabSeenScope.current === notificationScopeKey
    ) return;
    initialTabSeenScope.current = notificationScopeKey;
    markTabSeen(tab);
  }, [loadedNotificationScope, markTabSeen, notificationScopeKey, tab]);

  const markTicketSeen = useCallback((ticket: MaintenanceTicketWithOutlet) => {
    markNotificationsSeen([{
      id: createNotificationSeenId("maintenance", notificationScopeId, ticket.id),
      latestServerTimestampMs: ticket.updated_at || ticket.created_at,
    }]);
    setSeenVersion((value) => value + 1);
  }, [notificationScopeId]);

  const markChatSeen = useCallback((ticket: MaintenanceTicketWithOutlet) => {
    markNotificationsSeen([{
      id: createNotificationSeenId("maintenance-chat", notificationScopeId, ticket.id),
      latestServerTimestampMs: latestHqMessageAt[ticket.id] || 0,
    }]);
    setSeenVersion((value) => value + 1);
  }, [latestHqMessageAt, notificationScopeId]);

  const isTicketUnread = (ticket: MaintenanceTicketWithOutlet) => {
    return isNotificationUnread(
      createNotificationSeenId("maintenance", notificationScopeId, ticket.id),
      ticket.updated_at || ticket.created_at,
    ) || isNotificationUnread(
      createNotificationSeenId("maintenance-chat", notificationScopeId, ticket.id),
      latestHqMessageAt[ticket.id] || 0,
    );
  };

  const isChatUnread = (ticket: MaintenanceTicketWithOutlet) => {
    return isNotificationUnread(
      createNotificationSeenId("maintenance-chat", notificationScopeId, ticket.id),
      latestHqMessageAt[ticket.id] || 0,
    );
  };

  useEffect(() => {
    if (chatOpen && activeTicket) markChatSeen(activeTicket);
  }, [chatOpen, activeTicket, latestHqMessageAt, markChatSeen]);

  useEffect(() => {
    if (view === "detail" && activeTicket) markTicketSeen(activeTicket);
  }, [view, activeTicket, markTicketSeen]);

  const openTab = (nextTab: MaintenanceTab) => {
    setTab(nextTab);
    markTabSeen(nextTab);
    setView("list");
    setActiveTicketId(null);
    setChatOpen(false);
    setListStatus("reported");
  };

  const startForm = (nextTab: MaintenanceTab, initial?: { title?: string; description?: string }) => {
    setTab(nextTab);
    setView("form");
    setActiveTicketId(null);
    setTitle(initial?.title || "");
    setDescription(initial?.description || "");
    setCategory("printer_tablet");
    setUrgency("normal");
    setQuantity("1");
    setEstimatedPrice("");
    setPhoto(null);
  };

  const onPhoto = async (file: File | null) => {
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
    if (!businessId || !title.trim() || !description.trim()) {
      toast.error(tab === "purchase" ? "Nama barang dan alasan wajib diisi" : "Judul dan keterangan kerusakan wajib diisi");
      return;
    }
    const parsedQuantity = Number(quantity);
    const parsedPrice = estimatedPrice.trim() ? Number(estimatedPrice.replace(/[^\d.-]/g, "")) : null;
    if (tab === "purchase" && (!Number.isInteger(parsedQuantity) || parsedQuantity < 1)) {
      toast.error("Jumlah barang minimal 1");
      return;
    }
    if (tab === "purchase" && parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      toast.error("Estimasi harga tidak valid");
      return;
    }

    setSubmitting(true);
    try {
      const createdTicket = await createMaintenanceTicket({
        businessId,
        outletId: outletId || "",
        requestType: tab,
        quantity: tab === "purchase" ? parsedQuantity : null,
        estimatedPrice: tab === "purchase" ? parsedPrice : null,
        reportedByName: reporterName,
        category: tab === "purchase" ? "lainnya" : category,
        urgency: tab === "purchase" ? "normal" : urgency,
        title: title.trim(),
        description: description.trim(),
        photoDataUrl: photo,
      });
      markNotificationsSeen([{
        id: createNotificationSeenId("maintenance", notificationScopeId, createdTicket.id),
        latestServerTimestampMs: createdTicket.updated_at || createdTicket.created_at,
      }]);
      setSeenVersion((value) => value + 1);
      toast.success(tab === "purchase" ? "Pengajuan pembelian terkirim ke HQ" : "Laporan kerusakan terkirim ke HQ");
      pushEvents.maintenanceTicketCreated({
        businessId,
        outletId: outletId || null,
        title: title.trim(),
        requestType: tab,
      });
      setView("list");
      setListStatus("reported");
      setTitle("");
      setDescription("");
      setPhoto(null);
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal mengirim pengajuan");
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel = (row: MaintenanceTicketWithOutlet) =>
    row.request_type === "purchase"
      ? maintenanceRequestStatusLabel(row)
      : MAINTENANCE_STATUS_LABEL[row.status];

  return (
    <div data-testid="pos-maintenance-page" className="w-full max-w-none space-y-3 pb-6">
      <header className="flex items-center gap-2 rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-xs">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-[var(--brand-text)]">
          <Wrench className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-black">Perbaikan</h1>
          <p className="text-[0.6875rem] text-muted-foreground">Kerusakan dan kebutuhan barang cabang</p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          aria-label="Muat ulang tiket"
          className="rounded-lg border border-border bg-card p-2 text-muted-foreground hover:text-foreground"
        >
          <RotateCw className={cn("size-4", loading && "animate-spin")} />
        </button>
      </header>

      <div
        role="tablist"
        aria-label="Perbaikan dan pengajuan barang"
        className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-card p-1 shadow-xs"
      >
        {([
          ["maintenance", "Kerusakan", Wrench],
          ["purchase", "Pengajuan Barang", Store],
        ] as const).map(([value, label, Icon]) => (
          <button
            key={value}
            role="tab"
            aria-selected={tab === value}
            type="button"
            onClick={() => openTab(value)}
            data-testid={`pos-maintenance-tab-${value}`}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-black transition-colors duration-200",
              tab === value ? "bg-[var(--brand-primary)] text-white shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {label}
            {unreadByTab[value] && <span aria-label="Ada update belum dibaca" className="size-2 rounded-full bg-red-500" />}
          </button>
        ))}
      </div>

      {view === "list" && (
        <section className="space-y-3">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {STATUS_TABS.map(({ value, label, Icon }) => {
              const count = currentRows.filter((row) => row.status === value).length;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setListStatus(value)}
                  aria-pressed={listStatus === value}
                  className={cn(
                    "inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[0.6875rem] font-black",
                    listStatus === value ? "bg-[var(--brand-primary)] text-white" : "border border-border bg-card text-muted-foreground",
                  )}
                >
                  <Icon className="size-3" />
                  {tab === "purchase" && value === "reported" ? "Diajukan" : tab === "purchase" && value === "resolved" ? "Selesai" : label}
                  <span className="tabular-nums">{count}</span>
                </button>
              );
            })}
            <Button
              type="button"
              onClick={() => startForm(tab)}
              data-testid={tab === "maintenance" ? "pos-maintenance-report-button" : "pos-purchase-request-button"}
              className="ml-auto h-8 shrink-0 bg-[var(--brand-primary)] px-3 text-[0.6875rem] font-black text-white hover:bg-[var(--brand-primary-hover)]"
            >
              {tab === "maintenance" ? "+ Lapor Kerusakan" : "+ Ajukan Pembelian"}
            </Button>
          </div>

          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            {loading && statusRows.length === 0 ? (
              <p className="p-5 text-center text-xs text-muted-foreground">Memuat data…</p>
            ) : statusRows.length === 0 ? (
              <p className="p-5 text-center text-xs text-muted-foreground">
                {tab === "purchase" ? "Belum ada pengajuan barang pada status ini." : "Belum ada tiket kerusakan pada status ini."}
              </p>
            ) : statusRows.map((row) => (
              <button
                key={row.id}
                type="button"
                data-testid={`pos-maintenance-row-${row.request_type || "maintenance"}`}
                onClick={() => {
                  markTicketSeen(row);
                  setActiveTicketId(row.id);
                  setView("detail");
                }}
                className="flex w-full items-center gap-2.5 px-2.5 py-2.5 text-left hover:bg-muted/40"
              >
                <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
                  {/* Foto tidak ikut query daftar (hemat Egress 2.0.48). */}
                  <ImagePlus className="size-4 text-muted-foreground" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-black">{row.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[0.625rem] text-muted-foreground">
                    {row.request_type === "purchase" ? (
                      <span>{row.quantity || 1} barang · {formatPrice(row.estimated_price)}</span>
                    ) : (
                      <span>{MAINTENANCE_CATEGORY_LABEL[row.category]}</span>
                    )}
                    <span>· {formatRelativeWibTime(row.created_at)}</span>
                    {Boolean(row.message_count) && <span className="inline-flex items-center gap-0.5"><MessageSquare className="size-2.5" />{row.message_count}</span>}
                  </span>
                </span>
                <span className="shrink-0 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 text-[0.5625rem] font-black text-[#0F172A]">
                  {statusLabel(row)}
                </span>
                {isTicketUnread(row) && <span aria-label="Tiket atau chat belum dibaca" className="size-2 shrink-0 rounded-full bg-red-500" />}
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        </section>
      )}

      {view === "form" && (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setView("list")} className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-bold text-muted-foreground hover:bg-muted">
              <ArrowLeft className="size-3.5" /> Kembali
            </button>
            <h2 className="flex-1 text-sm font-black">{tab === "purchase" ? "Ajukan Pembelian Barang" : "Lapor Kerusakan Outlet"}</h2>
          </div>

          {tab === "maintenance" && (
            <>
              <label className="block space-y-1">
                <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">Kategori alat</span>
                <select value={category} onChange={(event) => setCategory(event.target.value as MaintenanceCategory)} className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-bold">
                  {CATEGORIES.map((item) => <option key={item} value={item}>{MAINTENANCE_CATEGORY_LABEL[item]}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(["normal", "urgent"] as const).map((value) => (
                  <button key={value} type="button" onClick={() => setUrgency(value)} className={cn("h-8 rounded-lg text-[0.6875rem] font-black", urgency === value ? value === "urgent" ? "bg-destructive text-white" : "bg-[var(--brand-primary)] text-white" : "border border-border text-muted-foreground")}>
                    {value === "urgent" ? <TriangleAlert className="mr-1 inline size-3" /> : null}{value === "urgent" ? "Urgent" : "Normal"}
                  </button>
                ))}
              </div>
            </>
          )}

          <label className="block space-y-1">
            <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">{tab === "purchase" ? "Nama Barang/Alat" : "Judul Kerusakan"}</span>
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={tab === "purchase" ? "Contoh: Printer struk" : "Contoh: Printer struk macet"} className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs" />
          </label>
          {tab === "purchase" && (
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">Jumlah (qty)</span>
                <input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs" />
              </label>
              <label className="block space-y-1">
                <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">Estimasi Harga (opsional)</span>
                <input inputMode="numeric" value={estimatedPrice} onChange={(event) => setEstimatedPrice(event.target.value)} placeholder="Rp 0" className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs" />
              </label>
            </div>
          )}
          <label className="block space-y-1">
            <span className="text-[0.625rem] font-black uppercase tracking-wide text-muted-foreground">{tab === "purchase" ? "Alasan/Kebutuhan" : "Keterangan kerusakan"}</span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder={tab === "purchase" ? "Contoh: Rusak fatal tidak bisa diperbaiki atau perlengkapan kurang" : "Jelaskan kondisi alat dan kebutuhan perbaikan"} className="min-h-20 w-full rounded-lg border border-border bg-background p-2.5 text-xs" />
          </label>
          {photo ? (
            <div className="relative inline-flex">
              <img src={photo} alt="Pratinjau foto bukti" className="max-h-44 rounded-lg border border-border object-contain" />
              <button type="button" aria-label="Hapus foto" onClick={() => setPhoto(null)} className="absolute right-1 top-1 rounded-full bg-destructive p-1 text-white"><X className="size-3" /></button>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-xs font-black text-[#0F172A]">
              <ImagePlus className="size-4" /> Foto opsional
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(event) => void onPhoto(event.target.files?.[0] ?? null)} />
            </label>
          )}
          <Button type="button" disabled={submitting} onClick={() => void submit()} className="h-10 w-full bg-[var(--brand-primary)] text-xs font-black text-white hover:bg-[var(--brand-primary-hover)]">
            {submitting && <Loader2 className="mr-1.5 size-4 animate-spin" />}
            {tab === "purchase" ? "Kirim Pengajuan ke HQ" : "Kirim Laporan"}
          </Button>
        </section>
      )}

      {view === "detail" && activeTicket && (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-3 shadow-xs" data-testid="pos-maintenance-detail">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setView("list")} className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-bold text-muted-foreground hover:bg-muted"><ArrowLeft className="size-3.5" /> Daftar</button>
            <h2 className="min-w-0 flex-1 truncate text-sm font-black">Detail {activeTicket.request_type === "purchase" ? "Pengajuan" : "Tiket Kerusakan"}</h2>
          </div>
          <div>
            <p className="break-words text-sm font-black">{activeTicket.title}</p>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[0.625rem] text-muted-foreground">
              <span className="inline-flex items-center gap-0.5"><Store className="size-2.5" />{activeTicket.outlet_name}</span>
              <span>· {toWibDateTimeLabel(activeTicket.created_at)}</span>
              {activeTicket.request_type !== "purchase" && <span>· {MAINTENANCE_CATEGORY_LABEL[activeTicket.category]}</span>}
              {activeTicket.urgency === "urgent" && <span className="inline-flex items-center gap-0.5 font-black text-destructive"><TriangleAlert className="size-2.5" />Urgent</span>}
            </p>
          </div>
          <MaintenanceStatusTracker status={activeTicket.status} compact />
          {activeTicket.request_type === "purchase" && (
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/30 p-2 text-xs">
              <p><span className="block text-[0.625rem] font-bold text-muted-foreground">Jumlah</span><strong>{activeTicket.quantity || 1}</strong></p>
              <p><span className="block text-[0.625rem] font-bold text-muted-foreground">Estimasi harga</span><strong>{formatPrice(activeTicket.estimated_price)}</strong></p>
            </div>
          )}
          {activeTicket.description && <p className="whitespace-pre-wrap text-xs leading-relaxed">{activeTicket.description}</p>}
          {activeTicketPhoto && (
            <button type="button" onClick={() => setZoomPhoto(activeTicketPhoto)} className="block w-full overflow-hidden rounded-lg border border-border bg-muted" title="Perbesar foto">
              <img src={activeTicketPhoto} alt="Foto bukti" className="max-h-52 w-full object-contain" />
            </button>
          )}
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2">
            <p className="text-[0.625rem] font-black uppercase tracking-wide text-[var(--brand-text)]">Tindak lanjut HQ</p>
            <p className="mt-1 whitespace-pre-wrap text-xs">{activeTicket.hq_notes || (activeTicket.status === "resolved" ? "Tiket selesai." : "Belum ada balasan HQ.")}</p>
          </div>
          <Button type="button" data-testid="pos-maintenance-chat-button" onClick={() => { markChatSeen(activeTicket); setChatOpen(true); }} className="relative h-9 w-full bg-[var(--brand-primary)] text-xs font-black text-white hover:bg-[var(--brand-primary-hover)]">
            <MessageSquare className="mr-1.5 size-3.5" /> Chat HQ
            {isChatUnread(activeTicket) && <span aria-label="Update dari HQ belum dibaca" className="absolute right-2 size-2 rounded-full bg-red-500" />}
          </Button>
          {activeTicket.request_type !== "purchase" && (
            <Button
              type="button"
              data-testid="pos-maintenance-buy-new"
              variant="outline"
              onClick={() => startForm("purchase", {
                title: activeTicket.title,
                description: `Pengajuan pengganti dari tiket kerusakan: ${activeTicket.title}${activeTicket.description ? ` — ${activeTicket.description}` : ""}`,
              })}
              className="h-9 w-full border-[var(--brand-primary)]/40 text-xs font-black text-[var(--brand-text)] hover:bg-[#F8FAFC]"
            >
              Ajukan Beli Baru
            </Button>
          )}
          {activeTicket.request_type === "purchase" && isPurchaseRequestRejected(activeTicket) && <p className="text-xs font-bold text-destructive">Pengajuan ditolak oleh HQ.</p>}
        </section>
      )}

      {chatOpen && activeTicket && typeof document !== "undefined" && createPortal(
        <div data-testid="pos-maintenance-full-chat" data-backdrop-locked="true" className="fixed inset-0 z-[10040] flex items-center justify-center bg-black/60 p-2 sm:p-4">
          <div className="flex h-[min(92dvh,760px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl">
            <header className="flex shrink-0 items-center gap-3 border-b border-[#E2E8F0] bg-white px-5 py-4">
              <div className="min-w-0 flex-1"><h3 className="text-sm font-black text-[#0F172A]">Chat HQ</h3></div>
              <button type="button" aria-label="Tutup chat HQ" onClick={() => setChatOpen(false)} className="rounded-lg p-1.5 hover:bg-muted"><X className="size-4" /></button>
            </header>
            <div className="shrink-0 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4 text-xs text-[#0F172A]">
              <p className="font-bold">{activeTicket.title}</p>
              <p className="mt-1 text-[0.6875rem] text-muted-foreground">{activeTicket.outlet_name} · {toWibDateTimeLabel(activeTicket.created_at)}</p>
            </div>
            <MaintenanceTicketChat
              businessId={businessId}
              ticketId={activeTicket.id}
              senderRole="outlet"
              senderName={reporterName}
              className="min-h-0 flex-1"
              expanded
              onActivity={() => { void reload(); markTicketSeen(activeTicket); }}
            />
          </div>
        </div>,
        document.body,
      )}

      {zoomPhoto && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/85 p-3" onClick={() => setZoomPhoto(null)} role="presentation">
          <button type="button" aria-label="Tutup foto" onClick={() => setZoomPhoto(null)} className="absolute right-4 top-4 rounded-lg bg-white/10 p-2 text-white hover:bg-white/20"><X className="size-5" /></button>
          <img src={zoomPhoto} alt="Foto diperbesar" className="max-h-[92dvh] max-w-full rounded-lg object-contain" />
        </div>,
        document.body,
      )}
    </div>
  );
}