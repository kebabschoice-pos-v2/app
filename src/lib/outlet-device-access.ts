export function normalizeOutletLoginEmail(email: unknown): string {
  return String(email || "")
    .trim()
    .toLowerCase();
}

export type OutletSettingsLike = Record<string, unknown> | null | undefined;

export function outletSettingsGrantDeviceAccess(
  settings: OutletSettingsLike,
  userId: string,
  email: string,
): boolean {
  const s = settings && typeof settings === "object" ? settings : {};
  const emailLower = normalizeOutletLoginEmail(email);
  if (
    emailLower &&
    normalizeOutletLoginEmail(s.outlet_login_email) === emailLower
  ) {
    return true;
  }
  const acct = s.outlet_login_account;
  if (acct && typeof acct === "object") {
    const a = acct as Record<string, unknown>;
    if (emailLower && normalizeOutletLoginEmail(a.email) === emailLower) return true;
    if (userId && String(a.user_id || "") === userId) return true;
  }
  if (userId && String(s.manager_user_id || "") === userId) return true;
  const assigned = s.assigned_staff_ids;
  if (userId && Array.isArray(assigned) && assigned.map(String).includes(userId)) {
    return true;
  }
  return false;
}

export function collectOutletDeviceCredentialUserIds(
  settings: OutletSettingsLike,
): string[] {
  const s = settings && typeof settings === "object" ? settings : {};
  const ids = new Set<string>();
  const acct = s.outlet_login_account;
  if (acct && typeof acct === "object") {
    const uid = String((acct as Record<string, unknown>).user_id || "").trim();
    if (uid) ids.add(uid);
  }
  const assigned = s.assigned_staff_ids;
  if (Array.isArray(assigned)) {
    for (const id of assigned) {
      const uid = String(id || "").trim();
      if (uid) ids.add(uid);
    }
  }
  const mgr = String(s.manager_user_id || "").trim();
  if (mgr) ids.add(mgr);
  return Array.from(ids);
}

export function collectOutletDeviceCredentialEmails(settings: OutletSettingsLike): string[] {
  const s = settings && typeof settings === "object" ? settings : {};
  const emails = new Set<string>();
  const primary = normalizeOutletLoginEmail(s.outlet_login_email);
  if (primary) emails.add(primary);
  const acct = s.outlet_login_account;
  if (acct && typeof acct === "object") {
    const e = normalizeOutletLoginEmail((acct as Record<string, unknown>).email);
    if (e) emails.add(e);
  }
  return Array.from(emails);
}

/**
 * Removes outlet device login bindings and user references from a single outlet.settings blob.
 */
export function stripOutletDeviceAccountFromSettings(
  rawSettings: OutletSettingsLike,
  revoke: { userIds?: string[]; emails?: string[] },
): Record<string, unknown> {
  const s: Record<string, unknown> =
    rawSettings && typeof rawSettings === "object" && !Array.isArray(rawSettings)
      ? { ...rawSettings }
      : {};
  const revokeIds = new Set((revoke.userIds || []).map(String));
  const revokeEmails = new Set((revoke.emails || []).map(normalizeOutletLoginEmail).filter(Boolean));

  const loginEmail = normalizeOutletLoginEmail(s.outlet_login_email);
  if (!loginEmail || revokeEmails.has(loginEmail)) {
    delete s.outlet_login_email;
    delete s.outlet_login_created_at;
  }

  const acct = s.outlet_login_account;
  if (acct && typeof acct === "object") {
    const a = { ...(acct as Record<string, unknown>) };
    const acctEmail = normalizeOutletLoginEmail(a.email);
    const acctUid = String(a.user_id || "").trim();
    if (
      (!acctEmail || revokeEmails.has(acctEmail)) &&
      (!acctUid || revokeIds.has(acctUid))
    ) {
      delete s.outlet_login_account;
    } else if (acctUid && revokeIds.has(acctUid)) {
      delete a.user_id;
      s.outlet_login_account = a;
    }
  }

  if (revokeIds.has(String(s.manager_user_id || ""))) {
    delete s.manager_user_id;
  }

  if (Array.isArray(s.assigned_staff_ids)) {
    s.assigned_staff_ids = s.assigned_staff_ids.filter((id) => !revokeIds.has(String(id)));
  }

  if (s.manager_permissions && typeof s.manager_permissions === "object") {
    const mp = { ...(s.manager_permissions as Record<string, unknown>) };
    for (const uid of revokeIds) delete mp[uid];
    s.manager_permissions = mp;
  }

  return s;
}

