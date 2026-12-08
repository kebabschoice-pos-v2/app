const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isTenantScopeUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

export interface OutletOwnerRow {
  id?: string | null;
  name?: string | null;
  business_id?: string | null;
}

export interface VerifiedTenantScope {
  businessId: string | null;
  outletId: string | null;
  outletName: string | null;
  /** True when the caller's `businessId` disagreed with `outlet.business_id`. */
  corrected: boolean;
}

/**
 * Decide which `business_id` a write is allowed to use, given the outlet row that the
 * database returned. `outlets.business_id` is the ONLY authority: a `business_id` cached
 * in localStorage / the SWR snapshot / a parent prop can be stale (a business that was
 * consolidated, archived or deleted) and must never be written into `pos_shifts` or
 * `sales_orders`.
 *
 * Pure on purpose — no Supabase, no `localStorage` — so it is unit-testable and safe to
 * import from anywhere. Returns `null` when the outlet row carries no usable business.
 */
export function decideTenantScopeFromOutlet(
  outletRow: OutletOwnerRow | null | undefined,
  requestedBusinessId?: string | null,
): VerifiedTenantScope | null {
  if (!outletRow || !isTenantScopeUuid(outletRow.business_id)) return null;

  const outletBusinessId = outletRow.business_id.trim();
  const cleanRequested = isTenantScopeUuid(requestedBusinessId)
    ? requestedBusinessId.trim()
    : null;

  return {
    businessId: outletBusinessId,
    outletId: isTenantScopeUuid(outletRow.id) ? outletRow.id.trim() : null,
    outletName: outletRow.name ? String(outletRow.name) : null,
    corrected: Boolean(cleanRequested && cleanRequested !== outletBusinessId),
  };
}

/**
 * A stored `business_id` is only trustworthy while it is still one of the businesses the
 * signed-in user can reach. Anything else is a leftover from a deleted/archived tenant.
 */
export function isStoredBusinessStillReachable(
  storedBusinessId: string | null | undefined,
  reachableBusinessIds: Array<string | null | undefined>,
): boolean {
  if (!isTenantScopeUuid(storedBusinessId)) return false;
  const clean = storedBusinessId.trim();
  return reachableBusinessIds.some((id) => isTenantScopeUuid(id) && id.trim() === clean);
}
