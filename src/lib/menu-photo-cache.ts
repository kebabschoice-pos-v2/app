/**
 * Offline-friendly cache for menu product images (IndexedDB blobs + in-memory URL map).
 */

import { openOfflineDatabase } from "@/services/offline-sync.service";

const STORE = "menu_photo_cache";
const MAX_ENTRIES = 120;

const objectUrlByRemote = new Map<string, string>();

export function normalizeMenuPhotoUrl(url: unknown): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("[object")) return null;
  return trimmed;
}

export async function getCachedMenuPhotoObjectUrl(remoteUrl: string): Promise<string | null> {
  const normalized = normalizeMenuPhotoUrl(remoteUrl);
  if (!normalized) return null;
  if (normalized.startsWith("data:") || normalized.startsWith("blob:")) return normalized;
  const memo = objectUrlByRemote.get(normalized);
  if (memo) return memo;

  const db = await openOfflineDatabase();
  if (!db || !db.objectStoreNames.contains(STORE)) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const store = tx.objectStore(STORE);
      const req = store.get(normalized);
      req.onsuccess = () => {
        const row = req.result as { blob?: Blob } | undefined;
        if (row?.blob) {
          const objUrl = URL.createObjectURL(row.blob);
          objectUrlByRemote.set(normalized, objUrl);
          resolve(objUrl);
          return;
        }
        resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function pruneOldEntries(db: IDBDatabase): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const all = store.getAll();
      all.onsuccess = () => {
        const rows = (all.result || []) as Array<{ url: string; cached_at?: string }>;
        if (rows.length <= MAX_ENTRIES) {
          resolve();
          return;
        }
        const sorted = [...rows].sort((a, b) =>
          String(a.cached_at || "").localeCompare(String(b.cached_at || "")),
        );
        const drop = sorted.slice(0, rows.length - MAX_ENTRIES);
        for (const row of drop) {
          try {
            store.delete(row.url);
          } catch {
            // ignore
          }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      };
      all.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function prefetchMenuPhoto(remoteUrl: unknown): Promise<void> {
  const normalized = normalizeMenuPhotoUrl(remoteUrl);
  if (!normalized) return;
  if (normalized.startsWith("data:")) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  if (objectUrlByRemote.has(normalized)) return;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch(normalized, { signal: controller.signal, mode: "cors" });
    window.clearTimeout(timer);
    if (!res.ok) return;
    const blob = await res.blob();
    if (!blob || blob.size <= 0) return;

    const db = await openOfflineDatabase();
    if (!db || !db.objectStoreNames.contains(STORE)) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put({
          url: normalized,
          blob,
          cached_at: new Date().toISOString(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });

    await pruneOldEntries(db);
    const objUrl = URL.createObjectURL(blob);
    objectUrlByRemote.set(normalized, objUrl);
  } catch {
    // Network / CORS — placeholder will show offline
  }
}

export function prefetchMenuPhotosFromProducts(
  products: Array<{ image_url?: string | null; photo_url?: string | null; image?: string | null }>,
): void {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const seen = new Set<string>();
  for (const product of products) {
    for (const raw of [product.image_url, product.photo_url, product.image]) {
      const url = normalizeMenuPhotoUrl(raw);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      void prefetchMenuPhoto(url);
    }
  }
}

export function menuPhotoPlaceholderLabel(name?: string | null): string {
  const clean = String(name || "Menu").trim();
  if (!clean) return "M";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] || ""}${parts[1]![0] || ""}`.toUpperCase();
}