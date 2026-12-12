/**
 * Penyampai notifikasi in-app (rilis 2.0.56).
 *
 * Satu pintu untuk semua notifikasi yang perlu dilihat kasir/owner:
 *  - `emitNotificationAlert` memutuskan (lewat gerbang deduplikasi bersama)
 *    apakah sebuah kejadian layak dibunyikan + ditampilkan,
 *  - lalu SELALU menampilkan toast dengan label spesifik sebelum memutar nada,
 *    sehingga tidak mungkin ada bunyi tanpa keterangan visual,
 *  - toast punya aksi "Buka" yang langsung menuju halaman terkait.
 *
 * Sumber kejadian wajib dikirim pemanggil:
 *  - `push`     : FCM foreground (dipakai juga untuk memblokir poller 8 detik),
 *  - `poller`   : polling Supabase menemukan delta nyata,
 *  - `baseline` : load pertama / login / ganti outlet / bangun dari background,
 *  - `self`     : aksi akun atau perangkat ini sendiri.
 * Hanya `push` dan `poller` yang boleh bersuara.
 */
import { toast } from "sonner";

import {
  NOTIFICATION_ALERT_DEDUPE_MS,
  notificationAlertGate,
  shouldPlayNotificationAlert,
  type NotificationAlert,
  type NotificationAlertKind,
  type NotificationAlertSource,
} from "@/lib/notification-alert";
import { playNotificationProfile } from "@/lib/pos-sound-engine";

/** Warna aksi toast mengikuti tema emerald, bukan amber/orange. */
const ALERT_ACTION_STYLE = {
  backgroundColor: "#15803D",
  color: "#FFFFFF",
  fontWeight: 800,
  borderRadius: "0.5rem",
} as const;

export interface EmitNotificationAlertOptions {
  source: NotificationAlertSource;
  /** Dipanggil saat pengguna menekan "Buka" pada toast. */
  onOpen?: (alert: NotificationAlert) => void;
  /** Timestamp uji (ms). */
  nowMs?: number;
}

export interface EmitNotificationAlertResult {
  emitted: boolean;
  soundPlayed: boolean;
}

/**
 * Tampilkan toast + putar nada untuk satu alert. Mengembalikan `emitted:false`
 * bila kategori ini baru saja ditampilkan (push atau poller yang sama).
 */
export function emitNotificationAlert(
  alert: NotificationAlert,
  options: EmitNotificationAlertOptions,
): EmitNotificationAlertResult {
  const { source, onOpen, nowMs } = options;
  if (!shouldPlayNotificationAlert(source)) {
    return { emitted: false, soundPlayed: false };
  }
  if (!notificationAlertGate.shouldEmit(alert.kind, source, nowMs)) {
    return { emitted: false, soundPlayed: false };
  }

  // Toast SELALU lebih dulu: kalau audio gagal/diblokir, keterangan visual
  // tetap ada di layar.
  try {
    toast(alert.label, {
      description: alert.description,
      duration: 6_000,
      action: {
        label: "Buka",
        onClick: () => {
          try {
            onOpen?.(alert);
          } catch {
            // Navigasi gagal tidak boleh melempar ke event handler global.
          }
        },
      },
      className: "!bg-card !text-foreground !border-border",
      actionButtonStyle: ALERT_ACTION_STYLE,
    });
  } catch {
    // Lingkungan tanpa sonner (mis. test Node) — jangan putar nada sama sekali
    // supaya prinsip "tidak ada bunyi tanpa keterangan" tetap terjaga.
    return { emitted: false, soundPlayed: false };
  }

  let soundPlayed = false;
  try {
    soundPlayed = playNotificationProfile(alert.soundProfile);
  } catch {
    // Audio tidak boleh mengganggu penerimaan notifikasi.
  }
  return { emitted: true, soundPlayed };
}

/**
 * Deduplikasi push → poller. Saat push foreground menampilkan sebuah kategori,
 * gerbang di atas sudah mencatat waktunya; poller yang menyusul dalam jendela
 * 8 detik tidak akan berbunyi/toast dua kali untuk kategori yang sama.
 */
export const NOTIFICATION_ALERT_SUPPRESSION_MS = NOTIFICATION_ALERT_DEDUPE_MS;

export function hasRecentNotificationAlert(
  kind: NotificationAlertKind,
  nowMs: number = Date.now(),
): boolean {
  const lastAt = notificationAlertGate.lastEmittedAt(kind);
  return lastAt !== null && nowMs - lastAt < NOTIFICATION_ALERT_SUPPRESSION_MS;
}

/** Dipakai test: bersihkan gerbang deduplikasi antar skenario. */
export function __resetNotificationAlertForTests(): void {
  notificationAlertGate.reset();
}
