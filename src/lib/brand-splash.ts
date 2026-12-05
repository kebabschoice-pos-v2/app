export const BRAND_SPLASH_SESSION_KEY = "kebabschoice_brand_splash_seen";
export const BRAND_SPLASH_PREVIEW_EVENT = "kebabschoice:preview-brand-splash";

export interface BrandSplashSessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface ShouldShowBrandSplashOptions {
  reduceMotion?: boolean;
  prefersReducedMotion?: boolean;
  storage?: BrandSplashSessionStorage;
}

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

export function shouldShowBrandSplash(options: ShouldShowBrandSplashOptions = {}): boolean {
  if (options.reduceMotion || options.prefersReducedMotion) return false;

  const storage = getSessionStorage(options.storage);
  if (!storage) return !completedInMemory;

  try {
    return storage.getItem(BRAND_SPLASH_SESSION_KEY) !== "true";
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