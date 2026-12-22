/**
 * Local cache for the receipt logo (data URL in localStorage).
 *
 * The logo is normally a remote URL (or a base64 data URL). On a slow/offline network the
 * browser `<img>` load can hang for seconds or fail entirely, which used to stall or drop
 * the logo in WYSIWYG ("Mode Presisi") printing. While online we convert the logo to a
 * data URL once and persist it here, so offline prints resolve it instantly; when no
 * cached logo is available offline the caller skips the logo and still prints the receipt.
 */

export const RECEIPT_LOGO_CACHE_PREFIX = "kebabschoicepos_receipt_logo_";
const RECEIPT_LOGO_INDEX_KEY = "kebabschoicepos_receipt_logo_index";
const MAX_CACHED_LOGO_ENTRIES = 3;
const MAX_CACHED_LOGO_DATA_URL_CHARS = 600_000;
export const RECEIPT_LOGO_LOAD_TIMEOUT_MS = 1500;

export function isReceiptLogoOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch {}
  try {
    if (typeof window !== "undefined" && (window as any).localStorage) {
      return (window as any).localStorage as Storage;
    }
  } catch {}
  return null;
}

export function normalizeReceiptLogoUrl(logoUrl: unknown): string | null {
  if (!logoUrl || typeof logoUrl !== "string") return null;
  const trimmed = logoUrl.trim();
  if (
    !trimmed ||
    trimmed === "null" ||
    trimmed === "undefined" ||
    trimmed.startsWith("[object")
  ) {
    return null;
  }
  return trimmed;
}

function hashLogoUrl(url: string): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) {
    hash = ((hash << 5) + hash + url.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
}

export function getReceiptLogoCacheKey(logoUrl: string): string {
  return `${RECEIPT_LOGO_CACHE_PREFIX}${hashLogoUrl(logoUrl)}`;
}

function readIndex(storage: Storage): string[] {
  try {
    const raw = storage.getItem(RECEIPT_LOGO_INDEX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((k) => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function writeIndex(storage: Storage, keys: string[]): void {
  try {
    storage.setItem(RECEIPT_LOGO_INDEX_KEY, JSON.stringify(keys));
  } catch {}
}

export function getCachedReceiptLogo(logoUrl: string): string | null {
  const normalized = normalizeReceiptLogoUrl(logoUrl);
  if (!normalized) return null;
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(getReceiptLogoCacheKey(normalized));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.url === normalized &&
      typeof parsed.dataUrl === "string" &&
      parsed.dataUrl.startsWith("data:")
    ) {
      return parsed.dataUrl;
    }
  } catch {
    // corrupt entry — ignore
  }
  return null;
}

export function saveReceiptLogoToCache(logoUrl: string, dataUrl: string): boolean {
  const normalized = normalizeReceiptLogoUrl(logoUrl);
  if (!normalized) return false;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) return false;
  if (dataUrl.length > MAX_CACHED_LOGO_DATA_URL_CHARS) return false;
  const storage = getStorage();
  if (!storage) return false;

  const key = getReceiptLogoCacheKey(normalized);
  const existingIndex = readIndex(storage).filter((k) => k !== key && k !== null);
  const nextIndex = [key, ...existingIndex].slice(0, MAX_CACHED_LOGO_ENTRIES);
  const evicted = existingIndex.slice(MAX_CACHED_LOGO_ENTRIES - 1);

  const writeEntry = () => {
    storage.setItem(
      key,
      JSON.stringify({ url: normalized, dataUrl, updatedAt: new Date().toISOString() }),
    );
    writeIndex(storage, nextIndex);
    for (const oldKey of evicted) {
      try {
        storage.removeItem(oldKey);
      } catch {}
    }
  };

  try {
    writeEntry();
    return true;
  } catch (err) {
    // Quota exceeded: drop every cached logo then retry once.
    try {
      for (const oldKey of readIndex(storage)) storage.removeItem(oldKey);
      storage.removeItem(RECEIPT_LOGO_INDEX_KEY);
      writeEntry();
      return true;
    } catch (retryErr) {
      console.warn("[receipt-logo-cache] Failed to cache receipt logo:", err || retryErr);
      return false;
    }
  }
}

function isLocalLogoUrl(url: string): boolean {
  if (url.startsWith("data:") || url.startsWith("blob:")) return true;
  if (url.startsWith("/") || url.startsWith("./") || url.startsWith("../")) return true;
  try {
    if (
      typeof window !== "undefined" &&
      (window as any).location?.origin &&
      url.startsWith(String((window as any).location.origin))
    ) {
      return true;
    }
  } catch {}
  return false;
}

function loadBrowserImage(src: string, timeoutMs: number): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      typeof Image === "undefined"
    ) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      const img = new Image();
      if (!src.startsWith("data:") && !src.startsWith("blob:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => finish(img);
      img.onerror = () => finish(null);
      img.src = src;
    } catch {
      finish(null);
    }
  });
}

async function convertImageToDataUrl(url: string, timeoutMs: number): Promise<string | null> {
  const img = await loadBrowserImage(url, timeoutMs);
  if (!img) return null;
  const naturalWidth = img.naturalWidth || img.width || 0;
  const naturalHeight = img.naturalHeight || img.height || 0;
  if (!naturalWidth || !naturalHeight) {
    return url.startsWith("data:") ? url : null;
  }
  try {
    const maxDim = 480;
    const scale = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  } catch (err) {
    console.warn("[receipt-logo-cache] Failed to convert logo to data URL:", err);
    return null;
  }
}

/**
 * Resolve a receipt logo URL to a locally usable data URL.
 *
 * - data: URL -> returned as-is (already local).
 * - Cached logo -> returned immediately (no network wait).
 * - Offline + remote URL without cache -> null (caller skips the logo, print continues).
 * - Online -> loads the image (bounded by timeoutMs), converts to a data URL and caches it.
 */
export async function ensureReceiptLogoDataUrl(
  logoUrl: unknown,
  timeoutMs: number = RECEIPT_LOGO_LOAD_TIMEOUT_MS,
): Promise<string | null> {
  const normalized = normalizeReceiptLogoUrl(logoUrl);
  if (!normalized) return null;
  if (normalized.startsWith("data:")) return normalized;

  const cached = getCachedReceiptLogo(normalized);
  if (cached) return cached;

  if (isReceiptLogoOffline() && !isLocalLogoUrl(normalized)) {
    // Offline and not cached: skip the logo cleanly instead of waiting on a dead request.
    return null;
  }

  const safeMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : RECEIPT_LOGO_LOAD_TIMEOUT_MS;
  const dataUrl = await convertImageToDataUrl(normalized, safeMs);
  if (dataUrl && dataUrl.startsWith("data:")) {
    saveReceiptLogoToCache(normalized, dataUrl);
    return dataUrl;
  }
  return null;
}

/** Fire-and-forget cache warm-up used while online sync runs. */
export function prefetchReceiptLogo(logoUrl: unknown): void {
  const normalized = normalizeReceiptLogoUrl(logoUrl);
  if (!normalized || normalized.startsWith("data:")) return;
  if (isReceiptLogoOffline()) return;
  if (getCachedReceiptLogo(normalized)) return;
  void ensureReceiptLogoDataUrl(normalized, RECEIPT_LOGO_LOAD_TIMEOUT_MS).catch(() => null);
}

export function clearReceiptLogoCacheForTesting(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    for (const key of readIndex(storage)) storage.removeItem(key);
    storage.removeItem(RECEIPT_LOGO_INDEX_KEY);
  } catch {}
}
