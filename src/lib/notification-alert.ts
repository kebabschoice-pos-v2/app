/**
 * Aturan notifikasi in-app (rilis 2.0.56) — modul murni tanpa import.
 *
 * Dipakai bersama oleh penerima FCM (`pushNotificationReceived`) dan poller
 * Supabase (HQ & POS) supaya:
 *
 *  1. Setiap sumber notifikasi punya LABEL bahasa Indonesia yang spesifik,
 *     bukan lagi satu label generik "Update Penting" untuk semua kejadian.
 *  2. Setiap bunyi selalu punya pasangan toast yang jelas — bunyi tanpa
 *     keterangan (bunyi "hantu") tidak mungkin lagi terjadi di UI.
 *  3. Push dan poller memakai satu gerbang deduplikasi per kategori, sehingga
 *     `push:data-updated` yang menyusul setelah sebuah push tidak membunyikan
 *     suara kedua / menampilkan toast ganda.
 *  4. Baseline (load pertama, login, ganti outlet, bangun dari background) dan
 *     aksi perangkat sendiri tidak pernah membunyikan suara.
 *
 * Modul ini sengaja TIDAK mengimpor apa pun agar bisa dites langsung di Node
 * (`scripts/test-integration.mjs`) dan dipakai di WebView Android.
 */

export type NotificationAlertPortal = "pos" | "hq";

export type NotificationAlertSoundProfile = "order" | "general";

export const NOTIFICATION_ALERT_KINDS = [
  "wa_order_created",
  "chat_from_outlet",
  "chat_from_hq",
  "stock_request_created",
  "maintenance_ticket_created",
  "maintenance_purchase_created",
  "stock_request_updated",
  "maintenance_ticket_updated",
  "owner_task",
  "generic",
] as const;

export type NotificationAlertKind = (typeof NOTIFICATION_ALERT_KINDS)[number];

/** Label toast per sumber notifikasi — spesifik, bahasa Indonesia, tanpa emoji. */
export const NOTIFICATION_ALERT_LABELS: Record<NotificationAlertKind, string> = {
  wa_order_created: "Pesanan WA Baru",
  chat_from_outlet: "Chat Baru dari Cabang",
  chat_from_hq: "Chat Baru dari HQ",
  stock_request_created: "Permintaan Stok Baru",
  maintenance_ticket_created: "Tiket Perbaikan Baru",
  maintenance_purchase_created: "Pengajuan Barang Baru",
  stock_request_updated: "Update Permintaan Stok",
  maintenance_ticket_updated: "Update Tiket Perbaikan",
  owner_task: "Tugas Owner Baru",
  generic: "Notifikasi Baru",
};

/**
 * Profil nada: "order" untuk pesanan WA (arpeggio 3 nada yang mudah dihafal
 * kasir), sisanya "general" (2 nada glass chime yang kalem).
 */
export const NOTIFICATION_ALERT_SOUND_PROFILE: Record<
  NotificationAlertKind,
  NotificationAlertSoundProfile
> = {
  wa_order_created: "order",
  chat_from_outlet: "general",
  chat_from_hq: "general",
  stock_request_created: "general",
  maintenance_ticket_created: "general",
  maintenance_purchase_created: "general",
  stock_request_updated: "general",
  maintenance_ticket_updated: "general",
  owner_task: "general",
  generic: "general",
};

const PORTAL_FALLBACK_ROUTE: Record<NotificationAlertPortal, string> = {
  pos: "/pos",
  hq: "/dashboard",
};

/** Rute tujuan saat toast diketuk — selalu halaman yang memuat item tersebut. */
export function resolveNotificationAlertRoute(
  kind: NotificationAlertKind,
  portal: NotificationAlertPortal = "pos",
): string {
  switch (kind) {
    case "wa_order_created":
      return "/pos/orders";
    case "chat_from_outlet":
      return "/outlet-maintenance";
    case "chat_from_hq":
      return "/pos/maintenance";
    case "stock_request_created":
      return "/stock-transfer";
    case "maintenance_ticket_created":
    case "maintenance_purchase_created":
      return "/outlet-maintenance";
    case "stock_request_updated":
      return "/pos/inventory";
    case "maintenance_ticket_updated":
      return "/pos/maintenance";
    case "owner_task":
      return "/owner-tasks";
    default:
      return PORTAL_FALLBACK_ROUTE[portal];
  }
}

export interface NotificationAlert {
  kind: NotificationAlertKind;
  /** Judul toast — selalu label spesifik di atas. */
  label: string;
  /** Keterangan satu baris (mis. cabang + nama barang). */
  description: string;
  route: string;
  soundProfile: NotificationAlertSoundProfile;
}

function normalizePortal(value: unknown): NotificationAlertPortal {
  return String(value ?? "").toLowerCase() === "hq" ? "hq" : "pos";
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Buat objek alert dari sebuah kategori + keterangan opsional. */
export function buildNotificationAlert(
  kind: NotificationAlertKind,
  options: {
    portal?: NotificationAlertPortal | string;
    description?: string | null;
  } = {},
): NotificationAlert {
  const portal = normalizePortal(options.portal);
  return {
    kind,
    label: NOTIFICATION_ALERT_LABELS[kind],
    description: readText(options.description) || NOTIFICATION_ALERT_LABELS[kind],
    route: resolveNotificationAlertRoute(kind, portal),
    soundProfile: NOTIFICATION_ALERT_SOUND_PROFILE[kind],
  };
}

/**
 * Petakan `data.event` FCM (plus petunjuk judul/portal) ke satu kategori.
 * `portal` di sini adalah portal PENERIMA: chat dengan target hq berarti
 * pesan datang dari cabang, dan sebaliknya.
 */
export function resolveNotificationAlertKind(input: {
  event?: string | null;
  portal?: NotificationAlertPortal | string | null;
  title?: string | null;
  senderRole?: "outlet" | "hq" | string | null;
}): NotificationAlertKind {
  const event = readText(input.event).toLowerCase();
  const portal = normalizePortal(input.portal);

  if (event === "wa_order_created") return "wa_order_created";
  if (event === "chat_from_outlet") return "chat_from_outlet";
  if (event === "chat_from_hq") return "chat_from_hq";
  if (event === "stock_request_created") return "stock_request_created";
  if (event === "stock_request_updated") return "stock_request_updated";
  if (event === "maintenance_ticket_updated") return "maintenance_ticket_updated";
  if (event === "maintenance_ticket_created") {
    // Payload FCM tidak membawa request_type; judul pengirim memisahkannya.
    const title = readText(input.title).toLowerCase();
    if (title.includes("pengajuan") || title.includes("barang")) {
      return "maintenance_purchase_created";
    }
    return "maintenance_ticket_created";
  }
  if (event === "maintenance_chat_message") {
    const role = readText(input.senderRole).toLowerCase();
    if (role === "outlet") return "chat_from_outlet";
    if (role === "hq") return "chat_from_hq";
    return portal === "hq" ? "chat_from_outlet" : "chat_from_hq";
  }
  if (event === "owner_task_created") return "owner_task";
  return "generic";
}

/** Alert dari payload push (foreground). */
export function notificationAlertFromPush(input: {
  event?: string | null;
  portal?: NotificationAlertPortal | string | null;
  title?: string | null;
  body?: string | null;
  senderRole?: "outlet" | "hq" | string | null;
}): NotificationAlert {
  const kind = resolveNotificationAlertKind({
    event: input.event,
    portal: input.portal,
    title: input.title,
    senderRole: input.senderRole,
  });
  const body = readText(input.body);
  return buildNotificationAlert(kind, {
    portal: normalizePortal(input.portal),
    description: body || readText(input.title),
  });
}

/** Sumber kejadian — menentukan apakah bunyi layak diputar. */
export type NotificationAlertSource = "push" | "poller" | "wake" | "baseline" | "self";

/** Jendela deduplikasi push vs poller untuk kategori yang sama. */
export const NOTIFICATION_ALERT_DEDUPE_MS = 8_000;

/**
 * Hanya kejadian nyata dari device/jaringan lain yang boleh membunyikan suara
 * dan menampilkan toast. Baseline & aksi sendiri selalu senyap.
 */
export function shouldPlayNotificationAlert(source: NotificationAlertSource | null | undefined): boolean {
  return source === "push" || source === "poller";
}

export interface NotificationAlertGate {
  /** `true` bila kategori ini belum muncul dalam `windowMs` terakhir. */
  shouldEmit(
    kind: NotificationAlertKind,
    source?: NotificationAlertSource | null,
    nowMs?: number,
  ): boolean;
  /** Waktu emisi terakhir per kategori (untuk test/observability). */
  lastEmittedAt(kind: NotificationAlertKind): number | null;
  reset(): void;
}

export function createNotificationAlertGate(
  options: { windowMs?: number; now?: () => number } = {},
): NotificationAlertGate {
  const windowMs = Number.isFinite(options.windowMs) && (options.windowMs as number) >= 0
    ? Math.floor(options.windowMs as number)
    : NOTIFICATION_ALERT_DEDUPE_MS;
  const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
  const lastAt = new Map<NotificationAlertKind, number>();

  return {
    shouldEmit(kind, source, nowMs) {
      if (!shouldPlayNotificationAlert(source)) return false;
      const now = Number.isFinite(nowMs) ? (nowMs as number) : nowFn();
      const previous = lastAt.get(kind);
      if (previous !== undefined && now - previous < windowMs) return false;
      lastAt.set(kind, now);
      return true;
    },
    lastEmittedAt(kind) {
      const value = lastAt.get(kind);
      return value === undefined ? null : value;
    },
    reset() {
      lastAt.clear();
    },
  };
}

/** Gerbang bersama untuk seluruh aplikasi (push + semua poller). */
export const notificationAlertGate = createNotificationAlertGate();

/**
 * Nama event `push:data-updated` dipakai poller untuk memuat ulang data.
 * Alert yang baru saja tampil lewat push harus menang; poller hanya melengkapi.
 */
export function describeNotificationAlertForLog(alert: NotificationAlert): string {
  return `[notif] ${alert.kind} -> ${alert.route}`;
}
