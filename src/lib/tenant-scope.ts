import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import {
  decideTenantScopeFromOutlet,
  isStoredBusinessStillReachable,
  isTenantScopeUuid,
  type VerifiedTenantScope,
} from "./tenant-scope-core";
import { purgeReceiptSettingsCachesExcept } from "./receipt-outlet-identity";
import { purgeOutletQrisCachesExcept } from "./outlet-qris";

export const ACTIVE_BUSINESS_STORAGE_KEY = "kebabschoicepos_active_business_id";
export const ACTIVE_OUTLET_ID_KEYS = [
  "kebabschoicepos_selected_outlet_id",
  "kebabschoicepos_active_outlet_id",
] as const;
export const ACTIVE_OUTLET_STORAGE_KEY = "kebabschoicepos_active_outlet";

/** Kept as a re-export so call sites only import from one module. */
export const isTenantUuid = isTenantScopeUuid;

export type TenantScope = VerifiedTenantScope;

function readStoredOutletIds(): string[] {
  if (typeof window === "undefined") return [];
  const ids: string[] = [];
  for (const key of ACTIVE_OUTLET_ID_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (isTenantScopeUuid(raw) && !ids.includes(raw.trim())) ids.push(raw.trim());
    } catch {}
  }
  try {
    const rawActive = localStorage.getItem(ACTIVE_OUTLET_STORAGE_KEY);
    if (rawActive) {
      const parsed = JSON.parse(rawActive);
      if (isTenantScopeUuid(parsed?.id) && !ids.includes(parsed.id.trim())) {
        ids.push(parsed.id.trim());
      }
    }
  } catch {}
  return ids;
}

function readStoredBusinessId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(ACTIVE_BUSINESS_STORAGE_KEY);
    return isTenantScopeUuid(raw) ? raw.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Persist a *verified* tenant scope. The `kebabschoicepos_active_outlet` object is merged,
 * not replaced: it also carries the address/phone captured when the outlet device was
 * provisioned, and dropping those would degrade the receipt header.
 */
function persistTenantScope(scope: {
  businessId?: string | null;
  outletId?: string | null;
  outletName?: string | null;
}): void {
  if (typeof window === "undefined") return;
  if (isTenantScopeUuid(scope.businessId)) {
    try {
      localStorage.setItem(ACTIVE_BUSINESS_STORAGE_KEY, scope.businessId.trim());
    } catch {}
  }
  if (!isTenantScopeUuid(scope.outletId)) return;
  const cleanOutletId = scope.outletId.trim();
  try {
    localStorage.setItem("kebabschoicepos_active_outlet_id", cleanOutletId);
    localStorage.setItem("kebabschoicepos_selected_outlet_id", cleanOutletId);
  } catch {}
  try {
    const rawActive = localStorage.getItem(ACTIVE_OUTLET_STORAGE_KEY);
    const existing = rawActive ? JSON.parse(rawActive) : null;
    const merged: Record<string, unknown> =
      existing && typeof existing === "object" ? existing : {};
    merged.id = cleanOutletId;
    if (scope.outletName) {
      merged.name = scope.outletName;
      merged.outlet_name = scope.outletName;
    }
    if (isTenantScopeUuid(scope.businessId)) {
      merged.business_id = scope.businessId.trim();
    }
    localStorage.setItem(ACTIVE_OUTLET_STORAGE_KEY, JSON.stringify(merged));
  } catch {}
  purgeReceiptSettingsCachesExcept({
    businessId: scope.businessId,
    outletId: cleanOutletId,
  });
  purgeOutletQrisCachesExcept(cleanOutletId);
}

let lastVerified: { key: string; at: number; scope: TenantScope } | null = null;
const POSITIVE_TTL_MS = 60_000;

/**
 * Resolve the tenant scope a write is allowed to use.
 *
 * Order of authority:
 * 1. `outlets.business_id` for the requested (or stored active) outlet — the DB truth.
 * 2. The requested/stored `businessId`, but only after confirming the business still exists.
 * 3. The first outlet of the signed-in user's tenant.
 *
 * When every lookup is unavailable (offline, RLS blocked) the best stored value is
 * returned so the POS degrades to offline operation instead of hard-failing. A wrong
 * `businessId` is corrected in `localStorage` so the stale archive value cannot be
 * written again by the next screen.
 */
export async function resolveTenantScope(
  params: { businessId?: string | null; outletId?: string | null } = {},
): Promise<TenantScope> {
  const requestedOutletId = isTenantScopeUuid(params.outletId) ? params.outletId.trim() : null;
  const requestedBusinessId = isTenantScopeUuid(params.businessId)
    ? params.businessId.trim()
    : null;
  const cacheKey = `${requestedBusinessId || "-"}|${requestedOutletId || "-"}`;
  if (
    lastVerified &&
    lastVerified.key === cacheKey &&
    Date.now() - lastVerified.at < POSITIVE_TTL_MS
  ) {
    return lastVerified.scope;
  }

  const storedBusinessId = readStoredBusinessId();
  const candidateOutletIds = requestedOutletId ? [requestedOutletId] : readStoredOutletIds();

  // 1. `outlets.business_id` is the source of truth.
  for (const outletId of candidateOutletIds) {
    try {
      const { data: outRow } = await supabase
        .from("outlets")
        .select("id, name, business_id")
        .eq("id", outletId)
        .maybeSingle();

      const decided = decideTenantScopeFromOutlet(outRow, requestedBusinessId);
      if (!decided?.businessId) continue;

      persistTenantScope(decided);
      if (decided.corrected) {
        console.warn(
          `[tenant-scope] business_id ${requestedBusinessId} tidak cocok dengan outlet ${outletId}; ` +
            `memakai ${decided.businessId} dari outlet.business_id.`,
        );
      }
      lastVerified = { key: cacheKey, at: Date.now(), scope: decided };
      return decided;
    } catch (err) {
      console.warn("[tenant-scope] Verifikasi outlet gagal:", err);
    }
  }

  // 2. No outlet verifiable: confirm the business still exists before trusting it.
  const businessToCheck = requestedBusinessId || storedBusinessId;
  if (businessToCheck) {
    try {
      const authUser = await resolveAuthenticatedUser().catch(() => null);
      const { data: bizRow } = await supabase
        .from("businesses")
        .select("id")
        .eq("id", businessToCheck)
        .maybeSingle();

      if (bizRow?.id) {
        let outletId: string | null = null;
        try {
          const { data: outletRow } = await supabase
            .from("outlets")
            .select("id")
            .eq("business_id", bizRow.id)
            .limit(1)
            .maybeSingle();
          outletId = outletRow?.id || null;
        } catch {}

        const scope: TenantScope = {
          businessId: bizRow.id,
          outletId,
          outletName: null,
          corrected: false,
        };
        persistTenantScope(scope);
        lastVerified = { key: cacheKey, at: Date.now(), scope };
        return scope;
      }

      if (authUser?.id) {
        // The cached business is gone (archived/deleted) — never write to it again.
        try {
          localStorage.removeItem(ACTIVE_BUSINESS_STORAGE_KEY);
        } catch {}
        console.warn(`[tenant-scope] business_id ${businessToCheck} tidak ditemukan; dibersihkan.`);
      }
    } catch (err) {
      // Offline or RLS blocked: keep the stored value so the POS does not hard-fail.
      console.warn("[tenant-scope] Verifikasi bisnis gagal, memakai nilai tersimpan:", err);
    }
  }

  return {
    businessId: requestedBusinessId || storedBusinessId,
    outletId: candidateOutletIds[0] || null,
    outletName: null,
    corrected: false,
  };
}

/** Test/reset hook: forget the short-lived verification cache. */
export function clearTenantScopeCache(): void {
  lastVerified = null;
}

export { decideTenantScopeFromOutlet, isStoredBusinessStillReachable };
