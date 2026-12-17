export const BRAND_SPLASH_SESSION_KEY = "kebabschoice_brand_splash_seen";

/** Logo sidebar putih asli — bentuk tidak diubah. */
export const BRAND_SPLASH_LOGO_SRC = "/logo-sidebar-white.png";

/**
 * Warna anchor Forest Noir — dipakai native Android windowBackground
 * (gradien penuh hanya di overlay web).
 */
export const BRAND_SPLASH_BACKGROUND = "#01420F";

/** Durasi total Forest Noir Luxury Opening (~3.35s termasuk fade keluar). */
export const BRAND_SPLASH_DURATION_MS = 3350;

/** Tap-to-skip diizinkan setelah fase mutiara selesai. */
export const BRAND_SPLASH_SKIP_AFTER_MS = 1200;

export interface BrandSplashSessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface ShouldShowBrandSplashOptions {
  reduceMotion?: boolean;
  prefersReducedMotion?: boolean;
  storage?: BrandSplashSessionStorage;
}

/**
 * Penanda in-memory: begitu splash dimulai, sesi ini dianggap sudah melihatnya.
 * Mencegah remount / pindah rute / re-render menampilkan splash dua kali walau
 * sessionStorage tidak tersedia (WebView data-cleared, private mode, dsb).
 */
let completedInMemory = false;

function getSessionStorage(storage?: BrandSplashSessionStorage): BrandSplashSessionStorage | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Ambil hak tampil splash SEKALI per sesi.
 *
 * Penanda ditulis saat splash DIMULAI (bukan saat selesai), sehingga:
 * - cold-launch menampilkan splash tepat satu kali,
 * - pindah rute / re-render / remount tidak pernah memicu animasi ulang,
 * - dua pemanggil bersamaan tidak bisa sama-sama menang.
 */
export function claimBrandSplash(options: ShouldShowBrandSplashOptions = {}): boolean {
  if (options.reduceMotion || options.prefersReducedMotion) return false;

  const storage = getSessionStorage(options.storage);
  if (storage) {
    try {
      if (storage.getItem(BRAND_SPLASH_SESSION_KEY) === "true") {
        completedInMemory = true;
        return false;
      }
      storage.setItem(BRAND_SPLASH_SESSION_KEY, "true");
      completedInMemory = true;
      return true;
    } catch {
      // Storage diblokir: jatuh ke penanda in-memory di bawah.
    }
  }

  if (completedInMemory) return false;
  completedInMemory = true;
  return true;
}

export function shouldShowBrandSplash(options: ShouldShowBrandSplashOptions = {}): boolean {
  if (options.reduceMotion || options.prefersReducedMotion) return false;

  const storage = getSessionStorage(options.storage);
  if (!storage) return !completedInMemory;

  try {
    if (storage.getItem(BRAND_SPLASH_SESSION_KEY) === "true") {
      completedInMemory = true;
      return false;
    }
    return true;
  } catch {
    return !completedInMemory;
  }
}

export function markBrandSplashComplete(storage?: BrandSplashSessionStorage): void {
  completedInMemory = true;
  try {
    getSessionStorage(storage)?.setItem(BRAND_SPLASH_SESSION_KEY, "true");
  } catch {
    // Splash completion must not interrupt POS actions when storage is unavailable.
  }
}
