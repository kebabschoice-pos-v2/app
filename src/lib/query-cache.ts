/**
 * Cache in-memory dengan TTL untuk lookup yang dipanggil sangat sering
 * (outlet aktif, nama cabang, settings outlet).
 *
 * Kenapa perlu: setiap tick poller memanggil `resolveActiveStaffOutlet()` dan
 * lookup nama cabang. Tanpa cache, tiga poller × 20 detik = ratusan query
 * `outlets` per jam per tablet, dan setiap baris `outlets` membawa kolom
 * `settings` (JSON besar). Cache ini menghapus hampir semuanya.
 *
 * Aturan:
 *  - HANYA data referensi yang boleh di-cache (cabang, nama, settings).
 *  - Data transaksional (tiket, permintaan stok, order) TIDAK boleh di-cache
 *    di sini — titik merah/pesanan baru harus tetap terlihat.
 *  - Cache dibuang saat ada event perubahan yang relevan, dan saat sign-out.
 */

type CacheEntry<T> = { value: T; expiresAt: number };

const store = new Map<string, CacheEntry<unknown>>();

/** TTL default untuk lookup referensi (cabang, settings). */
export const REFERENCE_CACHE_TTL_MS = 5 * 60 * 1000;

/** TTL untuk hasil resolusi sesi perangkat (outlet aktif kasir). */
export const SESSION_CACHE_TTL_MS = 2 * 60 * 1000;

export function readCache<T>(key: string): T | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function writeCache<T>(key: string, value: T, ttlMs: number): T {
  store.set(key, { value, expiresAt: Date.now() + Math.max(0, ttlMs) });
  return value;
}

export function invalidateCache(keyOrPrefix: string): void {
  for (const key of Array.from(store.keys())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) store.delete(key);
  }
}

export function clearQueryCache(): void {
  store.clear();
}

/**
 * Bungkus loader async dengan cache TTL.
 *
 * Nilai `undefined`/`null` TIDAK di-cache secara default: kegagalan sesaat
 * tidak boleh membuat aplikasi menampilkan "tidak ada cabang" selama 5 menit.
 */
export async function cached<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  options: { cacheEmpty?: boolean } = {},
): Promise<T> {
  const hit = readCache<T>(key);
  if (hit !== undefined) return hit;
  const value = await load();
  const isEmpty = value === null || value === undefined || (Array.isArray(value) && value.length === 0);
  if (!isEmpty || options.cacheEmpty) writeCache(key, value, ttlMs);
  return value;
}

/**
 * Event yang membatalkan cache referensi. Didaftarkan sekali per dokumen.
 * Kalau salah satu event ini berkurang cakupannya, data cabang bisa basi.
 */
const REFERENCE_EVENTS = [
  "outlet:changed",
  "outlet:updated",
  "outlet:staff-updated",
  "business:updated",
  "settings:updated",
] as const;

let listenersAttached = false;

export function attachQueryCacheInvalidation(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;
  const bust = () => clearQueryCache();
  for (const name of REFERENCE_EVENTS) {
    window.addEventListener(name, bust);
  }
  window.addEventListener("auth:signed-out", bust);
}
