/**
 * Logika murni (tanpa Capacitor / Supabase) untuk Push Notification Native.
 *
 * Dipisah dari `src/services/push-notifications.service.ts` supaya seluruh
 * aturan payload FCM, pemetaan rute, dan penyaringan token bisa diuji langsung
 * di Node tanpa WebView Android.
 */

export type PushNotificationPortal = "pos" | "hq";

export type PushNotificationPlatform = "android";

/** Event operasional yang dikenal Edge Function `send-push-notification`. */
export const PUSH_NOTIFICATION_EVENTS = [
  "stock_request_created",
  "stock_request_updated",
  "waste_report_created",
  "waste_report_updated",
  "maintenance_ticket_created",
  "maintenance_ticket_updated",
  "maintenance_chat_message",
  "wa_order_created",
  "shift_cash_anomaly",
  "order_voided",
  "large_cash_out",
] as const;

export type PushNotificationEvent = (typeof PUSH_NOTIFICATION_EVENTS)[number];

export const PUSH_NOTIFICATION_CHANNEL_ID = "kebabschoice_alerts";
export const PUSH_NOTIFICATION_CHANNEL_NAME = "Notifikasi KebabsChoice";
export const PUSH_NOTIFICATION_DEFAULT_TITLE = "KebabsChoice";

/** Tabel Supabase penyimpan token perangkat. */
export const DEVICE_PUSH_TOKENS_TABLE = "device_push_tokens";

/** Nama Edge Function FCM HTTP v1. */
/** @deprecated Legacy Edge Function; client memakai {@link PUSH_SEND_API_PATH}. */
export const SEND_PUSH_FUNCTION = "send-push-notification";
export const PUSH_SEND_API_PATH = "/api/push-send";

export interface DevicePushTokenRow {
  id?: string;
  business_id: string;
  outlet_id: string | null;
  user_id: string;
  portal: PushNotificationPortal;
  token: string;
  platform: PushNotificationPlatform;
  created_at?: string;
  updated_at?: string;
}

export interface PushNotificationTarget {
  businessId: string;
  outletId?: string | null;
  userId: string;
  portal: PushNotificationPortal;
}

export interface PushNotificationPayloadInput {
  event: PushNotificationEvent;
  title: string;
  body: string;
  route: string;
  /** Bisnis aktif pemanggil — dipakai Edge Function untuk memilih tenant. */
  businessId?: string | null;
  /** Ringkasan data untuk dedupe & debug (id tiket/permintaan). */
  entityId?: string | null;
  /** Portal penerima (dipakai Edge Function untuk memilih token). */
  targetPortal?: PushNotificationPortal | null;
  /** Cabang terkait (dipakai untuk event yang menyasar satu outlet). */
  outletId?: string | null;
}

/** Body yang dikirim frontend ke Edge Function `send-push-notification`. */
export interface PushNotificationInvokeBody {
  event: PushNotificationEvent;
  title: string;
  body: string;
  route: string;
  portal: PushNotificationPortal;
  business_id: string | null;
  outlet_id: string | null;
  entity_id: string | null;
}

/**
 * Susun body `supabase.functions.invoke`. `route` sudah dinormalisasi sehingga
 * Edge Function dan aplikasi membuka halaman yang sama saat notifikasi diketuk.
 */
export function buildPushInvokeBody(
  input: PushNotificationPayloadInput,
): PushNotificationInvokeBody {
  const portal = input.targetPortal || "pos";
  return {
    event: input.event,
    title: String(input.title ?? "").trim() || PUSH_NOTIFICATION_DEFAULT_TITLE,
    body: String(input.body ?? "").trim(),
    route: normalizePushRoute(input.route, portal),
    portal,
    business_id: input.businessId ? String(input.businessId).trim() : null,
    outlet_id: input.outletId || null,
    entity_id: input.entityId || null,
  };
}

export interface FcmNotificationPayload {
  message: {
    token: string;
    notification: { title: string; body: string };
    android: {
      priority: "HIGH";
      notification: {
        channel_id: string;
        sound: "default";
        default_vibrate_timings: true;
        visibility: "PUBLIC";
      };
    };
    data: Record<string, string>;
  };
}

/**
 * Rute awal aplikasi selalu tersedia; rute lain hanya dipakai bila memakai
 * prefix halaman yang dikenal. Rute tak dikenal jatuh ke Beranda portal supaya
 * notifikasi yang diketuk tidak pernah membuka layar kosong.
 */
export const PUSH_NOTIFICATION_FALLBACK_ROUTES: Record<PushNotificationPortal, string> = {
  pos: "/pos",
  hq: "/dashboard",
};

const KNOWN_ROUTE_PREFIXES = [
  "/outlet-maintenance",
  "/stock-transfer",
  "/waste",
  "/purchase-orders",
  "/owner-tasks",
  "/orders",
  "/kds",
  "/inventory",
  "/pos",
  "/dashboard",
  "/profile",
  "/vouchers",
  "/attendance",
];

/** Dedupe rute: `/pos/:id` tetap `/pos` untuk tujuan navigasi ringan. */
export function normalizePushRoute(
  route: string | null | undefined,
  portal: PushNotificationPortal = "pos",
): string {
  const raw = String(route ?? "").trim();
  if (!raw || !raw.startsWith("/")) return PUSH_NOTIFICATION_FALLBACK_ROUTES[portal];
  if (raw.startsWith("//")) return PUSH_NOTIFICATION_FALLBACK_ROUTES[portal];
  const path = raw.split("?")[0]?.split("#")[0] || "";
  const known = KNOWN_ROUTE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
  return known ? path : PUSH_NOTIFICATION_FALLBACK_ROUTES[portal];
}

/**
 * Rute tujuan saat notifikasi diketuk. `data.route` dari FCM HTTP v1 selalu
 * berupa string, jadi rute dipilih dari payload notifikasi lalu disaring agar
 * tetap berada di halaman yang dikenal portal terkait.
 */
export function resolvePushNotificationRoute(
  data: Record<string, unknown> | null | undefined,
  portal: PushNotificationPortal = "pos",
): string {
  const route = data && typeof data === "object" ? data["route"] : null;
  const fallbackPortalFromData =
    data && typeof data === "object" && data["portal"] === "hq" ? "hq" : portal;
  return normalizePushRoute(typeof route === "string" ? route : null, fallbackPortalFromData);
}

/**
 * Bangun satu elemen `message` untuk FCM HTTP v1. Setiap token butuh elemen
 * sendiri karena HTTP v1 tidak menerima daftar token pada satu message.
 */
export function buildFcmMessage(
  token: string,
  input: PushNotificationPayloadInput,
): FcmNotificationPayload {
  const trimmedToken = String(token ?? "").trim();
  const route = normalizePushRoute(input.route, input.targetPortal || "pos");
  const data: Record<string, string> = {
    event: input.event,
    route,
    portal: input.targetPortal || "pos",
  };
  if (input.outletId) data["outlet_id"] = input.outletId;
  if (input.entityId) data["entity_id"] = input.entityId;

  return {
    message: {
      token: trimmedToken,
      notification: {
        title: String(input.title ?? "").trim() || PUSH_NOTIFICATION_DEFAULT_TITLE,
        body: String(input.body ?? "").trim(),
      },
      android: {
        priority: "HIGH",
        notification: {
          channel_id: PUSH_NOTIFICATION_CHANNEL_ID,
          sound: "default",
          default_vibrate_timings: true,
          visibility: "PUBLIC",
        },
      },
      data,
    },
  };
}

/** Payload siap kirim untuk banyak token (satu `message` per token). */
export function buildFcmMessages(
  tokens: string[],
  input: PushNotificationPayloadInput,
): FcmNotificationPayload[] {
  const unique = Array.from(
    new Set(
      (tokens || []).map((token) => String(token ?? "").trim()).filter((token) => token.length > 0),
    ),
  );
  return unique.map((token) => buildFcmMessage(token, input));
}

/**
 * Event yang ditujukan ke HQ mencakup SEMUA token portal hq pada bisnis itu
 * (akun HQ tidak terikat satu cabang), sedangkan event dari HQ hanya menyasar
 * token portal pos dengan outlet_id cabang pemilik tiket.
 */
export function describePushTarget(
  event: PushNotificationEvent,
  portal: PushNotificationPortal,
  outletId: string | null | undefined,
): { portal: PushNotificationPortal; outletId: string | null } {
  if (
    event === "stock_request_created" ||
    event === "waste_report_created" ||
    event === "maintenance_ticket_created"
  ) {
    return { portal: "hq", outletId: null };
  }
  if (event === "maintenance_chat_message") {
    return { portal, outletId: portal === "hq" ? null : outletId || null };
  }
  return { portal: "pos", outletId: outletId || null };
}

/**
 * Sebuah baris token layak dikirimi bila token terisi, bukan placeholder, dan
 * `updated_at` masih dalam jendela rotasi FCM (token lama biasanya UNREGISTERED).
 */
export function isDeliverableDeviceToken(
  row: Partial<DevicePushTokenRow> | null | undefined,
): boolean {
  if (!row || typeof row !== "object") return false;
  const token = String(row.token ?? "").trim();
  if (token.length < 20) return false;
  if (token.startsWith("placeholder") || token.includes("undefined")) return false;
  return row.portal === "pos" || row.portal === "hq";
}

/** Error FCM yang berarti token harus dibuang dari `device_push_tokens`. */
export function isStaleFcmTokenError(errorCode: string | null | undefined): boolean {
  const code = String(errorCode ?? "").toUpperCase();
  return (
    code.includes("UNREGISTERED") ||
    code.includes("INVALID_ARGUMENT") ||
    code === "NOT_FOUND" ||
    code === "SENDER_ID_MISMATCH"
  );
}

/** Error FCM yang berarti kredensial/token pengirim perlu diperiksa. */
export function isFcmAuthError(status: number | null | undefined): boolean {
  return status === 401 || status === 403;
}

/** Label ringkas untuk log Edge Function (tanpa isi token). */
export function maskPushToken(token: string | null | undefined): string {
  const value = String(token ?? "");
  if (value.length <= 10) return "***";
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}
