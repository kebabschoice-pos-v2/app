/**
 * Cache Stale-While-Revalidate (memory + localStorage) untuk data master POS.
 *
 * Membuat layar seperti /pos/inventory tampil instan dari cache lokal lalu
 * menyegarkan di latar belakang tanpa menembak Supabase pada setiap navigasi.
 */

import { MASTER_DATA_CACHE_TTL_MS } from "@/lib/egress-budget";

const STORAGE_PREFIX = "kebabschoicepos_pqc_v1:";
const memory = new Map<string, { value: unknown; expiresAt: number }>();

export { MASTER_DATA_CACHE_TTL_MS };

type CacheEnvelope<T> = { v: T; exp: number };

function readMemory<T>(key: string): T | undefined {
  const hit = memory.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    memory.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function writeMemory<T>(key: string, value: T, ttlMs: number): void {
  memory.set(key, { value, expiresAt: Date.now() + Math.max(0, ttlMs) });
}

export function readPersistentQueryCache<T>(key: string): T | undefined {
  const mem = readMemory<T>(key);
  if (mem !== undefined) return mem;
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    if (!parsed || parsed.exp <= Date.now()) {
      localStorage.removeItem(STORAGE_PREFIX + key);
      return undefined;
    }
    writeMemory(key, parsed.v, parsed.exp - Date.now());
    return parsed.v;
  } catch {
    return undefined;
  }
}

export function writePersistentQueryCache<T>(key: string, value: T, ttlMs: number): void {
  writeMemory(key, value, ttlMs);
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      STORAGE_PREFIX + key,
      JSON.stringify({ v: value, exp: Date.now() + Math.max(0, ttlMs) }),
    );
  } catch {
    // Quota penuh: memory cache tetap dipakai untuk sesi ini.
  }
}

export function invalidatePersistentQueryCache(prefix: string): void {
  for (const key of Array.from(memory.keys())) {
    if (key === prefix || key.startsWith(prefix)) memory.delete(key);
  }
  if (typeof window === "undefined") return;
  const fullPrefix = STORAGE_PREFIX + prefix;
  for (let i = localStorage.length - 1; i >= 0; i -= 1) {
    const storageKey = localStorage.key(i);
    if (storageKey && storageKey.startsWith(fullPrefix)) {
      localStorage.removeItem(storageKey);
    }
  }
}

export type SwrLoadResult<T> = { value: T; fromCache: boolean };

/**
 * Kembalikan cache segera bila ada; selalu revalidate di latar belakang.
 */
export async function loadWithPersistentSwr<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
): Promise<SwrLoadResult<T>> {
  const cached = readPersistentQueryCache<T>(key);
  if (cached !== undefined) {
    void load()
      .then((fresh) => writePersistentQueryCache(key, fresh, ttlMs))
      .catch(() => undefined);
    return { value: cached, fromCache: true };
  }
  const value = await load();
  writePersistentQueryCache(key, value, ttlMs);
  return { value, fromCache: false };
}