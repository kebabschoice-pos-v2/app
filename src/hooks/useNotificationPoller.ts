import { useCallback, useEffect, useRef, useState } from "react";
import {
  isNotificationUnread as isSharedNotificationUnread,
  markNotificationsSeen,
  notificationTimestampMs,
  readNotificationSeenState,
  NOTIFICATIONS_SEEN_UPDATED_EVENT,
} from "@/lib/notification-state";

/**
 * Poller ringan untuk titik merah notifikasi.
 *
 * Kenapa hook ini ada: kode lama hanya menjalankan poller saat halaman fitur
 * terkait sedang dibuka, dan penanda "sudah dilihat" ikut diisi saat panel
 * dibuka lebar-lebar (bahkan lewat form/daftar), sehingga titik merah di tombol
 * navbar hilang sebelum kasir sempat melihatnya. Hook ini:
 *
 *  - polling setiap 15-20 detik, saat tab kembali fokus / terlihat, dan saat
 *    koneksi pulih (visibilitychange + focus + online),
 *  - memakai dokumen "fingerprint" unik per notifikasi supaya notifikasi baru
 *    yang muncul setelah halaman lain dibuka tetap menyalakan titik merah,
 *  - menandai "sudah dilihat" hanya lewat `markSeen` yang dipanggil UI setelah
 *    pengguna benar-benar membuka daftar notifikasinya.
 */

export type NotificationPollerOptions = {
  /** Ambil dokumen notifikasi terkini. Boleh melempar; dianggap kosong. */
  load: () => Promise<NotificationDocument>;
  /** Interval normal dalam milidetik (15-20 detik sesuai kontrak UX). */
  intervalMs?: number;
  enabled?: boolean;
};

export type NotificationDocument = {
  /** id unik per notifikasi, mis. `maintenance:<uuid>`. */
  id: string;
  /** ISO timestamp perubahan terakhir notifikasi ini. */
  updatedAt: string;
};

const DEFAULT_INTERVAL_MS = 18_000;

export function readSeenMap(): Record<string, string> {
  return Object.fromEntries(Object.entries(readNotificationSeenState().last_seen_at).map(([id, timestamp]) => [
    id,
    new Date(timestamp).toISOString(),
  ]));
}

export function writeSeenMap(map: Record<string, string>): void {
  markNotificationsSeen(Object.entries(map).map(([id, timestamp]) => ({
    id,
    latestServerTimestampMs: timestamp,
  })));
}

/** Notifikasi dianggap belum dibaca saat `updatedAt` lebih baru dari cap seen. */
export function isNotificationUnread(
  notice: NotificationDocument,
  seen: Record<string, string>,
): boolean {
  const lastSeenAt = Object.fromEntries(Object.entries(seen).map(([id, timestamp]) => [
    id,
    notificationTimestampMs(timestamp),
  ]));
  return isSharedNotificationUnread(notice.id, notice.updatedAt, { version: 1, last_seen_at: lastSeenAt });
}

export function countUnreadNotifications(
  notices: NotificationDocument[],
  seen: Record<string, string>,
): number {
  return notices.filter((notice) => isNotificationUnread(notice, seen)).length;
}

/** Penanda "sudah dilihat" untuk daftar notifikasi tertentu. */
export function mergeSeenMap(
  seen: Record<string, string>,
  notices: NotificationDocument[],
): Record<string, string> {
  const next = { ...seen };
  for (const notice of notices) {
    if (notice.updatedAt) next[notice.id] = notice.updatedAt;
  }
  return next;
}

export function useNotificationPoller(options: NotificationPollerOptions): {
  notices: NotificationDocument[];
  unreadCount: number;
  seen: Record<string, string>;
  refresh: () => Promise<void>;
  markSeen: (notices?: NotificationDocument[]) => void;
} {
  const { load, intervalMs = DEFAULT_INTERVAL_MS, enabled = true } = options;
  const [notices, setNotices] = useState<NotificationDocument[]>([]);
  const [seen, setSeen] = useState<Record<string, string>>(() => readSeenMap());
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const refreshSeen = () => setSeen(readSeenMap());
    window.addEventListener(NOTIFICATIONS_SEEN_UPDATED_EVENT, refreshSeen);
    return () => window.removeEventListener(NOTIFICATIONS_SEEN_UPDATED_EVENT, refreshSeen);
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const next = await loadRef.current();
      setNotices(Array.isArray(next) ? next : []);
    } catch {
      // Jaringan putus: biarkan dokumen terakhir supaya titik merah tetap tampil.
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), intervalMs);
    const onWake = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void refresh();
    };
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [enabled, intervalMs, refresh]);

  const markSeen = useCallback(
    (target?: NotificationDocument[]) => {
      const current = readSeenMap();
      const next = mergeSeenMap(current, target ?? notices);
      writeSeenMap(next);
      setSeen(next);
    },
    [notices],
  );

  return {
    notices,
    unreadCount: countUnreadNotifications(notices, seen),
    seen,
    refresh,
    markSeen,
  };
}
