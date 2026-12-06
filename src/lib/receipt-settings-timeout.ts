/**
 * Receipt settings are secondary data for Dashboard/Orders revenue. The live
 * `/api/receipt-settings` endpoint has stalled for ~8.6s, which used to hold `loadSnapshot`
 * (and therefore the Dashboard revenue pipeline) at an empty snapshot (Rp 0).
 *
 * `settleWithTimeout` bounds that wait: the caller gets the local cache fallback as soon as
 * the deadline passes, while the underlying request keeps running and refreshes the cache
 * for the next render.
 */

export const RECEIPT_SETTINGS_LOAD_TIMEOUT_MS = 1500;

export function settleWithTimeout<T>(
  promise: PromiseLike<T> | Promise<T>,
  ms: number,
  fallback: T,
  label = "receipt-settings",
): Promise<T> {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : RECEIPT_SETTINGS_LOAD_TIMEOUT_MS;
  return new Promise<T>((resolve) => {
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      console.warn(`[${label}] timed out after ${safeMs}ms; using local cache fallback`);
      settled = true;
      resolve(fallback);
    }, safeMs);

    Promise.resolve(promise)
      .then((value) => {
        clearTimeout(timer);
        finish(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        console.warn(`[${label}] background fetch failed; using local cache fallback:`, err);
        finish(fallback);
      });
  });
}
