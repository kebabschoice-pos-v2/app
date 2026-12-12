import { supabase } from "@/integrations/supabase/client";
import { clearAuthSessionCache } from "@/integrations/supabase/auth-guard";
import { outletSettingsGrantDeviceAccess, normalizeOutletLoginEmail } from "@/lib/outlet-device-access";
import { unregisterPushNotifications } from "@/services/push-notifications.service";

export const POS_DEVICE_REVOKED_MESSAGE =
  "Akun perangkat POS ini sudah diganti atau dinonaktifkan oleh Owner. Silakan hubungi Owner untuk akun baru.";

export const POS_DEVICE_REVOKED_STORAGE_KEY = "kebabschoicepos_pos_revoked_notice";

/**
 * Client-side mirror of public.user_has_tenant_access(business_id) for the active tenant.
 */
export async function userHasTenantAccessForBusiness(
  businessId: string,
  userId: string,
  email: string,
): Promise<boolean> {
  if (!businessId || !userId) return false;

  const { data: owned } = await supabase
    .from("businesses")
    .select("id")
    .eq("id", businessId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (owned?.id) return true;

  const { data: members } = await supabase
    .from("business_members")
    .select("role")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .limit(1);
  if (members && members.length > 0) return true;

  const { data: staffRow } = await supabase
    .from("staff_profiles" as any)
    .select("id")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .limit(1);
  if (staffRow && staffRow.length > 0) return true;

  const { data: outlets } = await supabase
    .from("outlets")
    .select("settings")
    .eq("business_id", businessId);

  const emailLower = normalizeOutletLoginEmail(email);
  for (const row of outlets ?? []) {
    if (
      outletSettingsGrantDeviceAccess(
        row.settings as import("@/lib/outlet-device-access").OutletSettingsLike,
        userId,
        emailLower,
      )
    ) {
      return true;
    }
  }

  return false;
}

export async function forcePosSignOutDeviceRevoked(): Promise<void> {
  clearAuthSessionCache();
  if (typeof window !== "undefined") {
    try {
      sessionStorage.setItem(POS_DEVICE_REVOKED_STORAGE_KEY, POS_DEVICE_REVOKED_MESSAGE);
      localStorage.removeItem("kebabschoicepos_active_business_id");
      localStorage.removeItem("kebabschoicepos_selected_outlet_id");
      localStorage.removeItem("kebabschoicepos_active_outlet_id");
      localStorage.removeItem("kebabschoicepos_active_outlet");
      localStorage.removeItem("kebabschoicepos_swr_user_role_v1");
      localStorage.removeItem("kebabschoicepos_user_role");
    } catch {}
  }
  // Cabut juga token push perangkat yang di-revoke agar tidak dikirimi notifikasi.
  await unregisterPushNotifications().catch(() => {});
  await supabase.auth.signOut();
}

export function consumePosRevokedNotice(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const msg = sessionStorage.getItem(POS_DEVICE_REVOKED_STORAGE_KEY);
    if (msg) sessionStorage.removeItem(POS_DEVICE_REVOKED_STORAGE_KEY);
    return msg;
  } catch {
    return null;
  }
}

