import { useCallback, useEffect, useRef, useState } from "react";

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
  /** Kunci localStorage dokumen "sudah dilihat"; null = jangan simpan. */
  seenStorageKey: string | null;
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

export function readSeenMap(storageKey: string | null): Record<string, string> {
  if (!storageKey || typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function writeSeenMap(storageKey: string | null, map: Record<string, string>): void {
  if (!storageKey || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // Penyimpanan penuh / diblokir: titik merah tetap jalan di memori sesi ini.
  }
}

/** Notifikasi dianggap belum dibaca saat `updatedAt` lebih baru dari cap seen. */
export function isNotificationUnread(
  notice: NotificationDocument,
  seen: Record<string, string>,
): boolean {
  const changedAt = new Date(notice.updatedAt).getTime();
  if (!Number.isFinite(changedAt)) return false;
  const seenAt = new Date(seen[notice.id] || 0).getTime();
  return changedAt > (Number.isFinite(seenAt) ? seenAt : 0);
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
  const { seenStorageKey, load, intervalMs = DEFAULT_INTERVAL_MS, enabled = true } = options;
  const [notices, setNotices] = useState<NotificationDocument[]>([]);
  const [seen, setSeen] = useState<Record<string, string>>(() => readSeenMap(seenStorageKey));
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    setSeen(readSeenMap(seenStorageKey));
  }, [seenStorageKey]);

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
      const current = readSeenMap(seenStorageKey);
      const next = mergeSeenMap(current, target ?? notices);
      writeSeenMap(seenStorageKey, next);
      setSeen(next);
    },
    [notices, seenStorageKey],
  );

  return {
    notices,
    unreadCount: countUnreadNotifications(notices, seen),
    seen,
    refresh,
    markSeen,
  };
}
