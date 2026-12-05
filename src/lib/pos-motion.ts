export const REDUCE_MOTION_STORAGE_KEY = "kebabschoicepos_reduce_motion";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface MotionRootLike {
  classList: { toggle(name: string, force?: boolean): void };
  setAttribute(name: string, value: string): void;
}

function getStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getRoot(root?: MotionRootLike | null): MotionRootLike | null {
  if (root !== undefined) return root;
  if (typeof document === "undefined") return null;
  return document.documentElement;
}

export function getReduceMotionPreference(storage?: StorageLike): boolean {
  try {
    return getStorage(storage)?.getItem(REDUCE_MOTION_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function applyReduceMotionPreference(enabled: boolean, root?: MotionRootLike | null): void {
  const target = getRoot(root);
  target?.classList.toggle("reduce-motion", enabled);
  target?.setAttribute("data-reduce-motion", String(enabled));
}

export function setReduceMotionPreference(
  enabled: boolean,
  storage?: StorageLike,
  root?: MotionRootLike | null,
): void {
  try {
    getStorage(storage)?.setItem(REDUCE_MOTION_STORAGE_KEY, String(enabled));
  } catch {
    // Motion preferences are optional and should not interrupt POS actions.
  }
  applyReduceMotionPreference(enabled, root);
}

export function initializeReduceMotionPreference(): void {
  applyReduceMotionPreference(getReduceMotionPreference());
}