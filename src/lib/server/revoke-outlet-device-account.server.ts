import type { SupabaseClient } from "@supabase/supabase-js";
import {
  collectOutletDeviceCredentialEmails,
  collectOutletDeviceCredentialUserIds,
  normalizeOutletLoginEmail,
  stripOutletDeviceAccountFromSettings,
} from "@/lib/outlet-device-access";
import { deleteRevokedStaffProfiles } from "@/lib/revoke-staff-profile-cleanup";

const PROTECTED_MEMBER_ROLES = new Set(["owner", "admin"]);

async function resolveUserIdByEmail(
  admin: SupabaseClient,
  email: string,
): Promise<string | null> {
  const normalized = normalizeOutletLoginEmail(email);
  if (!normalized) return null;
  try {
    const { data, error } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    if (error || !data?.users) return null;
    const hit = data.users.find(
      (u) => normalizeOutletLoginEmail(u.email) === normalized,
    );
    return hit?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * When HQ provisions a new outlet device login, strip the previous device account
 * from outlet settings, business_members, and staff_profiles so user_has_tenant_access
 * no longer grants the replaced session.
 */
export async function revokePreviousOutletDeviceAccount(
  admin: SupabaseClient,
  params: { businessId: string; outletId: string; exceptUserIds?: string[] },
): Promise<{ revokedUserIds: string[] }> {
  const { businessId, outletId } = params;
  const except = new Set((params.exceptUserIds || []).map(String));

  const { data: outletRow } = await admin
    .from("outlets")
    .select("id, settings")
    .eq("id", outletId)
    .eq("business_id", businessId)
    .maybeSingle();

  const settings = (outletRow?.settings as Record<string, unknown>) || {};
  const revokeEmails = collectOutletDeviceCredentialEmails(settings);
  const revokeUserIds = new Set(collectOutletDeviceCredentialUserIds(settings));

  for (const email of revokeEmails) {
    const uid = await resolveUserIdByEmail(admin, email);
    if (uid) revokeUserIds.add(uid);
  }

  // Cashier members bound to this outlet (typical outlet device row).
  const { data: outletCashiers } = await admin
    .from("business_members")
    .select("user_id, role")
    .eq("business_id", businessId)
    .eq("outlet_id", outletId)
    .eq("role", "cashier");

  for (const row of outletCashiers ?? []) {
    if (row.user_id) revokeUserIds.add(String(row.user_id));
  }

  for (const id of except) revokeUserIds.delete(id);

  const finalRevoked = Array.from(revokeUserIds).filter(Boolean);
  if (finalRevoked.length === 0 && revokeEmails.length === 0) {
    return { revokedUserIds: [] };
  }

  const { data: allOutlets } = await admin
    .from("outlets")
    .select("id, settings")
    .eq("business_id", businessId);

  for (const out of allOutlets ?? []) {
    const cleaned = stripOutletDeviceAccountFromSettings(out.settings, {
      userIds: finalRevoked,
      emails: revokeEmails,
    });
    await admin
      .from("outlets")
      .update({ settings: cleaned, updated_at: new Date().toISOString() })
      .eq("id", out.id);
  }

  const memberDeleteTargets: string[] = [];
  for (const userId of finalRevoked) {
    const { data: memberRows } = await admin
      .from("business_members")
      .select("role")
      .eq("business_id", businessId)
      .eq("user_id", userId);

    const roles = (memberRows ?? []).map((m) => String(m.role || "").toLowerCase());
    if (roles.some((r) => PROTECTED_MEMBER_ROLES.has(r))) continue;

    memberDeleteTargets.push(userId);

    await admin
      .from("business_members")
      .delete()
      .eq("business_id", businessId)
      .eq("user_id", userId);
  }

  // staff_profiles.user_id is NOT NULL in production: delete the rows instead of
  // writing NULL, with a FK-safe retry if a reference blocks the DELETE.
  const staffOutcomes = await deleteRevokedStaffProfiles(admin, {
    businessId,
    userIds: memberDeleteTargets,
  });

  const failedStaffUserIds = Object.entries(staffOutcomes)
    .filter(([, outcome]) => outcome === "failed")
    .map(([userId]) => userId);
  if (failedStaffUserIds.length > 0) {
    console.warn(
      "[revoke-device] staff_profiles belum tercabut penuh:",
      failedStaffUserIds.join(", "),
    );
  }

  return { revokedUserIds: finalRevoked };
}

