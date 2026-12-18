/**
 * Anggaran Egress Supabase (rilis 2.0.48).
 *
 * Free Tier pernah tertembus 10 GB dari kuota 5 GB walau hanya 3 pengguna dan
 * database 50 MB. Penyebabnya bukan ukuran data, tapi FREKUENSI: poller 18-20
 * detik yang menarik `select('*')` (termasuk foto base64) berjalan terus walau
 * layar mati, dan listener focus/visibility memicu burst query setiap kali
 * pengguna berpindah tab.
 *
 * Modul ini adalah satu-satunya sumber aturan poller:
 *  - `notifications`  : 60 detik (FCM Push sudah menangani real-time),
 *  - `dashboard`      : 60 detik,
 *  - `kds`            : 10 detik (dibutuhkan dapur, payload sudah dikecilkan),
 *  - `wake`           : minimal 15 detik jeda untuk focus/visibility/online.
 *
 * Aturan ini diuji oleh `scripts/test-integration.mjs` supaya tidak ada poller
 * baru yang diam-diam kembali ke 18 detik / select('*').
 */

/** Interval poller notifikasi (titik merah + suara) di POS & HQ. */
export const NOTIFICATION_POLL_INTERVAL_MS = 60_000;

/** Interval refresh daftar/ringkasan dashboard (stok, tiket, shift). */
export const LIST_REFRESH_INTERVAL_MS = 60_000;

/** Interval KDS layar dapur — sengaja cepat, tapi query-nya sudah ramping. */
export const KDS_POLL_INTERVAL_MS = 10_000;

/**
 * Interval fallback status QRIS.
 *
 * Realtime Supabase yang menangani status pembayaran; poller ini hanya jaring
 * pengaman saat channel terputus, jadi 10 detik sudah lebih dari cukup.
 */
export const QRIS_FALLBACK_POLL_INTERVAL_MS = 10_000;

/** Interval total penjualan shift kas yang sedang terbuka. */
export const SHIFT_SALES_POLL_INTERVAL_MS = 30_000;

/** Jeda minimum antar-refresh yang dipicu focus / visibility / online. */
export const WAKE_THROTTLE_MS = 15_000;

/** Batas baris untuk query poller notifikasi. */
export const NOTIFICATION_POLL_LIMIT = 30;

/**
 * Jendela tanggal default untuk query daftar berat (laporan, absensi).
 * Tidak ada query riwayat yang boleh menarik seluruh umur bisnis.
 */
export const DEFAULT_HISTORY_WINDOW_DAYS = 31;

/** Default periode laporan performa / alokasi dana (bukan seumur hidup). */
export const ANALYTICS_DEFAULT_DATE_RANGE = "last_30_days" as const;

/** Default filter Dashboard HQ (hindari fetch order tanpa batas saat buka). */
export const DASHBOARD_DEFAULT_DATE_RANGE = "today" as const;

/** Batas aman saat pengguna memilih "Semua" / rentang panjang (rolling WIB). */
export const UNBOUNDED_REPORT_MAX_DAYS = 90;

/** Batas baris server-side untuk preset "all" / custom lebar (anti puluhan MB sekali klik). */
export const UNBOUNDED_REPORT_MAX_ROWS = 10_000;

/** Segarkan snapshot dari Realtime `sales_orders` tanpa `loadSnapshot()` penuh. */
export const SNAPSHOT_ORDERS_REALTIME_LIMIT = 100;

/** TTL cache master (produk, stok, outlet) — stale-while-revalidate di tablet. */
export const MASTER_DATA_CACHE_TTL_MS = 3 * 60 * 1000;

/** Jeda minimum antar `loadSnapshot()` penuh saat Realtime/event DOM burst. */
export const SNAPSHOT_REVALIDATE_MIN_MS = 12_000;

/** Query tidak boleh jalan saat aplikasi di background / layar mati. */
export function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export type WakeThrottle = {
  /** true bila boleh refresh sekarang (tidak hidden & sudah lewat jeda). */
  shouldRun: (now?: number) => boolean;
  /** Tandai refresh berjalan tanpa memeriksa apa pun. */
  mark: (now?: number) => void;
};

/**
 * Throttle untuk listener `focus` / `visibilitychange` / `online`.
 *
 * Throttle di-key per pemanggil (satu instance per efek), sehingga tiga poller
 * berbeda tidak saling memblokir, tetapi pindah tab berulang-ulang tidak
 * menghasilkan burst query.
 */
export function createWakeThrottle(minGapMs: number = WAKE_THROTTLE_MS): WakeThrottle {
  let lastRunAt = 0;
  return {
    shouldRun(now = Date.now()) {
      if (isDocumentHidden()) return false;
      if (lastRunAt !== 0 && now - lastRunAt < minGapMs) return false;
      lastRunAt = now;
      return true;
    },
    mark(now = Date.now()) {
      lastRunAt = now;
    },
  };
}

/** ISO date (YYYY-MM-DD) `daysAgo` hari lalu, dihitung dari `now`. */
export function isoDaysAgo(daysAgo: number, now: Date = new Date()): string {
  const date = new Date(now.getTime() - Math.max(0, daysAgo) * 24 * 60 * 60 * 1000);
  return date.toISOString();
}
