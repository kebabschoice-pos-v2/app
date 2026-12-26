import { Capacitor } from "@capacitor/core";
import {
  ActionPerformed,
  Channel,
  PushNotificationSchema,
  PushNotifications,
  type Token,
} from "@capacitor/push-notifications";

import { supabase } from "@/integrations/supabase/client";
import { emitNotificationAlert } from "@/lib/notification-alert-dispatch";
import { notificationAlertFromPush, type NotificationAlertPortal } from "@/lib/notification-alert";
import { dispatchPushDataUpdated } from "@/lib/push-data-updated";
import {
  DEVICE_PUSH_TOKENS_TABLE,
  PUSH_NOTIFICATION_CHANNEL_ID,
  PUSH_NOTIFICATION_CHANNEL_NAME,
  PUSH_SEND_API_PATH,
  buildPushInvokeBody,
  resolvePushNotificationRoute,
  type PushNotificationEvent,
  type PushNotificationPayloadInput,
  type PushNotificationPortal,
} from "@/lib/push-notification-payload";

/** Dialek channel Android: wajib high-importance agar heads-up + getar. */
const ALERTS_CHANNEL: Channel = {
  id: PUSH_NOTIFICATION_CHANNEL_ID,
  name: PUSH_NOTIFICATION_CHANNEL_NAME,
  description: "Permintaan stok, laporan kerusakan, pengajuan barang, dan pesanan WA",
  importance: 5, // IMPORTANCE_HIGH — heads-up banner + bunyi nada sistem
  visibility: 1, // VISIBILITY_PUBLIC — tampil di layar kunci
  // `sound` sengaja tidak diisi: Android memakai nada notifikasi bawaan sistem
  // (plugin hanya menerima nama file di res/raw, bukan "default").
  vibration: true,
  lights: true,
  lightColor: "#15803D",
};

export interface PushSessionContext {
  businessId: string;
  outletId?: string | null;
  userId: string;
  portal: PushNotificationPortal;
  role?: string | null;
  deviceLabel?: string | null;
}

type RouterLike = { navigate: (options: { to: string; replace?: boolean }) => unknown };

let routerRef: RouterLike | null = null;
let sessionContext: PushSessionContext | null = null;
let lastRegisteredToken: string | null = null;
let listenersAttached = false;
let registrationInFlight = false;

/** Router TanStack disuntikkan sekali dari root route agar notifikasi bisa navigasi. */
export function attachPushNotificationRouter(router: RouterLike): void {
  routerRef = router;
}

/** Capacitor juga menyuntik dirinya ke `window` saat bridge siap. */
type CapacitorWindow = Window & {
  Capacitor?: { isNativePlatform?: () => boolean };
};

export function isPushNotificationSupported(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const injected = (window as CapacitorWindow).Capacitor;
    return Boolean(Capacitor.isNativePlatform?.() || injected?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/** Token perangkat terakhir — dipakai saat logout untuk membersihkan baris miliknya. */
export function getLastRegisteredPushToken(): string | null {
  return lastRegisteredToken;
}

async function ensureChannel(): Promise<void> {
  try {
    await PushNotifications.createChannel(ALERTS_CHANNEL);
  } catch {
    // Android < 8 tidak punya channel; FCM tetap memakai channel bawaan.
  }
}

async function persistToken(token: string): Promise<void> {
  if (!sessionContext) return;
  const trimmed = String(token ?? "").trim();
  if (!trimmed) return;
  lastRegisteredToken = trimmed;
  try {
    await supabase.from(DEVICE_PUSH_TOKENS_TABLE as any).upsert(
      {
        business_id: sessionContext.businessId,
        outlet_id: sessionContext.outletId || null,
        user_id: sessionContext.userId,
        portal: sessionContext.portal,
        token: trimmed,
        platform: "android",
        role: sessionContext.role ? String(sessionContext.role).slice(0, 64) : null,
        device_label: sessionContext.deviceLabel
          ? String(sessionContext.deviceLabel).slice(0, 120)
          : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,token" },
    );
  } catch (err) {
    // Tabel belum dimigrasi / offline tidak boleh mengganggu sesi kasir.
    console.warn("[push] gagal menyimpan token perangkat:", err);
  }
}

function attachListeners(): void {
  if (listenersAttached || !isPushNotificationSupported()) return;
  listenersAttached = true;

  void PushNotifications.addListener("registration", (token: Token) => {
    void persistToken(token?.value || "");
  });

  void PushNotifications.addListener("registrationError", (error) => {
    console.warn("[push] registrasi perangkat gagal:", error?.error || error);
  });

  void PushNotifications.addListener(
    "pushNotificationReceived",
    (notification: PushNotificationSchema) => {
      const data = (notification?.data || {}) as Record<string, unknown>;
      const portal: NotificationAlertPortal =
        String(data.portal ?? "").toLowerCase() === "hq"
          ? "hq"
          : sessionContext?.portal === "hq"
            ? "hq"
            : "pos";

      // Satu toast berlabel spesifik + maksimal satu nada per kategori.
      // Gerbang 8 detik di dalam emitNotificationAlert mencegah event
      // `push:data-updated` yang menyusul dari poller membunyikan suara kedua.
      const alert = notificationAlertFromPush({
        event: String(data.event ?? ""),
        portal,
        title: notification?.title,
        body: notification?.body,
        senderRole: (data.sender_role as string | undefined) ?? null,
      });
      emitNotificationAlert(alert, {
        source: "push",
        onOpen: (opened) => navigateToRoute(opened.route),
      });

      // Data tetap disegarkan SETELAH keputusan alert, agar poller melihat
      // timestamp yang sama dan gerbang deduplikasi bekerja konsisten.
      dispatchPushDataUpdated(data);
    },
  );

  void PushNotifications.addListener(
    "pushNotificationActionPerformed",
    (action: ActionPerformed) => {
      const data = (action?.notification?.data || {}) as Record<string, unknown>;
      dispatchPushDataUpdated(data);
      const route = resolvePushNotificationRoute(data, sessionContext?.portal || "pos");
      navigateToRoute(route);
    },
  );
}

function navigateToRoute(route: string): void {
  try {
    if (routerRef) {
      void routerRef.navigate({ to: route });
      return;
    }
  } catch (err) {
    console.warn("[push] navigasi router gagal, fallback ke location:", err);
  }
  if (typeof window !== "undefined") window.location.assign(route);
}

/**
 * Panggil setelah user login (POS maupun HQ): buat channel high priority,
 * minta izin Android 13+, lalu register untuk mendapatkan token FCM.
 * Aman dipanggil berulang; di browser web fungsi ini no-op.
 */
export async function registerPushNotifications(context: PushSessionContext): Promise<boolean> {
  if (!isPushNotificationSupported()) return false;
  sessionContext = context;
  if (registrationInFlight) return true;
  registrationInFlight = true;

  try {
    attachListeners();
    await ensureChannel();

    try {
      const current = await PushNotifications.checkPermissions();
      if (current?.receive !== "granted") {
        const requested = await PushNotifications.requestPermissions();
        if (requested?.receive !== "granted") {
          console.info("[push] izin notifikasi ditolak pengguna");
          return false;
        }
      }
    } catch (err) {
      console.warn("[push] gagal memeriksa izin notifikasi:", err);
    }

    await PushNotifications.register();
    return true;
  } catch (err) {
    console.warn("[push] registrasi push notification gagal:", err);
    return false;
  } finally {
    registrationInFlight = false;
  }
}

/**
 * Hapus token perangkat ini dari `device_push_tokens` saat logout / auto-revoke.
 * Dipanggil sebelum `supabase.auth.signOut()` karena RLS memakai sesi aktif.
 */
export async function unregisterPushNotifications(options?: {
  userId?: string | null;
  deleteRow?: boolean;
}): Promise<void> {
  const token = lastRegisteredToken;
  const userId = options?.userId || sessionContext?.userId || null;

  if (options?.deleteRow !== false && token && userId) {
    try {
      await supabase
        .from(DEVICE_PUSH_TOKENS_TABLE as any)
        .delete()
        .eq("user_id", userId)
        .eq("token", token);
    } catch (err) {
      console.warn("[push] gagal menghapus token perangkat:", err);
    }
  }

  if (isPushNotificationSupported()) {
    try {
      await PushNotifications.unregister();
    } catch {
      // Plugin hanya ada di APK; di web tidak terjadi apa-apa.
    }
  }

  lastRegisteredToken = null;
  sessionContext = null;
}

/**
 * Kirim event operasional ke Edge Function (fire-and-forget). Tidak pernah
 * melempar error dan tidak menahan operasi utama bila function belum di-deploy.
 */
export function notifyPushEvent(input: PushNotificationPayloadInput): void {
  try {
    const body = buildPushInvokeBody({
      ...input,
      businessId: input.businessId || sessionContext?.businessId || null,
    });
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return;
      const res = await fetch(PUSH_SEND_API_PATH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      }).catch(() => null);
      if (!res) {
        console.info("[push] API push-send tidak tersedia");
        return;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.info("[push] push-send:", res.status, text.slice(0, 200));
      }
    })();
  } catch (err) {
    console.info("[push] gagal memanggil push-send:", err);
  }
}

/** Helper ringkas untuk pemanggilan per event dari service POS/HQ. */
export const pushEvents = {
  stockRequestCreated(data: {
    businessId: string;
    outletId?: string | null;
    entityId?: string;
    outletName?: string;
    itemName?: string;
    qty?: number | string;
    unit?: string;
  }): void {
    notifyPushEvent({
      businessId: data.businessId,
      event: "stock_request_created",
      title: "Permintaan stok baru",
      body: `${data.outletName || "Cabang"} meminta ${data.itemName || "bahan baku"}${
        data.qty ? ` ${data.qty} ${data.unit || "pcs"}` : ""
      }`,
      route: "/stock-transfer",
      targetPortal: "hq",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  stockRequestUpdated(data: {
    businessId?: string;
    outletId?: string | null;
    entityId?: string;
    itemName?: string;
    status?: string;
    reason?: string | null;
  }): void {
    const status = String(data.status || "").toLowerCase();
    const rejected = status === "rejected";
    notifyPushEvent({
      businessId: data.businessId,
      event: "stock_request_updated",
      title: rejected ? "Permintaan stok ditolak" : "Permintaan stok diperbarui",
      body: `${data.itemName || "Permintaan stok"} — ${
        rejected ? data.reason?.trim() || "Ditolak HQ" : "Disetujui HQ"
      }`,
      route: "/pos/inventory",
      targetPortal: "pos",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  wasteReportCreated(data: {
    businessId: string;
    outletId?: string | null;
    entityId?: string;
    outletName?: string;
    itemName?: string;
    qty?: number | string;
    unit?: string;
  }): void {
    notifyPushEvent({
      businessId: data.businessId,
      event: "waste_report_created",
      title: "Laporan waste baru",
      body: `${data.outletName || "Cabang"}: ${data.itemName || "Waste"}${data.qty ? ` (${data.qty} ${data.unit || "pcs"})` : ""} menunggu persetujuan`,
      route: "/waste",
      targetPortal: "hq",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  wasteReportUpdated(data: {
    businessId?: string;
    outletId?: string | null;
    entityId?: string;
    itemName?: string;
    status?: string;
    reason?: string | null;
  }): void {
    const rejected = String(data.status || "").toLowerCase() === "rejected";
    notifyPushEvent({
      businessId: data.businessId,
      event: "waste_report_updated",
      title: rejected ? "Laporan waste ditolak" : "Laporan waste disetujui",
      body: `${data.itemName || "Laporan waste"} — ${rejected ? data.reason?.trim() || "Ditolak HQ" : "Stok telah dikurangi"}`,
      route: "/pos/inventory",
      targetPortal: "pos",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  maintenanceTicketCreated(data: {
    businessId?: string;
    outletId?: string | null;
    entityId?: string;
    title?: string;
    requestType?: "maintenance" | "purchase";
    outletName?: string;
  }): void {
    const purchase = data.requestType === "purchase";
    notifyPushEvent({
      businessId: data.businessId,
      event: "maintenance_ticket_created",
      title: purchase ? "Pengajuan barang baru" : "Laporan kerusakan baru",
      body: `${data.outletName || "Cabang"}: ${data.title || (purchase ? "Pengajuan barang" : "Laporan kerusakan")}`,
      route: "/outlet-maintenance",
      targetPortal: "hq",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  maintenanceTicketUpdated(data: {
    businessId?: string;
    outletId?: string | null;
    entityId?: string;
    title?: string;
    status?: string;
  }): void {
    notifyPushEvent({
      businessId: data.businessId,
      event: "maintenance_ticket_updated",
      title: "Status laporan diperbarui",
      body: `${data.title || "Tiket perbaikan"} — ${data.status || "diperbarui HQ"}`,
      route: "/pos/maintenance",
      targetPortal: "pos",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  maintenanceChatMessage(data: {
    businessId?: string;
    outletId?: string | null;
    entityId?: string;
    senderRole: "outlet" | "hq";
    senderName?: string;
    title?: string;
  }): void {
    const fromOutlet = data.senderRole === "outlet";
    notifyPushEvent({
      businessId: data.businessId,
      event: "maintenance_chat_message",
      title: fromOutlet ? "Pesan baru dari cabang" : "Pesan baru dari HQ",
      body: `${data.senderName || (fromOutlet ? "Cabang" : "HQ")}: ${data.title || "Chat tiket perbaikan"}`,
      route: fromOutlet ? "/outlet-maintenance" : "/pos/maintenance",
      targetPortal: fromOutlet ? "hq" : "pos",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  waOrderCreated(data: {
    businessId?: string;
    outletId?: string | null;
    entityId?: string;
    orderNumber?: string;
    customerName?: string;
  }): void {
    notifyPushEvent({
      businessId: data.businessId,
      event: "wa_order_created",
      title: "Pesanan WA baru",
      body: `${data.orderNumber ? `${data.orderNumber} — ` : ""}${data.customerName || "Pelanggan"} menunggu pembayaran QRIS`,
      route: "/pos/orders",
      targetPortal: "pos",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  shiftCashAnomaly(data: {
    businessId: string;
    outletId?: string | null;
    entityId?: string;
    outletName?: string;
    cashierName?: string;
    variance?: number;
  }): void {
    const variance = Number(data.variance ?? 0);
    notifyPushEvent({
      businessId: data.businessId,
      event: "shift_cash_anomaly",
      title: "Selisih kas shift",
      body: `${data.outletName || "Cabang"} — ${data.cashierName || "Kasir"}: selisih ${variance >= 0 ? "+" : ""}${variance.toLocaleString("id-ID")}`,
      route: "/pos/shift-cash",
      targetPortal: "hq",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  orderVoided(data: {
    businessId: string;
    outletId?: string | null;
    entityId?: string;
    orderNumber?: string;
    outletName?: string;
    total?: number;
  }): void {
    notifyPushEvent({
      businessId: data.businessId,
      event: "order_voided",
      title: "Pesanan dibatalkan / void",
      body: `${data.outletName ? `${data.outletName}: ` : ""}${data.orderNumber || "Pesanan"} — Rp ${Number(data.total || 0).toLocaleString("id-ID")}`,
      route: "/orders",
      targetPortal: "hq",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
  largeCashOut(data: {
    businessId: string;
    outletId?: string | null;
    entityId?: string;
    outletName?: string;
    amount?: number;
    reason?: string;
  }): void {
    notifyPushEvent({
      businessId: data.businessId,
      event: "large_cash_out",
      title: "Kas keluar besar",
      body: `${data.outletName || "Cabang"}: Rp ${Number(data.amount || 0).toLocaleString("id-ID")}${data.reason ? ` — ${data.reason}` : ""}`,
      route: "/pos/shift-cash",
      targetPortal: "hq",
      outletId: data.outletId || null,
      entityId: data.entityId || null,
    });
  },
} as const;

/** Dipakai test: reset state modul antar skenario. */
export function __resetPushNotificationStateForTests(): void {
  sessionContext = null;
  lastRegisteredToken = null;
  listenersAttached = false;
  registrationInFlight = false;
  routerRef = null;
}

export type { PushNotificationEvent };
