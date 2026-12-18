/**
 * Mencegah burst `loadSnapshot()` dari Realtime + event DOM yang memicu
 * puluhan query berat (products + image_url, customers tanpa limit, dll.) dalam
 * hitungan detik.
 */

export const SNAPSHOT_REVALIDATE_DEBOUNCE_MS = 2_000;

export type SnapshotRevalidator = {
  /** Gabungkan banyak event menjadi satu refresh penuh. */
  scheduleFull: () => void;
  /** Gabungkan event order menjadi refresh ringan (tanpa produk/inventori). */
  scheduleOrdersLight: () => void;
  /** Refresh penuh sekarang (login / online kembali). */
  runFullNow: () => Promise<void>;
};

export function createSnapshotRevalidator(
  runFull: () => Promise<void>,
  minGapMs: number,
  runOrdersLight?: () => Promise<void>,
  ordersMinGapMs: number = minGapMs,
): SnapshotRevalidator {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let ordersDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFullAt = 0;
  let lastOrdersLightAt = 0;
  let inFlight: Promise<void> | null = null;
  let ordersInFlight: Promise<void> | null = null;

  const invokeFull = async (force: boolean) => {
    const now = Date.now();
    if (!force && lastFullAt > 0 && now - lastFullAt < minGapMs) return;
    if (inFlight) return inFlight;
    lastFullAt = now;
    inFlight = Promise.resolve(runFull()).finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  const invokeOrdersLight = async (force: boolean) => {
    if (!runOrdersLight) return;
    const now = Date.now();
    if (!force && lastOrdersLightAt > 0 && now - lastOrdersLightAt < ordersMinGapMs) return;
    if (ordersInFlight) return ordersInFlight;
    lastOrdersLightAt = now;
    ordersInFlight = Promise.resolve(runOrdersLight()).finally(() => {
      ordersInFlight = null;
    });
    return ordersInFlight;
  };

  return {
    scheduleFull() {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void invokeFull(false);
      }, SNAPSHOT_REVALIDATE_DEBOUNCE_MS);
    },
    scheduleOrdersLight() {
      if (!runOrdersLight) return;
      if (ordersDebounceTimer) clearTimeout(ordersDebounceTimer);
      ordersDebounceTimer = setTimeout(() => {
        ordersDebounceTimer = null;
        void invokeOrdersLight(false);
      }, SNAPSHOT_REVALIDATE_DEBOUNCE_MS);
    },
    runFullNow() {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      return invokeFull(true);
    },
  };
}