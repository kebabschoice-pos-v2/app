/**
 * Offline-first receipt settings resolver for printing.
 *
 * Rules (v2.0.120):
 * - Offline (`navigator.onLine === false`): return the local cache in 0 ms — never call fetch.
 * - Online: refresh receipt_settings from the server, but NEVER block printing more than
 *   `RECEIPT_PRINT_SETTINGS_TIMEOUT_MS` (1500 ms). A slow / failed / timed-out request
 *   silently falls back to the local cache so the receipt still prints.
 *
 * Kept dependency-free (only the local cache module) so it can be unit-tested in Node.
 */

import {
  getActiveReceiptSettings,
  type ReceiptSettings,
} from "./receipt-settings-cache.ts";

/** Strict upper bound (ms) for refreshing receipt settings right before printing. */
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
  /** Server refresh (loadActiveReceiptSettings). Never awaited beyond timeoutMs. */
  refresh?: () => Promise<ReceiptSettings | null | undefined>;
  /** Override for tests; defaults to RECEIPT_PRINT_SETTINGS_TIMEOUT_MS. */
  timeoutMs?: number;
}

export async function resolveReceiptSettingsForPrint(
  options: ResolveReceiptSettingsForPrintOptions = {},
): Promise<ReceiptSettings> {
  const cached =
    options.cachedSettings ||
    getActiveReceiptSettings(options.businessId, options.outletId);

  // Offline: instant local cache, no server wait and no fetch at all.
  if (isReceiptPrintOffline()) {
    return cached;
  }

  const refresh = options.refresh;
  if (!refresh) {
    return cached;
  }

  const requestedTimeout = Number(options.timeoutMs);
  const timeoutMs =
    Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? requestedTimeout
      : RECEIPT_PRINT_SETTINGS_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;

  // Always attach a catch so a late rejection after the timeout never becomes unhandled.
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
        `[receipt-print-settings] refresh timed out after ${timeoutMs}ms; using local cache`,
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
