import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useAnimatedPresence } from "@/hooks/use-animated-presence";
import {
  X,
  Send,
  CheckCircle2,
  RefreshCw,
  Ban,
  HandCoins,
  BellRing,
  ArrowRight,
  ChefHat,
  PackageCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import { matchWaPendingPayment, type WaPendingMatchRow } from "@/lib/wa-payment-matcher";
import { shareQrisWaBillImage, type QrisWaBillPayload } from "@/lib/qris-wa-bill-image";
import { subscribePaymentNotifications } from "@/lib/native-qris-auto-confirm";
import { emitNotificationAlert } from "@/lib/notification-alert-dispatch";
import {
  buildNotificationAlert,
  type NotificationAlertSource,
} from "@/lib/notification-alert";
import { formatWaitingDuration } from "@/lib/pos-operational-shortcuts";
import {
  createNotificationSeenId,
  createNotificationScopeId,
  createNotificationSnapshot,
  hasNewNotificationDelta,
  isNotificationUnread,
  markNotificationsSeen,
} from "@/lib/notification-state";
import {
  WA_ORDER_STAGE_LABEL,
  WA_ORDER_STAGE_HINT,
  WA_ORDER_STAGE_TAB_ORDER,
  applyWaOrderOptimisticStage,
  buildWaOrderOptimisticPatch,
  buildWaOrderReadyMessage,
  buildWaOrderReadyUrl,
  countWaOrderStages,
  isWaOrderStage,
  nextWaOrderStage,
  totalWaOrderActive,
  waOrderAdvanceActionLabel,
  POS_WA_UNREAD_UPDATED_EVENT,
  type WaOrderStage,
} from "@/lib/wa-order-stages";
import {
  cancelWaPendingOrder,
  expireStaleWaPendingOrders,
  listActiveWaPendingOrders,
  markWaPendingCompleted,
  markWaPendingNotified,
  markWaPendingReady,
  type WaPendingOrderRow,
} from "@/services/wa-pending-orders.service";
import { createWakeThrottle, LIST_REFRESH_INTERVAL_MS, WAKE_THROTTLE_MS } from "@/lib/egress-budget";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";

export type PosWaPendingLayerHandle = {
  refresh: () => Promise<void>;
  openList: (stage?: WaOrderStage) => void;
  showNewBill: (row: WaPendingOrderRow, bill: QrisWaBillPayload) => void;
};

export type PosWaPendingLayerProps = {
  businessId: string;
  outletId: string | null;
  notificationUserId: string;
  isQrisModalOpen: boolean;
  qrisModalAmount: number;
  /** Dipanggil saat kasir mengonfirmasi dana pembayaran sudah masuk. */
  onConfirmPaid: (row: WaPendingOrderRow, settlementRef: string) => Promise<void>;
  listSearchQuery?: string;
  onListSearchQueryChange?: (q: string) => void;
};

const STAGE_ICON: Record<WaOrderStage, typeof HandCoins> = {
  awaiting_payment: HandCoins,
  paid: ChefHat,
  ready: PackageCheck,
  completed: CheckCircle2,
};

const STAGE_TONE: Record<WaOrderStage, { chip: string; tab: string }> = {
  awaiting_payment: {
    chip: "border-[var(--brand-primary)]/30 bg-[#F8FAFC] text-[var(--brand-text)]",
    tab: "border-[var(--brand-primary)] text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]",
  },
  paid: {
    chip: "border-border bg-muted text-foreground",
    tab: "border-[var(--brand-primary)] text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]",
  },
  ready: {
    chip: "border-border bg-card text-foreground",
    tab: "border-[var(--brand-primary)] text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]",
  },
  completed: {
    chip: "border-border bg-card text-muted-foreground",
    tab: "border-[var(--brand-primary)] text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]",
  },
};

function rowToMatch(row: WaPendingOrderRow): WaPendingMatchRow {
  const status = isWaOrderStage(row.status) ? row.status : "awaiting_payment";
  return {
    id: row.id,
    order_number: row.order_number,
    customer_name: row.customer_name,
    grand_total: Number(row.grand_total),
    created_at: row.created_at,
    expires_at: row.expires_at,
    status,
  };
}

function rowOutletName(row: WaPendingOrderRow): string {
  return String((row.order_context as { outletName?: string })?.outletName || "Outlet");
}

function billFromRow(row: WaPendingOrderRow): QrisWaBillPayload {
  const items = Array.isArray(row.items_json)
    ? (row.items_json as Array<{
        name?: string;
        quantity?: number;
        price?: number;
        unit_base_price?: number | null;
        subtotal?: number;
        selected_modifiers?: QrisWaBillPayload["items"][number]["selected_modifiers"];
        selected_addons?: QrisWaBillPayload["items"][number]["selected_addons"];
        selected_variant_groups?: QrisWaBillPayload["items"][number]["selected_variant_groups"];
        selected_options?: QrisWaBillPayload["items"][number]["selected_options"];
      }>)
    : [];
  return {
    outletName: rowOutletName(row),
    orderNumber: row.order_number,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    items: items.map((it) => ({
      name: String(it.name || "Item"),
      quantity: Number(it.quantity) || 1,
      price: Number(it.price) || undefined,
      unit_base_price: it.unit_base_price == null ? null : Number(it.unit_base_price),
      subtotal: Number(it.subtotal) || 0,
      selected_modifiers: it.selected_modifiers || [],
      selected_addons: it.selected_addons || [],
      selected_variant_groups: it.selected_variant_groups || [],
      selected_options: it.selected_options || [],
    })),
    grandTotal: Number(row.grand_total),
    qrisPayload: row.qris_payload,
  };
}

/**
 * Panel Pesanan WA POS — menampilkan seluruh pesanan aktif dalam 4 tahap:
 * Menunggu Bayar -> Diproses -> Siap Diambil -> Selesai.
 *
 * Konfirmasi lunas tetap mencatat omzet & potong stok (lewat onConfirmPaid),
 * tetapi pesanan tidak langsung hilang: ia pindah ke tahap "Diproses" sampai
 * kasir menandai "Siap Diambil" dan akhirnya "Sudah Diambil / Selesai".
 */
export const PosWaPendingLayer = forwardRef<PosWaPendingLayerHandle, PosWaPendingLayerProps>(
  function PosWaPendingLayer(
    { businessId, outletId, notificationUserId, isQrisModalOpen, qrisModalAmount, onConfirmPaid, listSearchQuery, onListSearchQueryChange },
    ref,
  ) {
    const [rows, setRows] = useState<WaPendingOrderRow[]>([]);
    const [listOpen, setListOpen] = useState(false);
  const [internalSearch, setInternalSearch] = useState("");
  const waListSearch = listSearchQuery ?? internalSearch;
  const setWaListSearch = onListSearchQueryChange ?? setInternalSearch;
  const filterWaListSearch = useCallback((list: WaPendingOrderRow[]) => {
    const q = waListSearch.trim().toLowerCase();
    if (!q) return list;
    const qDigits = q.replace(/\D/g, "");
    return list.filter((row) => {
      const name = String(row.customer_name || "").toLowerCase();
      const phone = String(row.customer_phone || "").replace(/\D/g, "");
      return name.includes(q) || (qDigits.length >= 3 && phone.includes(qDigits));
    });
  }, [waListSearch]);

    const listOpenRef = useRef(listOpen);
    listOpenRef.current = listOpen;
    const isListMounted = useAnimatedPresence(listOpen);
    const [activeStage, setActiveStage] = useState<WaOrderStage>("awaiting_payment");
    const [newBill, setNewBill] = useState<{ row: WaPendingOrderRow; bill: QrisWaBillPayload } | null>(
      null,
    );
    const [uniquePrompt, setUniquePrompt] = useState<{ row: WaPendingOrderRow; amount: number } | null>(
      null,
    );
    const [ambiguous, setAmbiguous] = useState<{ candidates: WaPendingMatchRow[]; amount: number } | null>(
      null,
    );
    const [busyId, setBusyId] = useState<string | null>(null);
    // v2.0.149: anti-double-click per item ID (Set) agar tombol lain tidak terkunci
    // dan klik ganda pada pesanan yang sama diabaikan sebelum request Supabase jalan.
    const busyIdsRef = useRef<Set<string>>(new Set());
    const [clockNow, setClockNow] = useState(() => Date.now());
    const loadSequence = useRef(0);
    const previousPendingIds = useRef<Set<string> | null>(null);
    const previousNotificationSnapshot = useRef<Record<string, number> | null>(null);
    const [, setSeenVersion] = useState(0);
    const notificationScopeId = createNotificationScopeId(businessId, outletId, notificationUserId);

    const hasUnreadOrder = useCallback((orderRows: WaPendingOrderRow[]) => orderRows.some((order) =>
      isWaOrderStage(order.status) && order.status !== "completed" && isNotificationUnread(
        createNotificationSeenId("wa-order", notificationScopeId, order.id),
        order.updated_at || order.created_at,
      ),
    ), [notificationScopeId]);

    const dispatchUnreadState = useCallback((orderRows: WaPendingOrderRow[]) => {
      window.dispatchEvent(new CustomEvent(POS_WA_UNREAD_UPDATED_EVENT, {
        detail: hasUnreadOrder(orderRows),
      }));
    }, [hasUnreadOrder]);

    const markOrderSeen = useCallback((row: WaPendingOrderRow) => {
      markNotificationsSeen([{
        id: createNotificationSeenId("wa-order", notificationScopeId, row.id),
        latestServerTimestampMs: row.updated_at || row.created_at,
      }]);
      setSeenVersion((version) => version + 1);
      dispatchUnreadState(rows);
    }, [dispatchUnreadState, notificationScopeId, rows]);

    const openPendingList = useCallback((stage?: WaOrderStage) => {
      setActiveStage(stage && isWaOrderStage(stage) ? stage : "awaiting_payment");
      setListOpen(true);
    }, []);

    const load = useCallback(async (source: NotificationAlertSource = "poller", markSeenOrderIds: readonly string[] = []) => {
      const sequence = ++loadSequence.current;
      if (!businessId || !outletId) {
        setRows([]);
        dispatchUnreadState([]);
        return;
      }
      try {
        await expireStaleWaPendingOrders(businessId, outletId);
        if (sequence !== loadSequence.current) return;
        const nextRows = await listActiveWaPendingOrders(businessId, outletId);
        if (sequence !== loadSequence.current) return;
        const currentSnapshot = createNotificationSnapshot(
          nextRows,
          (row) => createNotificationSeenId("wa-order", notificationScopeId, row.id),
          (row) => row.updated_at || row.created_at,
        );
        const previousSnapshot = previousNotificationSnapshot.current;
        if (hasNewNotificationDelta(previousSnapshot, currentSnapshot)) {
          // Hanya pesanan yang BENAR-BENAR baru masuk tahap Menunggu Bayar
          // yang layak membunyikan nada + toast. Perubahan tahap lain
          // (Diproses/Siap Diambil) hampir selalu berasal dari aksi kasir di
          // perangkat ini sendiri, jadi sengaja senyap.
          const newAwaitingPaymentRows = nextRows.filter((row) => {
            if (row.status !== "awaiting_payment") return false;
            const id = createNotificationSeenId("wa-order", notificationScopeId, row.id);
            return !previousSnapshot?.[id];
          });
          if (newAwaitingPaymentRows.length > 0) {
            const first = newAwaitingPaymentRows[0]!;
            emitNotificationAlert(
              buildNotificationAlert("wa_order_created", {
                portal: "pos",
                description: `${first.order_number || "Pesanan WA"} — ${
                  first.customer_name || "Pelanggan"
                } menunggu pembayaran`,
              }),
              { source, onOpen: () => openPendingList() },
            );
          }
        }
        previousNotificationSnapshot.current = currentSnapshot;
        previousPendingIds.current = new Set(
          nextRows.filter((row) => row.status === "awaiting_payment").map((row) => row.id),
        );

        if (sequence !== loadSequence.current) return;
        const rowsMarkedSeen = nextRows.filter((row) =>
          ((listOpenRef.current && row.status !== "completed") || markSeenOrderIds.includes(row.id)) &&
          isNotificationUnread(
            createNotificationSeenId("wa-order", notificationScopeId, row.id),
            row.updated_at || row.created_at,
          ),
        );
        if (rowsMarkedSeen.length > 0) {
          markNotificationsSeen(rowsMarkedSeen.map((row) => ({
            id: createNotificationSeenId("wa-order", notificationScopeId, row.id),
            latestServerTimestampMs: row.updated_at || row.created_at,
          })));
          setSeenVersion((version) => version + 1);
        }
        setRows(nextRows);
        dispatchUnreadState(nextRows);
      } catch (err) {
        console.warn("[WA Pending] load:", err);
      }
    }, [businessId, dispatchUnreadState, notificationScopeId, outletId, openPendingList]);

    useImperativeHandle(ref, () => ({
      refresh: () => load("poller"),
      openList: openPendingList,
      showNewBill: (row, bill) => {
        // Pesanan ini baru dibuat oleh perangkat INI: senyap (tanpa nada),
        // dan snapshot langsung diperbarui supaya poller berikutnya tidak
        // menganggapnya sebagai pesanan baru.
        const notificationId = createNotificationSeenId("wa-order", notificationScopeId, row.id);
        markNotificationsSeen([{
          id: notificationId,
          latestServerTimestampMs: row.updated_at || row.created_at,
        }]);
        previousNotificationSnapshot.current = {
          ...(previousNotificationSnapshot.current || {}),
          [notificationId]: new Date(row.updated_at || row.created_at).getTime() || 0,
        };
        previousPendingIds.current?.add(row.id);
        setNewBill({ row, bill });
        dispatchUnreadState(rows);
        void load("self");
      },
    }), [businessId, load, notificationScopeId, openPendingList, rows]);

    useEffect(() => {
      // Muatan pertama = baseline: tidak pernah berbunyi.
      void load("baseline");
      // Poller ringan supaya pesanan baru / perubahan tahap muncul tanpa
      // menunggu kasir berpindah halaman.
      // 60 detik: pesanan WA baru juga dibangunkan oleh FCM Push + Realtime.
      const t = window.setInterval(() => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        void load("poller");
      }, LIST_REFRESH_INTERVAL_MS);
      return () => window.clearInterval(t);
    }, [load]);

    useEffect(() => {
      if (listOpen) void load("self");
    }, [listOpen, load]);

    useEffect(() => {
      const timer = window.setInterval(() => setClockNow(Date.now()), 30_000);
      return () => window.clearInterval(timer);
    }, []);

    // Segarkan saat tablet kembali aktif dari background — sinkronisasi
    // baseline, jadi tanpa nada.
    useEffect(() => {
      const throttle = createWakeThrottle(WAKE_THROTTLE_MS);
      const refresh = () => {
        if (!throttle.shouldRun()) return;
        void load("wake");
      };
      window.addEventListener("focus", refresh);
      document.addEventListener("visibilitychange", refresh);
      return () => {
        window.removeEventListener("focus", refresh);
        document.removeEventListener("visibilitychange", refresh);
      };
    }, [load]);

    useEffect(() => {
      return listenForPushDataUpdated(() => void load("push"));
    }, [load]);

    useEffect(() => {
      if (!businessId || !outletId) return;
      let unsub: (() => void) | undefined;
      try {
        unsub = subscribePaymentNotifications((evt) => {
          const amount = Math.round(Number(evt?.amount) || 0);
          if (amount <= 0) return;
          const awaitinPayment = rows.filter((row) => row.status === "awaiting_payment");
          const match = matchWaPendingPayment({
            notificationAmount: amount,
            notificationTimestamp: evt.timestamp,
            pendingOrders: awaitinPayment.map(rowToMatch),
            physicalQrisModalOpen: isQrisModalOpen,
            physicalQrisModalAmount: qrisModalAmount,
          });
          if (match.kind === "none") return;
          if (match.kind === "unique") {
            const full = awaitinPayment.find((r) => r.id === match.order.id);
            if (full) setUniquePrompt({ row: full, amount });
            return;
          }
          setAmbiguous({ candidates: match.candidates, amount });
        });
      } catch (err) {
        console.warn("[WA Pending] listener:", err);
      }
      return () => {
        try {
          unsub?.();
        } catch {
          // Listener native sudah dilepas.
        }
      };
    }, [businessId, outletId, rows, isQrisModalOpen, qrisModalAmount]);

    /** Optimistic UI: kartu langsung pindah tahap di layar tanpa menunggu jaringan (< 50 ms). */
    const applyOptimisticStatus = (rowId: string, status: WaOrderStage) => {
      const nowIso = new Date().toISOString();
      const patch = buildWaOrderOptimisticPatch(status, nowIso);
      setRows((current) =>
        applyWaOrderOptimisticStage(current, rowId, status, nowIso).map((item) =>
          item.id === rowId ? { ...item, ...patch } : item,
        ),
      );
    };

    const isItemBusy = (rowId: string) => busyIdsRef.current.has(rowId) || busyId === rowId;
    const markItemBusy = (rowId: string, busy: boolean) => {
      if (busy) busyIdsRef.current.add(rowId);
      else busyIdsRef.current.delete(rowId);
      setBusyId(busy ? rowId : null);
    };

    const confirmPaid = async (row: WaPendingOrderRow) => {
      if (isItemBusy(row.id)) return;
      markItemBusy(row.id, true);
      applyOptimisticStatus(row.id, "paid");
      setUniquePrompt(null);
      setAmbiguous(null);
      setActiveStage("paid");
      try {
        const settlementRef = row.qris_external_reference_id || `WA-${row.order_number}`;
        await onConfirmPaid(row, settlementRef);
        toast.success("Pembayaran Order WA lunas — pesanan masuk tahap Diproses");
        // Background refresh: UI sudah pindah lebih dulu, tidak ada spinner yang menahan kasir.
        void load("self", [row.id]);
      } catch (err) {
        setRows((current) =>
          current.map((item) =>
            item.id === row.id
              ? { ...item, status: row.status, updated_at: row.updated_at }
              : item,
          ),
        );
        toast.error("Gagal konfirmasi Order WA", {
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        markItemBusy(row.id, false);
      }
    };

    const advanceStage = async (row: WaPendingOrderRow) => {
      const next = nextWaOrderStage(row.status);
      // Menunggu Bayar -> Diproses dikerjakan confirmPaid (butuh catat omzet & stok).
      if (!next || next === "awaiting_payment" || next === "paid" || isItemBusy(row.id)) return;
      markItemBusy(row.id, true);
      // Optimistic UI instan: status + ready_at / completed_at langsung tampil.
      applyOptimisticStatus(row.id, next);
      // v2.0.149: pesanan yang ditandai Siap Diambil langsung memindahkan tab aktif
      // ke "Siap Diambil" agar pesanan terlihat tanpa menunggu refetch jaringan.
      if (next === "ready") {
        setActiveStage("ready");
      }
      try {
        if (next === "ready") {
          await markWaPendingReady(row.id, businessId);
          toast.success("Pesanan ditandai Siap Diambil");
        } else {
          await markWaPendingCompleted(row.id, businessId);
          toast.success("Pesanan selesai — sudah diambil pelanggan");
        }
        // Refresh di latar belakang tanpa loading spinner/full list blocking.
        void load("self", [row.id]);
      } catch (err) {
        setRows((current) =>
          current.map((item) =>
            item.id === row.id
              ? { ...item, status: row.status, updated_at: row.updated_at }
              : item,
          ),
        );
        toast.error("Gagal memperbarui pesanan WA", {
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        markItemBusy(row.id, false);
      }
    };

    const notifyReady = async (row: WaPendingOrderRow) => {
      const message = buildWaOrderReadyMessage({
        orderNumber: row.order_number,
        outletName: rowOutletName(row),
        customerName: row.customer_name,
        grandTotal: Number(row.grand_total),
      });
      const url = buildWaOrderReadyUrl(message, row.customer_phone);
      try {
        if (typeof window !== "undefined") {
          window.open(url, "_blank", "noopener,noreferrer");
        }
        await markWaPendingNotified(row.id, businessId);
        toast.success(
          row.customer_phone
            ? "WhatsApp pelanggan dibuka dengan pesan siap diambil"
            : "WhatsApp dibuka — pilih chat pelanggan lalu kirim pesannya",
        );
        await load("self", [row.id]);
      } catch {
        toast.error("Gagal membuka WhatsApp");
      }
    };

    const reshare = async (row: WaPendingOrderRow) => {
      const res = await shareQrisWaBillImage(billFromRow(row));
      if (res === "shared") toast.success("Tagihan QRIS dibagikan");
      else if (res === "downloaded") toast.success("PNG diunduh — lampirkan di WhatsApp");
    };

    const counts = countWaOrderStages(rows, clockNow);
    const activeCount = totalWaOrderActive(counts);
    const unreadIds = rows.filter((row) => {
      if (!isWaOrderStage(row.status) || row.status === "completed") return false;
      return isNotificationUnread(
        createNotificationSeenId("wa-order", notificationScopeId, row.id),
        row.updated_at || row.created_at,
      );
    });
    const hasUnread = unreadIds.length > 0;
    const unreadByStage = (stage: WaOrderStage) =>
      unreadIds.filter((row) => row.status === stage).length;

    useEffect(() => {
      window.dispatchEvent(new CustomEvent(POS_WA_UNREAD_UPDATED_EVENT, { detail: hasUnread }));
    }, [hasUnread]);

    const stageRows = filterWaListSearch(rows)
      .filter((row) => row.status === activeStage)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    const switchStage = (stage: WaOrderStage) => {
      setActiveStage(stage);
    };

    return (
      <>
        <button
          type="button"
          onClick={() => openPendingList()}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 relative text-[0.6875rem] font-bold cursor-pointer whitespace-nowrap",
            activeCount > 0
              ? "border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-200"
              : "border-border bg-muted text-muted-foreground",
          )}
          title="Pesanan WhatsApp aktif: Menunggu Bayar, Diproses, Siap Diambil"
        >
          <HandCoins className="size-3 shrink-0" />
          Pesanan WA ({activeCount})
          {hasUnread && (
            <span
              aria-label="Pesanan WA belum dilihat"
              className="absolute -right-1 -top-1 size-2.5 rounded-full bg-red-500 ring-2 ring-background"
            />
          )}
        </button>

        {isListMounted && typeof document !== "undefined" && createPortal(
          <div
            data-state={listOpen ? "open" : "closed"}
            className="ios-modal-overlay fixed inset-0 z-[10020] flex items-center justify-center p-2 sm:p-3"
          >
            <div
              data-state={listOpen ? "open" : "closed"}
              className="ios-modal-surface flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2.5">
                <div className="min-w-0">
                  <h3 className="text-sm font-black">Pesanan WhatsApp</h3>
                  <p className="truncate text-[0.6875rem] text-muted-foreground">
                    {activeCount} pesanan aktif — Menunggu Bayar, Diproses, Siap Diambil
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Muat ulang pesanan WA"
                    onClick={() => void load("poller")}
                    className="flex size-8 items-center justify-center rounded-lg hover:bg-muted"
                  >
                    <RefreshCw className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Tutup"
                    onClick={() => setListOpen(false)}
                    className="flex size-8 items-center justify-center rounded-lg hover:bg-muted"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>

              <div className="shrink-0 border-b px-3 py-2"><Input value={waListSearch} onChange={(e)=>setWaListSearch(e.target.value)} placeholder="Cari nama / nomor HP…" className="h-9 rounded-xl text-xs" /></div>

              {/* Tiga tab tahap aktif — angka besar, tanpa warna amber. */}
              <div role="tablist" aria-label="Tahap pesanan WhatsApp" className="flex shrink-0 items-stretch border-b border-border px-1">
                {WA_ORDER_STAGE_TAB_ORDER.map((stage) => {
                  const Icon = STAGE_ICON[stage];
                  const active = activeStage === stage;
                  const unread = unreadByStage(stage);
                  return (
                    <button
                      key={stage}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => switchStage(stage)}
                      className={cn(
                        "-mb-px flex min-w-0 flex-1 flex-col items-center gap-0.5 border-b-2 px-1.5 pb-1.5 pt-1.5 text-[0.6875rem] font-black transition-colors",
                        active ? STAGE_TONE[stage].tab : "border-transparent text-muted-foreground",
                      )}
                    >
                      <span className="relative inline-flex items-center gap-1">
                        <Icon className="size-3.5" />
                        <span className="truncate">{WA_ORDER_STAGE_LABEL[stage]}</span>
                        <span className="tabular-nums">({counts[stage]})</span>
                        {unread > 0 && (
                          <span
                            aria-label={`${unread} pesanan baru`}
                            className="size-2 rounded-full bg-red-500"
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                <p className="rounded-lg border border-border bg-muted/40 px-2 py-1.5 text-[0.6875rem] text-muted-foreground">
                  {WA_ORDER_STAGE_HINT[activeStage]}
                </p>

                {stageRows.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    Tidak ada pesanan berstatus {WA_ORDER_STAGE_LABEL[activeStage]}.
                  </p>
                ) : (
                  stageRows.map((row) => {
                    const next = nextWaOrderStage(row.status);
                    const isBusy = busyIdsRef.current.has(row.id) || busyId === row.id;
                    return (
                      <div key={row.id} data-testid={`wa-order-card-${row.status}`} className="space-y-2 rounded-xl border border-border p-3">
                        <div className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => markOrderSeen(row)} className="min-w-0 text-left">
                            <p className="flex items-center gap-1 truncate text-xs font-black">
                              {row.customer_name || "Pelanggan WA"}
                              {unreadIds.some((unreadRow) => unreadRow.id === row.id) && <span aria-label="Pesanan belum dibaca" className="size-2 shrink-0 rounded-full bg-red-500" />}
                            </p>
                            <p className="truncate text-[0.6875rem] text-muted-foreground">
                              #{row.order_number} · {rowOutletName(row)} · {formatRupiah(Number(row.grand_total))}
                            </p>
                            <p className="text-[0.625rem] text-muted-foreground">
                              {formatWaitingDuration(row.created_at, clockNow)}
                              {row.ready_notified_at ? " · WA pelanggan sudah dikabari" : ""}
                            </p>
                          </button>
                          <span className={cn("shrink-0 rounded-md border px-1.5 py-0.5 text-[0.5625rem] font-black", STAGE_TONE[row.status as WaOrderStage].chip)}>
                            {WA_ORDER_STAGE_LABEL[row.status as WaOrderStage]}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {row.status === "awaiting_payment" && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 text-xs font-bold"
                                onClick={() => void reshare(row)}
                              >
                                <RefreshCw className="mr-1 size-3.5" />
                                Kirim Ulang Tagihan QRIS
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                className="h-8 bg-[var(--brand-primary)] text-xs font-bold text-white hover:bg-[var(--brand-primary-hover)]"
                                disabled={isBusy}
                                onClick={() => void confirmPaid(row)}
                              >
                                <CheckCircle2 className="mr-1 size-3.5" />
                                Konfirmasi Lunas
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-8 text-xs font-bold text-destructive"
                                onClick={async () => {
                                  await cancelWaPendingOrder(row.id, businessId);
                                  toast.success("Pesanan WA dibatalkan");
                                  await load("self");
                                }}
                              >
                                <Ban className="mr-1 size-3.5" />
                                Batalkan
                              </Button>
                            </>
                          )}

                          {row.status === "paid" && next === "ready" && (
                            <Button
                              type="button"
                              size="sm"
                              className="h-9 flex-1 bg-[var(--brand-primary)] text-xs font-black text-white hover:bg-[var(--brand-primary-hover)]"
                              disabled={isBusy}
                              onClick={() => void advanceStage(row)}
                            >
                              <ChefHat className="mr-1 size-3.5" />
                              {waOrderAdvanceActionLabel(row.status)}
                              <ArrowRight className="ml-1 size-3" />
                            </Button>
                          )}

                          {row.status === "ready" && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                className="h-9 flex-1 bg-[var(--brand-primary)] text-xs font-black text-white hover:bg-[var(--brand-primary-hover)]"
                                disabled={isBusy}
                                onClick={() => void notifyReady(row)}
                                title={
                                  row.customer_phone
                                    ? "Buka WhatsApp pelanggan dengan pesan siap diambil"
                                    : "Klik untuk membuka WhatsApp lalu pilih chat pelanggan"
                                }
                              >
                                <BellRing className="mr-1 size-3.5" />
                                Kabari WA
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-9 text-xs font-bold"
                                disabled={isBusy}
                                onClick={() => void advanceStage(row)}
                              >
                                <PackageCheck className="mr-1 size-3.5" />
                                Sudah Diambil / Selesai
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>, document.body)}

        {newBill && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[10025] flex items-center justify-center bg-black/55 p-3">
            <div className="w-full max-w-md space-y-3 rounded-2xl border bg-card p-4 shadow-2xl">
              <h3 className="text-sm font-black">Tagihan QRIS Order WA</h3>
              <p className="text-xs text-muted-foreground">
                Bagikan PNG ke WhatsApp pelanggan. Stok dan dapur baru berjalan setelah kasir
                mengonfirmasi pembayaran lunas.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  className="h-10 flex-1 bg-[var(--brand-primary)] font-bold text-white hover:bg-[var(--brand-primary-hover)]"
                  onClick={async () => {
                    const res = await shareQrisWaBillImage(newBill.bill);
                    if (res !== "failed" && res !== "cancelled") setNewBill(null);
                  }}
                >
                  <Send className="mr-1 size-4" />
                  Kirim Tagihan QRIS ke WhatsApp
                </Button>
                <Button type="button" variant="outline" onClick={() => setNewBill(null)}>
                  Tutup
                </Button>
              </div>
            </div>
          </div>, document.body)}

        {uniquePrompt && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-x-0 bottom-4 z-[10030] flex justify-center px-3">
            <div className="flex w-full max-w-lg flex-col gap-3 rounded-2xl border border-[var(--brand-primary)]/30 bg-card p-4 shadow-2xl sm:flex-row sm:items-center">
              <div className="flex-1">
                <p className="text-xs font-black text-[var(--brand-text)]">{formatRupiah(uniquePrompt.amount)} masuk</p>
                <p className="text-sm font-bold">Konfirmasi Order WA {uniquePrompt.row.customer_name || ""}?</p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setUniquePrompt(null)}>Nanti</Button>
                <Button
                  type="button"
                  size="sm"
                  className="bg-[var(--brand-primary)] font-bold text-white"
                  disabled={!!busyId}
                  onClick={() => void confirmPaid(uniquePrompt.row)}
                >
                  Konfirmasi Lunas
                </Button>
              </div>
            </div>
          </div>, document.body)}

        {ambiguous && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[10030] flex items-end justify-center bg-black/50 sm:items-center">
            <div className="max-h-[85dvh] w-full space-y-3 overflow-y-auto rounded-t-2xl border bg-card p-4 sm:max-w-lg sm:rounded-2xl">
              <h3 className="text-sm font-black">Beberapa order cocok — {formatRupiah(ambiguous.amount)}</h3>
              <p className="text-xs text-muted-foreground">Cocokkan dengan bukti transfer WA, lalu pilih order yang benar.</p>
              {ambiguous.candidates.map((c, idx) => {
                const full = rows.find((r) => r.id === c.id);
                if (!full) return null;
                return (
                  <button key={c.id} type="button" className="w-full rounded-xl border p-3 text-left hover:bg-muted/40" onClick={() => void confirmPaid(full)}>
                    <p className="text-sm font-bold">{c.customer_name || "Pelanggan"}</p>
                    <p className="text-xs text-muted-foreground">#{c.order_number} · {formatRupiah(Number(c.grand_total))}</p>
                    {idx === 0 && <span className="text-[0.625rem] font-bold text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]">Paling lama menunggu</span>}
                  </button>
                );
              })}
              <Button type="button" variant="outline" className="w-full" onClick={() => setAmbiguous(null)}>Tutup</Button>
            </div>
          </div>, document.body)}
      </>
    );
  },
);
