import type { User } from "@supabase/supabase-js";
import { supabase } from "./client";

let cachedAuthUser: User | null = null;
let cachedAt = 0;
let listenerRegistered = false;
const AUTH_CACHE_TTL_MS = 30_000;

function ensureAuthCacheListener() {
  if (listenerRegistered || typeof window === "undefined") return;
  listenerRegistered = true;
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      cachedAuthUser = null;
      cachedAt = 0;
    } else if (session?.user) {
      cachedAuthUser = session.user;
      cachedAt = Date.now();
    }
  });
}

/**
 * Mendeteksi apakah ada sesi kasir / user yang tersimpan di localStorage.
 * Digunakan untuk boot instan pada APK tablet Android tanpa internet.
 */
export function hasSavedCashierSession(): boolean {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return false;
  try {
    // 1. Cek snapshot SWR tersimpan
    const rawSwr = localStorage.getItem("kebabschoicepos_swr_snapshot_v1");
    if (rawSwr) {
      const parsed = JSON.parse(rawSwr);
      if (parsed?.userId || parsed?.snapshot?.businessId) {
        return true;
      }
    }

    // 2. Cek token Supabase di localStorage
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.user?.id) return true;
        }
      }
    }

    // 3. Cek role tersimpan atau shift aktif
    const savedRole = localStorage.getItem("kebabschoicepos_user_role");
    const activeOutlet =
      localStorage.getItem("kebabschoicepos_active_outlet_id") ||
      localStorage.getItem("kebabschoicepos_selected_outlet_id");
    const activeShift = localStorage.getItem("kebabschoicepos_active_shift");
    if ((savedRole || activeShift) && activeOutlet) {
      return true;
    }
  } catch {}
  return false;
}

/**
 * Ekstrak user tersimpan dari localStorage saat offline atau saat Supabase tidak terjangkau.
 */
export function getOfflineSavedUser(): User | null {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return null;
  try {
    // 1. Baca dari token Supabase di localStorage
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.user?.id) {
            return parsed.user as User;
          }
        }
      }
    }

    // 2. Baca dari snapshot SWR
    const rawSwr = localStorage.getItem("kebabschoicepos_swr_snapshot_v1");
    if (rawSwr) {
      const parsed = JSON.parse(rawSwr);
      if (parsed?.userId) {
        let userEmail = "kasir@kebabschoice.pos";
        try {
          const rawProf = localStorage.getItem("kebabschoicepos_swr_user_profile_v1");
          if (rawProf) {
            const p = JSON.parse(rawProf);
            if (p?.email) userEmail = p.email;
          }
        } catch {}

        return {
          id: String(parsed.userId),
          email: userEmail,
          aud: "authenticated",
          role: "authenticated",
          app_metadata: {},
          user_metadata: { display_name: "Kasir (Offline)" },
          created_at: new Date().toISOString(),
        } as unknown as User;
      }
    }

    // 3. Baca dari SWR role cache
    const rawRole = localStorage.getItem("kebabschoicepos_swr_user_role_v1");
    if (rawRole) {
      const parsed = JSON.parse(rawRole);
      if (parsed?.userId) {
        return {
          id: String(parsed.userId),
          email: "kasir@kebabschoice.pos",
          aud: "authenticated",
          role: "authenticated",
          app_metadata: {},
          user_metadata: { display_name: "Kasir" },
          created_at: new Date().toISOString(),
        } as unknown as User;
      }
    }
  } catch {}
  return null;
}

/**
 * Resolves the active authenticated user cleanly using in-memory fast path + getSession() first
 * (prevents route transition lag and false redirects when getUser() encounters transient network/abort errors)
 * and safely handles SSR contexts where browser storage is unavailable.
 *
 * OFFLINE-FIRST GUARD:
 * Saat offline (!navigator.onLine) atau saat terjadi timeout/network error ke server Supabase,
 * fungsi ini TIDAK PERNAH mengembalikan null jika ada sesi lokal tersimpan di localStorage.
 */
export async function resolveAuthenticatedUser(): Promise<User | null> {
  if (typeof window === "undefined") {
    return null;
  }

  ensureAuthCacheListener();

  if (cachedAuthUser && Date.now() - cachedAt < AUTH_CACHE_TTL_MS) {
    return cachedAuthUser;
  }

  // Fast-path offline: Jika browser eksplisit offline, baca user lokal langsung tanpa menunggu network timeout
  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (isOffline) {
    if (cachedAuthUser) return cachedAuthUser;
    const offlineUser = getOfflineSavedUser();
    if (offlineUser) {
      cachedAuthUser = offlineUser;
      cachedAt = Date.now();
      return offlineUser;
    }
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData?.session?.user) {
      cachedAuthUser = sessionData.session.user;
      cachedAt = Date.now();
      return sessionData.session.user;
    }
  } catch {
    // Fallback to getUser below
  }

  try {
    const { data: userData, error } = await supabase.auth.getUser();
    if (!error && userData?.user) {
      cachedAuthUser = userData.user;
      cachedAt = Date.now();
      return userData.user;
    }
  } catch {
    // Re-check local session before concluding unauthenticated
  }

  try {
    const { data: fallbackSession } = await supabase.auth.getSession();
    const fallbackUser = fallbackSession?.session?.user ?? null;
    if (fallbackUser) {
      cachedAuthUser = fallbackUser;
      cachedAt = Date.now();
      return fallbackUser;
    }
  } catch {}

  // Fallback offline: jika network gagal atau token expired tanpa koneksi untuk refresh,
  // gunakan user tersimpan dari localStorage agar kasir TIDAK ter-logout paksa saat offline
  const savedOfflineUser = getOfflineSavedUser();
  if (savedOfflineUser) {
    cachedAuthUser = savedOfflineUser;
    cachedAt = Date.now();
    return savedOfflineUser;
  }

  return null;
}
