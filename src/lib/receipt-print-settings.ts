/**
 * Offline-first receipt settings resolver for printing.
 *
 * Rules (v2.0.132):
 * - Offline: return local cache instantly — never call fetch.
 * - Online + persisted cache: return cache in 0 ms (stale-while-revalidate); refresh runs in background.
 * - Online + no cache: refresh from server with a hard upper bound (`RECEIPT_PRINT_SETTINGS_TIMEOUT_MS`).
 */

import {
  cacheReceiptSettingsLocally,
  getActiveReceiptSettings,
  hasPersistedReceiptSettingsCache,
  type ReceiptSettings,
} from "./receipt-settings-cache.ts";

/** Strict upper bound (ms) for the first receipt_settings fetch when no local cache exists. */
export const RECEIPT_PRINT_SETTINGS_TIMEOUT_MS = 1500;

/** True only when the browser explicitly reports it is offline. */
export function isReceiptPrintOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export interface ResolveReceiptSettingsForPrintOptions {
  businessId?: string | null;
  outletId?: string | null;
  /** Pre-resolved cache; when omitted the active cache is read synchronously. */
  cachedSettings?: ReceiptSettings | null;
  /** Server refresh (loadActiveReceiptSettings). Never awaited beyond timeoutMs when cache is empty. */
  refresh?: () => Promise<ReceiptSettings | null | undefined>;
  /** Override for tests; defaults to RECEIPT_PRINT_SETTINGS_TIMEOUT_MS. */
  timeoutMs?: number;
}

function scheduleReceiptSettingsRefresh(
  options: ResolveReceiptSettingsForPrintOptions,
  cached: ReceiptSettings,
): void {
  const refresh = options.refresh;
  if (!refresh) return;
  void Promise.resolve()
    .then(() => refresh())
    .then((fresh) => {
      if (!fresh) return;
      const biz =
        options.businessId ||
        fresh.business_id ||
        cached.business_id ||
        "default";
      const outlet =
        options.outletId !== undefined ? options.outletId : fresh.outlet_id ?? cached.outlet_id ?? null;
      cacheReceiptSettingsLocally(biz, outlet, fresh);
    })
    .catch((err) => {
      console.warn("[receipt-print-settings] background refresh failed; cache unchanged:", err);
    });
}

export async function resolveReceiptSettingsForPrint(
  options: ResolveReceiptSettingsForPrintOptions = {},
): Promise<ReceiptSettings> {
  const cached =
    options.cachedSettings ||
    getActiveReceiptSettings(options.businessId, options.outletId);

  if (isReceiptPrintOffline() || !options.refresh) {
    return cached;
  }

  const hasPersistedCache =
    options.cachedSettings != null ||
    hasPersistedReceiptSettingsCache(options.businessId, options.outletId);

  // Cache-first: never block the print job on Supabase when we already have settings locally.
  if (hasPersistedCache) {
    scheduleReceiptSettingsRefresh(options, cached);
    return cached;
  }

  const refresh = options.refresh;
  const requestedTimeout = Number(options.timeoutMs);
  const timeoutMs =
    Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? requestedTimeout
      : RECEIPT_PRINT_SETTINGS_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;

  const refreshPromise: Promise<ReceiptSettings> = Promise.resolve()
    .then(() => refresh())
    .then((fresh) => (fresh ? fresh : cached))
    .catch((err) => {
      console.warn("[receipt-print-settings] refresh failed; using local cache:", err);
      return cached;
    });

  const timeoutPromise = new Promise<ReceiptSettings>((resolve) => {
    timer = setTimeout(() => {
      console.warn(
        `[receipt-print-settings] refresh timed out after ${timeoutMs}ms; using defaults/cache`,
      );
      resolve(cached);
    }, timeoutMs);
  });

  try {
    return await Promise.race([refreshPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}