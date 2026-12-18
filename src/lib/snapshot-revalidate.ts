/**
 * Mencegah burst `loadSnapshot()` dari Realtime + event DOM yang memicu
 * puluhan query berat (products + image_url, customers tanpa limit, dll.) dalam
 * hitungan detik.
 */

export const SNAPSHOT_REVALIDATE_DEBOUNCE_MS = 2_000;

export type SnapshotRevalidator = {
  /** Gabungkan banyak event menjadi satu refresh penuh. */
  scheduleFull: () => void;
  /** Refresh penuh sekarang (login / online kembali). */
  runFullNow: () => Promise<void>;
};

export function createSnapshotRevalidator(
  runFull: () => Promise<void>,
  minGapMs: number,
): SnapshotRevalidator {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFullAt = 0;
  let inFlight: Promise<void> | null = null;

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

  return {
    scheduleFull() {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void invokeFull(false);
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