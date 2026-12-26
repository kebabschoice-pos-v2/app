import { supabase } from "@/integrations/supabase/client";
import {
  resolveEffectiveSession,
  resolveAuthenticatedUser,
  hasSavedCashierSession,
  hasRecoverableCashierSession,
  isAuthSessionRetentionActive,
  isLoginVerificationInProgress,
  isSupabaseAuthReachable,
} from "@/integrations/supabase/auth-guard";
import {
  DEFAULT_MANAGER_PERMISSIONS,
  getCachedManagerPermissions,
  getManagerPermissions,
  type ManagerPermissions,
} from "@/services/manager-permissions.service";

export type LoginType = "hq" | "pos";
export type AppRole = "owner" | "admin" | "manager" | "cashier" | "staff" | "pos" | null;

export type HQRouteKey =
  | "dashboard"
  | "orders"
  | "analytics"
  | "performance-outlet"
  | "performance-menu"
  | "insight-analytics"
  | "customers"
  | "vouchers"
  | "money-allocation"
  | "inventory"
  | "purchase-orders"
  | "stock-opname"
  | "stock-transfer"
  | "suppliers"
  | "waste"
  | "menu"
  | "staff"
  | "outlets"
  | "business-profile"
  | "receipt-settings"
  | "printer-settings"
  | "tax"
  | "payment"
  | "integration"
  | "security"
  | "change-password"
  | "owner-tasks"
  | "outlet-maintenance"
  | "sop-reminders";

const OWNER_ADMIN_ROLES = ["owner", "admin"];
const HQ_ROLES = ["owner", "admin", "manager"];
const POS_ROLES = ["cashier", "staff", "pos", "manager"];
const STRICT_POS_ONLY_ROLES = ["cashier", "staff", "pos"];

/**
 * Resolves the authenticated user's role safely using `.limit(1)` (never `.maybeSingle()`,
 * which errors with PGRST116 when a user has multi-business memberships).
 */
export async function getUserRole(userId: string): Promise<AppRole> {
  const activeBusinessId =
    typeof window !== "undefined"
      ? localStorage.getItem("kebabschoicepos_active_business_id")
      : null;

  if (activeBusinessId) {
    const { data: scopedMembers } = await supabase
      .from("business_members")
      .select("role")
      .eq("user_id", userId)
      .eq("business_id", activeBusinessId)
      .limit(1);

    const scopedRole = scopedMembers?.[0]?.role;
    if (scopedRole) return String(scopedRole).toLowerCase() as AppRole;
  }

  const { data: members } = await supabase
    .from("business_members")
    .select("role")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1);

  const memberRole = members?.[0]?.role;
  if (memberRole) return String(memberRole).toLowerCase() as AppRole;

  const { data: userRoles } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1);

  const fallbackRole = userRoles?.[0]?.role;
  if (fallbackRole) return String(fallbackRole).toLowerCase() as AppRole;

  // Direct business ownership fallback
  const { data: ownedBusinesses } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", userId)
    .limit(1);

  if (ownedBusinesses && ownedBusinesses.length > 0) {
    return "owner";
  }

  // Outlet device account fallback (outlets.settings.outlet_login_email / outlet_login_account)
  try {
    let userEmailLower = "";
    if (isSupabaseAuthReachable()) {
      const { data: authData } = await supabase.auth.getUser();
      userEmailLower = authData?.user?.email?.trim().toLowerCase() || "";
    }
    if (!userEmailLower) {
      const localUser = await resolveAuthenticatedUser();
      userEmailLower = localUser?.email?.trim().toLowerCase() || "";
    }
    const { data: outletRows } = await supabase
      .from("outlets")
      .select("id, settings")
      .limit(50);

    if (outletRows && outletRows.length > 0) {
      const matchedOutlet = outletRows.find((o: any) => {
        const s = o?.settings;
        if (!s || typeof s !== "object") return false;
        if (
          userEmailLower &&
          s.outlet_login_email &&
          String(s.outlet_login_email).trim().toLowerCase() === userEmailLower
        ) {
          return true;
        }
        if (
          userEmailLower &&
          s.outlet_login_account?.email &&
          String(s.outlet_login_account.email).trim().toLowerCase() === userEmailLower
        ) {
          return true;
        }
        if (userId && s.outlet_login_account?.user_id === userId) {
          return true;
        }
        return false;
      });
      if (matchedOutlet) {
        return "cashier";
      }
    }
  } catch {}

  return null;
}

/**
 * True for Owner & Admin (unrestricted HQ + system/business settings).
 */
export function isOwnerOrAdminRole(role: string | null | undefined): boolean {
  return OWNER_ADMIN_ROLES.includes((role ?? "").toLowerCase());
}

/**
 * True for roles allowed to enter HQ modules: owner, admin, and manager
 * (manager route access is further gated by manager-permissions.service.ts toggles).
 * Cashier / pos / staff are strictly excluded.
 */
export function isHQRole(role: string | null | undefined): boolean {
  return HQ_ROLES.includes((role ?? "").toLowerCase());
}

/**
 * True for roles allowed to operate POS terminals (cashier, staff, pos, manager).
 */
export function isPOSRole(role: string | null | undefined): boolean {
  return POS_ROLES.includes((role ?? "").toLowerCase());
}

/**
 * True for roles strictly confined to POS (never allowed into HQ modules).
 */
export function isStrictPOSOnlyRole(role: string | null | undefined): boolean {
  return STRICT_POS_ONLY_ROLES.includes((role ?? "").toLowerCase());
}

/**
 * Maps every HQ route to the ManagerPermissions toggle controlled by Owner in
 * `/staff` -> Tab "Hak Akses Manager".
 */
export function canManagerAccessHQRoute(
  routeKey: HQRouteKey | string,
  permissions: ManagerPermissions = DEFAULT_MANAGER_PERMISSIONS,
): boolean {
  switch (routeKey) {
    // Owner/Admin-only business & system configuration pages
    case "business-profile":
    case "receipt-settings":
    case "printer-settings":
    case "tax":
    case "payment":
    case "integration":
    case "outlets":
    case "security":
    case "change-password":
    case "sop-reminders":
      return false;

    // Inventory & procurement modules
    case "inventory":
    case "purchase-orders":
    case "stock-opname":
    case "stock-transfer":
    case "suppliers":
    case "waste":
      return permissions.can_manage_inventory === true;

    // Staff, attendance & shift management
    case "staff":
      return permissions.can_manage_staff_shift === true;

    // Branch reports, orders & analytics
    case "dashboard":
    case "orders":
    case "analytics":
    case "performance-outlet":
    case "performance-menu":
    case "insight-analytics":
    case "owner-tasks":
    case "outlet-maintenance":
    case "customers":
    case "vouchers":
      return permissions.can_view_branch_reports === true;

    // Money Allocation / Ingredient Pockets
    case "money-allocation":
      return (
        permissions.can_spend_ingredient_pockets === true ||
        permissions.can_view_owner_net_profit === true
      );

    // Menu & Recipe BOM management
    case "menu":
      return permissions.can_edit_menu_recipes === true;

    default:
      return false;
  }
}

/**
 * Evaluates whether a given role + manager permissions can access a specific HQ route.
 */
export function canRoleAccessHQRoute(
  role: string | null | undefined,
  routeKey: HQRouteKey | string,
  permissions: ManagerPermissions = DEFAULT_MANAGER_PERMISSIONS,
): boolean {
  const normalized = (role ?? "").toLowerCase();
  if (OWNER_ADMIN_ROLES.includes(normalized)) return true;
  if (normalized === "manager") return canManagerAccessHQRoute(routeKey, permissions);
  return false;
}

/**
 * Returns the first HQ route a manager is allowed to open based on active toggles,
 * falling back to `/pos` if all HQ toggles are turned OFF.
 */
export function getDefaultManagerHQRoute(
  permissions: ManagerPermissions = DEFAULT_MANAGER_PERMISSIONS,
): string {
  if (permissions.can_view_branch_reports) return "/dashboard";
  if (permissions.can_manage_inventory) return "/inventory";
  if (permissions.can_manage_staff_shift) return "/staff";
  if (permissions.can_spend_ingredient_pockets || permissions.can_view_owner_net_profit) {
    return "/money-allocation";
  }
  if (permissions.can_edit_menu_recipes) return "/menu";
  return "/pos";
}

export function resolveAccessLevel(role: string | null | undefined, loginType: LoginType) {
  const normalizedRole = (role ?? "").toLowerCase();

  if (loginType === "hq") {
    if (HQ_ROLES.includes(normalizedRole)) {
      return { allowed: true, targetRoute: "/dashboard" };
    }

    if (STRICT_POS_ONLY_ROLES.includes(normalizedRole)) {
      return {
        allowed: false,
        targetRoute: "/login/pos",
        errorMessage:
          "Akun ini hanya memiliki akses POS. Silakan masuk melalui halaman Login POS.",
      };
    }

    return { allowed: false, targetRoute: "", errorMessage: "Akses tidak sesuai" };
  }

  // loginType === "pos"
  if (OWNER_ADMIN_ROLES.includes(normalizedRole)) {
    return {
      allowed: false,
      targetRoute: "/login/hq",
      errorMessage:
        "Akun ini terdaftar sebagai Owner HQ. Silakan masuk melalui halaman Login HQ.",
    };
  }

  if (POS_ROLES.includes(normalizedRole)) {
    return { allowed: true, targetRoute: "/pos" };
  }

  return { allowed: false, targetRoute: "", errorMessage: "Akses tidak sesuai" };
}

const STORAGE_SWR_ROLE_KEY = "kebabschoicepos_swr_user_role_v1";
let memoryRoleCache: { userId: string; businessId: string; role: AppRole; ts: number } | null = null;
let roleListenerAttached = false;
const ROLE_REVALIDATION_TTL_MS = 60_000;
let roleRevalidation: { key: string; promise: Promise<void> } | null = null;

function ensureRoleCacheListener() {
  if (roleListenerAttached || typeof window === "undefined") return;
  roleListenerAttached = true;
  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      memoryRoleCache = null;
      try {
        localStorage.removeItem(STORAGE_SWR_ROLE_KEY);
      } catch {}
    }
  });
}

function readSwrRole(userId: string, activeBusinessId: string): AppRole {
  if (
    memoryRoleCache &&
    memoryRoleCache.userId === userId &&
    memoryRoleCache.businessId === activeBusinessId &&
    memoryRoleCache.role
  ) {
    return memoryRoleCache.role;
  }
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(STORAGE_SWR_ROLE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.userId === userId && parsed?.businessId === activeBusinessId && parsed?.role) {
          memoryRoleCache = {
            userId,
            businessId: activeBusinessId,
            role: parsed.role as AppRole,
            ts: Number(parsed.ts) || Date.now(),
          };
          return parsed.role as AppRole;
        }
      }
    } catch {}
  }
  return null;
}

function writeSwrRole(userId: string, activeBusinessId: string, role: AppRole) {
  if (!role) return;
  const entry = { userId, businessId: activeBusinessId, role, ts: Date.now() };
  memoryRoleCache = entry;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(STORAGE_SWR_ROLE_KEY, JSON.stringify(entry));
    } catch {}
  }
}

function revalidateCachedRoleInBackground(
  userId: string,
  activeBusinessId: string,
  cachedRole: AppRole,
): void {
  if (!cachedRole || !isHQRole(cachedRole)) return;
  const key = `${userId}:${activeBusinessId}`;
  if (
    memoryRoleCache?.userId === userId &&
    memoryRoleCache.businessId === activeBusinessId &&
    Date.now() - memoryRoleCache.ts < ROLE_REVALIDATION_TTL_MS
  ) {
    return;
  }
  if (roleRevalidation?.key === key) return;

  const promise = getUserRole(userId)
    .then((serverRole) => {
      if (!serverRole) return;
      writeSwrRole(userId, activeBusinessId, serverRole);
      if (serverRole !== cachedRole) {
        window.dispatchEvent(
          new CustomEvent("auth:role-changed", {
            detail: { role: serverRole, businessId: activeBusinessId },
          }),
        );
      }
    })
    .catch((error) => {
      console.warn("[role-resolver] Background role revalidation warning:", error);
    })
    .finally(() => {
      if (roleRevalidation?.key === key) roleRevalidation = null;
    });
  roleRevalidation = { key, promise };
}

/**
 * Unified async route guard for TanStack Router HQ `beforeLoad` hooks.
 * Uses stale-while-revalidate caching so route transitions execute in 0ms
 * while refreshing role & manager permissions silently in the background.
 * - Owner / Admin: always allowed
 * - Manager: allowed when the corresponding `manager-permissions.service.ts` toggle is ON
 * - Cashier / Staff / POS: strictly blocked and redirected to `/pos`
 */
export async function checkHQRouteAccess(routeKey: HQRouteKey): Promise<{
  allowed: boolean;
  role: AppRole;
  redirectTo: string;
}> {
  if (typeof window === "undefined") {
    return { allowed: true, role: null, redirectTo: "/pos" };
  }

  ensureRoleCacheListener();

  const user = await resolveAuthenticatedUser();
  if (!user) {
    return { allowed: false, role: null, redirectTo: "/auth" };
  }

  const activeBusinessId = localStorage.getItem("kebabschoicepos_active_business_id") || "";
  const simulatedDevRole =
    import.meta.env.DEV ? (localStorage.getItem("kebabschoicepos_simulated_role") as AppRole) : null;

  const cachedRole: AppRole = simulatedDevRole || readSwrRole(user.id, activeBusinessId);

  // 1. If role from cache is not owner/manager, immediately redirect to /pos without granting HQ access
  if (cachedRole && !isHQRole(cachedRole)) {
    return {
      allowed: false,
      role: cachedRole,
      redirectTo: isPOSRole(cachedRole) ? "/pos" : "/auth",
    };
  }

  // Cached Owner/Admin access is rendered immediately; Supabase still revalidates in
  // the background, and RLS remains authoritative for every protected data operation.
  if (cachedRole && isOwnerOrAdminRole(cachedRole)) {
    if (!simulatedDevRole) {
      revalidateCachedRoleInBackground(user.id, activeBusinessId, cachedRole);
    }
    return { allowed: true, role: cachedRole, redirectTo: "/dashboard" };
  }

  // Managers with cached permissions can navigate immediately; permission and role
  // refreshes run without holding the route transition open.
  if (cachedRole === "manager") {
    const activeOutletId =
      localStorage.getItem("kebabschoicepos_active_outlet_id") ||
      localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
      undefined;
    const cachedPerms = getCachedManagerPermissions();
    if (cachedPerms) {
      revalidateCachedRoleInBackground(user.id, activeBusinessId, cachedRole);
      void getManagerPermissions(activeBusinessId || undefined, activeOutletId).catch(() => {});
      return canManagerAccessHQRoute(routeKey, cachedPerms)
        ? { allowed: true, role: cachedRole, redirectTo: "/dashboard" }
        : {
            allowed: false,
            role: cachedRole,
            redirectTo: getDefaultManagerHQRoute(cachedPerms),
          };
    }
  }

  // Cache miss: resolve current permissions before allowing the route.
  const serverRole = await getUserRole(user.id);

  // If real server role is cashier/staff/pos, purge cache and force redirect to /pos
  if (serverRole && isStrictPOSOnlyRole(serverRole)) {
    memoryRoleCache = null;
    try {
      localStorage.removeItem(STORAGE_SWR_ROLE_KEY);
    } catch {}
    return {
      allowed: false,
      role: serverRole,
      redirectTo: "/pos",
    };
  }

  const role: AppRole = serverRole || cachedRole;
  if (role) writeSwrRole(user.id, activeBusinessId, role);

  if (!isHQRole(role)) {
    memoryRoleCache = null;
    try {
      localStorage.removeItem(STORAGE_SWR_ROLE_KEY);
    } catch {}
    return {
      allowed: false,
      role,
      redirectTo: isPOSRole(role) ? "/pos" : "/auth",
    };
  }

  if (isOwnerOrAdminRole(role)) {
    return { allowed: true, role, redirectTo: "/dashboard" };
  }

  // Manager: enforce Owner toggle permissions with instant cached read + background revalidate
  const activeOutletId =
    localStorage.getItem("kebabschoicepos_active_outlet_id") ||
    localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
    undefined;
  const cachedPerms = getCachedManagerPermissions();
  void getManagerPermissions(activeBusinessId || undefined, activeOutletId).catch(() => {});

  const perms = cachedPerms || (await getManagerPermissions(activeBusinessId || undefined, activeOutletId));

  if (canManagerAccessHQRoute(routeKey, perms)) {
    return { allowed: true, role, redirectTo: "/dashboard" };
  }

  return {
    allowed: false,
    role,
    redirectTo: getDefaultManagerHQRoute(perms),
  };
}

/**
 * Auto-redirect guard for /login/pos, /login/hq, and /auth using Single Source of Truth (`resolveEffectiveSession`).
 * Guarantees zero redirect loops between `/`, `/login/pos`, `/auth`, and `/pos`.
 */
export async function checkActiveLoginRedirect(loginType?: LoginType): Promise<string | null> {
  if (typeof window === "undefined") return null;

  // Jangan auto-redirect saat proses submit login sedang memvalidasi role akun
  if (isLoginVerificationInProgress()) return null;

  try {
    const effective = await resolveEffectiveSession();
    if (!effective?.user?.id) {
      // Sesi tidak valid / kosong / hanya snapshot basi -> IZINKAN tetap di halaman login (return null)
      return null;
    }

    const isLoggedOutParam =
      new URLSearchParams(window.location.search).get("logged_out") === "1";
    if (isLoggedOutParam) return null;

    // Offline atau auth server tidak terjangkau: pulihkan ke /pos jika sesi kasir masih ada
    if (isAuthSessionRetentionActive()) {
      if (hasSavedCashierSession() || hasRecoverableCashierSession()) {
        return "/pos";
      }
      return null;
    }

    const user = effective.user;
    let role: AppRole = null;
    try {
      role = await getUserRole(user.id);
    } catch {
      role = null;
    }
    if (!role) {
      const activeBusinessId = localStorage.getItem("kebabschoicepos_active_business_id") || "";
      role =
        readSwrRole(user.id, activeBusinessId) ||
        (localStorage.getItem("kebabschoicepos_user_role") as AppRole);
    }

    const normalizedRole = (role || "").toLowerCase();

    // Jika dibuka di /login/pos:
    if (loginType === "pos") {
      // Jika sesi aktif milik Owner/Admin HQ, arahkan ke /dashboard (bukan lewat login POS)
      if (OWNER_ADMIN_ROLES.includes(normalizedRole)) {
        const hqCheck = await checkHQRouteAccess("dashboard");
        return hqCheck.allowed ? "/dashboard" : "/pos";
      }
      return "/pos";
    }

    // Jika dibuka di /login/hq atau /auth tetapi akun adalah terminal POS / kasir cabang:
    // tidak boleh masuk ke HQ -> arahkan ke /login/pos (atau /pos bila sesi POS aktif)
    if (STRICT_POS_ONLY_ROLES.includes(normalizedRole)) {
      return loginType === "hq" ? "/login/pos" : "/pos";
    }

    // Jika role adalah owner / admin / manager: arahkan ke HQ route yang sesuai
    if (HQ_ROLES.includes(normalizedRole)) {
      if (normalizedRole === "manager") {
        try {
          const perms = await getManagerPermissions().catch(() => undefined);
          return getDefaultManagerHQRoute(perms);
        } catch {
          return "/dashboard";
        }
      }
      return "/dashboard";
    }

    // Jika role tidak ditemukan di DB (akun belum terhubung bisnis), jangan lempar ke /dashboard
    // agar tidak dipantulkan kembali oleh checkHQRouteAccess -> tetap di halaman login
    return isPOSRole(normalizedRole) ? "/pos" : null;
  } catch (err) {
    console.warn("[checkActiveLoginRedirect] Error checking active session:", err);
    return null;
  }
}
