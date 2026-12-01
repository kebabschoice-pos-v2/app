import type { User } from "@supabase/supabase-js";
import { supabase } from "./client";

export interface EffectiveSession {
  user: User;
  source: "supabase" | "offline_local";
}

interface StoredSupabaseSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: User;
}

let cachedAuthUser: User | null = null;
let cachedAt = 0;
let listenerRegistered = false;
let loginVerificationInProgress = false;
const AUTH_CACHE_TTL_MS = 30_000;

/**
 * Menandai bahwa proses verifikasi kredensial + role sedang berlangsung di formulir login,
 * agar listener `SIGNED_IN` atau `beforeLoad` tidak langsung memindahkan halaman sebelum
 * pengecekan role selesai (mencegah akun Owner lolos ke `/pos` saat submit di `/login/pos`).
 */
export function setLoginVerificationInProgress(active: boolean): void {
  loginVerificationInProgress = active;
}

export function isLoginVerificationInProgress(): boolean {
  return loginVerificationInProgress;
}

function isOfflineRuntime(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function isRetryableNetworkAuthError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { name?: string; message?: string; status?: number };
  if (anyErr.name === "AuthRetryableFetchError") return true;
  if (typeof anyErr.status === "number" && anyErr.status > 0) {
    // HTTP 400/401/403 dari server Supabase berarti token benar-benar ditolak/kadaluarsa, bukan offline
    return false;
  }
  const msg = String(anyErr.message || "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("err_internet_disconnected") ||
    msg.includes("offline") ||
    msg.includes("timeout")
  );
}

/**
 * Membaca sesi token Supabase yang benar-benar utuh dan sah dari localStorage.
 * Wajib memiliki access_token, refresh_token, expires_at, dan user.id (selaras dengan
 * GoTrueClient._isValidSession), sehingga sisa snapshot/outlet/role basi tanpa token auth
 * TIDAK PERNAH dianggap sebagai sesi login aktif.
 */
function readValidStoredSupabaseSession(): StoredSupabaseSession | null {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          typeof parsed === "object" &&
          typeof parsed.access_token === "string" &&
          parsed.access_token.trim().length > 0 &&
          typeof parsed.refresh_token === "string" &&
          parsed.refresh_token.trim().length > 0 &&
          typeof parsed.expires_at === "number" &&
          Number.isFinite(parsed.expires_at) &&
          typeof parsed.user?.id === "string" &&
          parsed.user.id.trim().length > 0
        ) {
          return parsed as StoredSupabaseSession;
        }
      }
    }
  } catch {}
  return null;
}

function ensureAuthCacheListener() {
  if (listenerRegistered || typeof window === "undefined") return;
  listenerRegistered = true;
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      if (isOfflineRuntime() && readValidStoredSupabaseSession()) {
        return;
      }
      cachedAuthUser = null;
      cachedAt = 0;
    } else if (session?.user?.id) {
      cachedAuthUser = session.user;
      cachedAt = Date.now();
    }
  });
}

/**
 * Reset cache in-memory auth (dipakai saat logout eksplisit atau di unit test).
 */
export function clearAuthSessionCache(): void {
  cachedAuthUser = null;
  cachedAt = 0;
}

/**
 * Ekstrak user tersimpan dari token auth Supabase yang valid di localStorage
 * untuk mode offline atau saat jaringan ke server Supabase terputus.
 * TIDAK PERNAH mengembalikan user semu dari snapshot/outlet/role tanpa token auth valid.
 */
export function getOfflineSavedUser(): User | null {
  const stored = readValidStoredSupabaseSession();
  return stored ? stored.user : null;
}

/**
 * Mendeteksi secara sinkron apakah ada sesi kasir yang sah dan pasti diterima oleh `/pos`.
 * - Saat OFFLINE: true HANYA jika ada token auth Supabase utuh (`sb-*-auth-token`) dengan user.id.
 * - Saat ONLINE: true HANYA jika sudah tervalidasi di memori aktif ATAU token auth belum expired.
 * - TIDAK PERNAH mengembalikan true jika hanya ada sisa snapshot/role/outlet tanpa token auth.
 */
export function hasSavedCashierSession(): boolean {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return false;
  const stored = readValidStoredSupabaseSession();
  if (!stored) return false;

  if (isOfflineRuntime()) {
    return true;
  }

  if (cachedAuthUser && cachedAuthUser.id === stored.user.id && Date.now() - cachedAt < AUTH_CACHE_TTL_MS) {
    return true;
  }

  // Saat online, anggap sinkron-valid hanya jika access_token belum melewati waktu kadaluarsa
  return stored.expires_at * 1000 > Date.now() + 10_000;
}

/**
 * SINGLE SOURCE OF TRUTH penentu sesi efektif untuk seluruh route (`/`, `/login/pos`, `/pos`, `/auth`):
 * - Saat OFFLINE (`navigator.onLine === false`):
 *   Mengembalikan `{ user, source: "offline_local" }` HANYA jika terdapat token auth tersimpan yang sah.
 *   Jika kosong atau hanya sisa snapshot/outlet parsial -> `null`.
 * - Saat ONLINE:
 *   Mengembalikan `{ user, source: "supabase" }` HANYA jika `supabase.auth.getSession()` aktif & valid
 *   (atau fallback ke token lokal yang sah semata-mata jika koneksi internet putus / `AuthRetryableFetchError`).
 *   Jika belum login, sudah logout, atau token ditolak server -> `null`.
 */
export async function resolveEffectiveSession(): Promise<EffectiveSession | null> {
  if (typeof window === "undefined") {
    return null;
  }

  ensureAuthCacheListener();

  // 1. Fast-path OFFLINE: jangan panggil network, validasi dari token auth lokal yang utuh
  if (isOfflineRuntime()) {
    const offlineUser = getOfflineSavedUser();
    if (offlineUser) {
      cachedAuthUser = offlineUser;
      cachedAt = Date.now();
      return { user: offlineUser, source: "offline_local" };
    }
    cachedAuthUser = null;
    cachedAt = 0;
    return null;
  }

  // 2. Fast-path cache memori saat ONLINE (hanya jika token di storage masih ada)
  if (
    cachedAuthUser &&
    Date.now() - cachedAt < AUTH_CACHE_TTL_MS &&
    readValidStoredSupabaseSession() !== null
  ) {
    return { user: cachedAuthUser, source: "supabase" };
  }

  // 3. Validasi sesi aktif ke Supabase client (`getSession` me-refresh otomatis bila perlu)
  let networkFailed = false;
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionData?.session?.user?.id) {
      cachedAuthUser = sessionData.session.user;
      cachedAt = Date.now();
      return { user: sessionData.session.user, source: "supabase" };
    }
    if (sessionError && isRetryableNetworkAuthError(sessionError)) {
      networkFailed = true;
    }
  } catch (err) {
    if (isRetryableNetworkAuthError(err)) {
      networkFailed = true;
    }
  }

  // 4. Jika Wi-Fi nyala tetapi internet mati (network error saat refresh) & token lokal utuh masih ada:
  if (networkFailed || isOfflineRuntime()) {
    const savedOfflineUser = getOfflineSavedUser();
    if (savedOfflineUser) {
      cachedAuthUser = savedOfflineUser;
      cachedAt = Date.now();
      return { user: savedOfflineUser, source: "offline_local" };
    }
  }

  // 5. Tidak ada sesi valid -> kembalikan null secara konsisten di semua route
  cachedAuthUser = null;
  cachedAt = 0;
  return null;
}

/**
 * Kompatibilitas penuh untuk seluruh pemanggil `resolveAuthenticatedUser()` di route & service:
 * Mendelegasikan 100% ke `resolveEffectiveSession()` (Single Source of Truth).
 */
export async function resolveAuthenticatedUser(): Promise<User | null> {
  const effective = await resolveEffectiveSession();
  return effective?.user ?? null;
}
