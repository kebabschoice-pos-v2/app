import type { User } from "@supabase/supabase-js";
import { reportNetworkFailure, reportNetworkSuccess } from "@/services/offline-sync.service";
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
let explicitSignOutInProgress = false;
let connectivityListenersRegistered = false;
let authNetworkDegraded = false;
const AUTH_CACHE_TTL_MS = 30_000;
const AUTH_NETWORK_DEGRADED_TTL_MS = 45_000;
let authNetworkDegradedUntil = 0;
const VERIFIED_CASHIER_SESSION_KEY = "kebabschoicepos_verified_cashier_session_v1";
const SB_AUTH_BACKUP_KEY = "kebabschoicepos_sb_auth_backup_v1";

/** Dipanggil tepat sebelum `supabase.auth.signOut()` dari UI logout agar event SIGNED_OUT tidak di-restore. */
export function markExplicitSignOutInProgress(active: boolean): void {
  explicitSignOutInProgress = active;
}

export function isExplicitSignOutInProgress(): boolean {
  return explicitSignOutInProgress;
}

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

function isAuthNetworkDegraded(): boolean {
  if (isOfflineRuntime()) return true;
  return authNetworkDegraded && Date.now() < authNetworkDegradedUntil;
}

export function noteAuthNetworkFailure(err?: unknown): void {
  if (!isRetryableNetworkAuthError(err)) return;
  authNetworkDegraded = true;
  authNetworkDegradedUntil = Date.now() + AUTH_NETWORK_DEGRADED_TTL_MS;
  reportNetworkFailure(err);
}

function noteAuthNetworkSuccess(): void {
  authNetworkDegraded = false;
  authNetworkDegradedUntil = 0;
  reportNetworkSuccess();
}

/** Wi‑Fi aktif tetapi internet/auth server tidak terjangkau, atau browser melaporkan offline. */
export function isAuthSessionRetentionActive(): boolean {
  return isAuthNetworkDegraded() || isOfflineRuntime();
}

/** Supabase Auth dapat diverifikasi ke server (bukan mode pertahankan sesi lokal). */
export function isSupabaseAuthReachable(): boolean {
  return !isAuthSessionRetentionActive();
}

export function hasRecoverableCashierSession(): boolean {
  return Boolean(readValidStoredSupabaseSession() || readVerifiedCashierSessionUser());
}

/** Pulihkan sesi kasir terverifikasi dari backup/token lokal (tanpa jaringan). */
export function restoreVerifiedCashierOfflineSession(): User | null {
  restoreSupabaseAuthSessionFromBackup();
  const fromToken = getOfflineSavedUser();
  if (fromToken?.id) {
    cachedAuthUser = fromToken;
    cachedAt = Date.now();
    persistVerifiedCashierSession(fromToken);
    return fromToken;
  }
  const verified = readVerifiedCashierSessionUser();
  if (verified?.id) {
    cachedAuthUser = verified;
    cachedAt = Date.now();
    return verified;
  }
  return null;
}

export function isRetryableNetworkAuthError(err: unknown): boolean {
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
function findSupabaseAuthStorageKey(): string | null {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return null;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) return key;
  }
  return null;
}

function backupSupabaseAuthSession(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const key = findSupabaseAuthStorageKey();
    if (!key) return;
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed?.user?.id || !parsed?.access_token) return;
    localStorage.setItem(
      SB_AUTH_BACKUP_KEY,
      JSON.stringify({ storageKey: key, session: parsed, backedUpAt: Date.now() }),
    );
    persistVerifiedCashierSession(parsed.user as User);
  } catch {}
}

function restoreSupabaseAuthSessionFromBackup(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    const raw = localStorage.getItem(SB_AUTH_BACKUP_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as {
      storageKey?: string;
      session?: StoredSupabaseSession;
    };
    const session = parsed?.session;
    const storageKey = parsed?.storageKey || findSupabaseAuthStorageKey();
    if (!storageKey || !session?.user?.id || !session.access_token) return false;
    if (readValidStoredSupabaseSession()) return true;
    localStorage.setItem(storageKey, JSON.stringify(session));
    return readValidStoredSupabaseSession() !== null;
  } catch {
    return false;
  }
}

/** Snapshot user/outlet terverifikasi — hanya dibersihkan saat logout eksplisit. */
export function persistVerifiedCashierSession(user: User): void {
  if (typeof localStorage === "undefined" || !user?.id) return;
  try {
    const outletId =
      localStorage.getItem("kebabschoicepos_active_outlet_id") ||
      localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
      null;
    const businessId = localStorage.getItem("kebabschoicepos_active_business_id") || null;
    const role = localStorage.getItem("kebabschoicepos_user_role") || null;
    localStorage.setItem(
      VERIFIED_CASHIER_SESSION_KEY,
      JSON.stringify({
        userId: user.id,
        email: user.email ?? null,
        outletId,
        businessId,
        role,
        savedAt: Date.now(),
      }),
    );
  } catch {}
}

export function readVerifiedCashierSessionUser(): User | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(VERIFIED_CASHIER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.userId) return null;
    return {
      id: parsed.userId,
      email: parsed.email ?? undefined,
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: new Date(0).toISOString(),
    } as User;
  } catch {
    return null;
  }
}

export function clearVerifiedCashierSessionArtifacts(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(VERIFIED_CASHIER_SESSION_KEY);
    localStorage.removeItem(SB_AUTH_BACKUP_KEY);
  } catch {}
}

/**
 * Jangan invalidate route / redirect login untuk SIGNED_OUT yang disebabkan
 * refresh token gagal saat jaringan putus (bukan logout eksplisit).
 */
export function shouldIgnoreAuthRouterInvalidation(event: string): boolean {
  if (event !== "SIGNED_OUT") return false;
  if (explicitSignOutInProgress) return false;
  if (isAuthSessionRetentionActive()) return true;
  if (readValidStoredSupabaseSession()) return true;
  if (restoreSupabaseAuthSessionFromBackup()) return true;
  if (readVerifiedCashierSessionUser()) return true;
  return false;
}

/** Hentikan auto-refresh token saat offline agar refresh gagal tidak memicu SIGNED_OUT. */
export function registerSupabaseAuthConnectivityGuards(): void {
  if (connectivityListenersRegistered || typeof window === "undefined") return;
  connectivityListenersRegistered = true;
  const sync = () => {
    try {
      if (isAuthSessionRetentionActive()) {
        void supabase.auth.stopAutoRefresh();
      } else {
        void supabase.auth.startAutoRefresh();
      }
    } catch {}
  };
  sync();
  window.addEventListener("online", sync);
  window.addEventListener("offline", sync);
}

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
  registerSupabaseAuthConnectivityGuards();
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      if (explicitSignOutInProgress) {
        cachedAuthUser = null;
        cachedAt = 0;
        return;
      }
      if (restoreSupabaseAuthSessionFromBackup() || readValidStoredSupabaseSession()) {
        const saved = getOfflineSavedUser();
        if (saved) {
          cachedAuthUser = saved;
          cachedAt = Date.now();
        }
        return;
      }
      if (isAuthSessionRetentionActive() || readVerifiedCashierSessionUser()) {
        restoreSupabaseAuthSessionFromBackup();
        return;
      }
      cachedAuthUser = null;
      cachedAt = 0;
    } else if (session?.user?.id) {
      cachedAuthUser = session.user;
      cachedAt = Date.now();
      backupSupabaseAuthSession();
    } else if (event === "TOKEN_REFRESHED" && session?.user?.id) {
      backupSupabaseAuthSession();
    }
  });
}

/**
 * Reset cache in-memory auth (dipakai saat logout eksplisit atau di unit test).
 */
export function clearAuthSessionCache(): void {
  cachedAuthUser = null;
  cachedAt = 0;
  clearVerifiedCashierSessionArtifacts();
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
  if (stored) {
    if (isOfflineRuntime() || isAuthNetworkDegraded()) {
      return true;
    }

    if (
      cachedAuthUser &&
      cachedAuthUser.id === stored.user.id &&
      Date.now() - cachedAt < AUTH_CACHE_TTL_MS
    ) {
      return true;
    }

    // Saat online, anggap sinkron-valid hanya jika access_token belum melewati waktu kadaluarsa
    return stored.expires_at * 1000 > Date.now() + 10_000;
  }

  return isAuthSessionRetentionActive() && readVerifiedCashierSessionUser() !== null;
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

  // 1. Fast-path OFFLINE / auth server tidak terjangkau: hindari getSession yang memicu refresh
  if (isAuthSessionRetentionActive()) {
    restoreSupabaseAuthSessionFromBackup();
    const offlineUser = getOfflineSavedUser();
    if (offlineUser) {
      cachedAuthUser = offlineUser;
      cachedAt = Date.now();
      return { user: offlineUser, source: "offline_local" };
    }
    const verified = readVerifiedCashierSessionUser();
    if (verified) {
      cachedAuthUser = verified;
      cachedAt = Date.now();
      return { user: verified, source: "offline_local" };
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
      backupSupabaseAuthSession();
      noteAuthNetworkSuccess();
      return { user: sessionData.session.user, source: "supabase" };
    }
    if (sessionError && isRetryableNetworkAuthError(sessionError)) {
      networkFailed = true;
      noteAuthNetworkFailure(sessionError);
    }
  } catch (err) {
    if (isRetryableNetworkAuthError(err)) {
      networkFailed = true;
      noteAuthNetworkFailure(err);
    }
  }

  // 4. Jika Wi-Fi nyala tetapi internet mati (network error saat refresh) & token lokal utuh masih ada:
  if (networkFailed || isAuthSessionRetentionActive()) {
    restoreSupabaseAuthSessionFromBackup();
    const savedOfflineUser = getOfflineSavedUser();
    if (savedOfflineUser) {
      cachedAuthUser = savedOfflineUser;
      cachedAt = Date.now();
      return { user: savedOfflineUser, source: "offline_local" };
    }
    const verified = readVerifiedCashierSessionUser();
    if (verified) {
      cachedAuthUser = verified;
      cachedAt = Date.now();
      return { user: verified, source: "offline_local" };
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
