import { resolveActivePosOutletName } from "./receipt-settings-cache.ts";
import { decideTenantScopeFromOutlet } from "./tenant-scope-core.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isShiftValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export interface InitialShiftContext {
  businessId: string | null;
  outletId: string | null;
  outletName: string;
}

/**
 * Synchronously resolves initial `businessId`, `outletId`, and `outletName` from:
 * 1. Passed `snapshot` prop (`snapshot.businessId` / matched outlet `business_id`)
 * 2. `kebabschoicepos_active_outlet` in `localStorage` (`matchedOutletAccount.business_id`)
 * 3. `kebabschoicepos_swr_snapshot_v1` in `localStorage`
 * 4. `kebabschoicepos_business_identity` / `kebabschoicepos_active_business_id` / `kebabschoicepos_receipt_settings_active`
 */
export function readInitialShiftContext(snapshotProp?: any): InitialShiftContext {
  let businessId: string | null = isShiftValidUuid(snapshotProp?.businessId)
    ? snapshotProp.businessId
    : null;
  let outletId: string | null = isShiftValidUuid(snapshotProp?.assignedOutletId)
    ? snapshotProp.assignedOutletId
    : null;
  let outletName = "";

  if (Array.isArray(snapshotProp?.outlets) && snapshotProp.outlets.length > 0) {
    const matchedFromSnap = outletId
      ? snapshotProp.outlets.find((o: any) => o?.id === outletId)
      : snapshotProp.outlets.length === 1
        ? snapshotProp.outlets[0]
        : null;
    if (matchedFromSnap) {
      // The matched outlet's own `business_id` outranks a stale cached `businessId`:
      // an archived/consolidated business left in localStorage or the SWR snapshot
      // must never be written into `pos_shifts.business_id` again.
      if (isShiftValidUuid(matchedFromSnap.business_id)) {
        businessId = matchedFromSnap.business_id;
      }
      if (!outletId && isShiftValidUuid(matchedFromSnap.id)) {
        outletId = matchedFromSnap.id;
      }
      if (matchedFromSnap.name) {
        outletName = String(matchedFromSnap.name);
      }
    }
  }

  if (typeof window !== "undefined") {
    try {
      const storedOid =
        localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
        localStorage.getItem("kebabschoicepos_active_outlet_id");
      if (!outletId && isShiftValidUuid(storedOid)) {
        outletId = storedOid;
      }

      const rawActiveOutlet = localStorage.getItem("kebabschoicepos_active_outlet");
      if (rawActiveOutlet) {
        const parsedOut = JSON.parse(rawActiveOutlet);
        if (!outletId && isShiftValidUuid(parsedOut?.id)) {
          outletId = parsedOut.id;
        }
        if (isShiftValidUuid(parsedOut?.business_id)) {
          businessId = parsedOut.business_id;
        }
        if (!outletName && (parsedOut?.name || parsedOut?.outlet_name)) {
          outletName = String(parsedOut.name || parsedOut.outlet_name);
        }
      }
    } catch {}

    try {
      const rawSwr = localStorage.getItem("kebabschoicepos_swr_snapshot_v1");
      if (rawSwr) {
        const parsedSwr = JSON.parse(rawSwr);
        const snap = parsedSwr?.snapshot;
        if (!businessId && isShiftValidUuid(snap?.businessId)) {
          businessId = snap.businessId;
        }
        if (!outletId && isShiftValidUuid(snap?.assignedOutletId)) {
          outletId = snap.assignedOutletId;
        }
        if (Array.isArray(snap?.outlets)) {
          const matchedSwrOut = outletId
            ? snap.outlets.find((o: any) => o?.id === outletId)
            : snap.outlets.length === 1
              ? snap.outlets[0]
              : null;
          if (matchedSwrOut) {
            if (isShiftValidUuid(matchedSwrOut.business_id)) {
              businessId = matchedSwrOut.business_id;
            }
            if (!outletName && (matchedSwrOut.name || matchedSwrOut.outlet_name)) {
              outletName = String(matchedSwrOut.name || matchedSwrOut.outlet_name);
            }
          }
        }
      }
    } catch {}

    if (!businessId) {
      try {
        const rawIdentity = localStorage.getItem("kebabschoicepos_business_identity");
        if (rawIdentity) {
          const parsedId = JSON.parse(rawIdentity);
          if (isShiftValidUuid(parsedId?.businessId)) {
            businessId = parsedId.businessId;
          }
        }
      } catch {}
    }

    if (!businessId) {
      const savedActiveBid = localStorage.getItem("kebabschoicepos_active_business_id");
      if (isShiftValidUuid(savedActiveBid)) {
        businessId = savedActiveBid;
      }
    }

    if (!businessId) {
      try {
        const rawReceipt = localStorage.getItem("kebabschoicepos_receipt_settings_active");
        if (rawReceipt) {
          const parsedRec = JSON.parse(rawReceipt);
          if (isShiftValidUuid(parsedRec?.business_id)) {
            businessId = parsedRec.business_id;
          }
        }
      } catch {}
    }
  }

  const cleanedOutletName =
    resolveActivePosOutletName(outletName, outletId) || outletName || "Outlet Utama";

  return {
    businessId,
    outletId,
    outletName: cleanedOutletName,
  };
}

export async function resolveShiftContextOnDemand(params: {
  snapshot?: any;
  currentBusinessId?: string | null;
  currentOutletId?: string | null;
  currentOutletName?: string | null;
  inFlightPromise?: Promise<{
    businessId?: string | null;
    outletId?: string | null;
    outletName?: string | null;
    userId?: string | null;
  }> | null;
  remoteResolver?: () => Promise<{
    businessId?: string | null;
    outletId?: string | null;
    outletName?: string | null;
    userId?: string | null;
  }>;
}): Promise<{
  businessId: string | null;
  outletId: string | null;
  outletName: string;
  userId: string | null;
}> {
  const syncCtx = readInitialShiftContext(params.snapshot);
  let resolvedBid: string | null = isShiftValidUuid(params.currentBusinessId)
    ? params.currentBusinessId!
    : syncCtx.businessId;
  let resolvedOid: string | null = isShiftValidUuid(params.currentOutletId)
    ? params.currentOutletId!
    : syncCtx.outletId;
  let resolvedOname: string =
    resolveActivePosOutletName(params.currentOutletName, resolvedOid) ||
    syncCtx.outletName ||
    "Outlet Utama";
  let resolvedUid: string | null = null;

  if (!isShiftValidUuid(resolvedBid) && params.inFlightPromise) {
    try {
      const inFlightRes = await params.inFlightPromise;
      if (isShiftValidUuid(inFlightRes?.businessId)) resolvedBid = inFlightRes!.businessId!;
      if (inFlightRes?.outletId && inFlightRes.outletId !== "default") {
        resolvedOid = inFlightRes.outletId;
      }
      if (inFlightRes?.outletName && inFlightRes.outletName !== "Outlet Utama") {
        resolvedOname = inFlightRes.outletName;
      }
      if (inFlightRes?.userId) resolvedUid = inFlightRes.userId;
    } catch {}
  }

  if (!isShiftValidUuid(resolvedBid) && params.remoteResolver) {
    try {
      const remoteRes = await params.remoteResolver();
      if (isShiftValidUuid(remoteRes?.businessId)) resolvedBid = remoteRes!.businessId!;
      if (remoteRes?.outletId && remoteRes.outletId !== "default") {
        resolvedOid = remoteRes.outletId;
      }
      if (remoteRes?.outletName && remoteRes.outletName !== "Outlet Utama") {
        resolvedOname = remoteRes.outletName;
      }
      if (remoteRes?.userId) resolvedUid = remoteRes.userId;
    } catch {}
  }

  // Final arbitration: when the caller supplied the snapshot's outlet rows, the matched
  // outlet's `business_id` outranks a `business_id` cached in localStorage / the SWR
  // snapshot / a parent prop. A stale value from an archived or deleted business must
  // never reach `pos_shifts.business_id`. (The DB-authoritative check for values that are
  // not present in the snapshot happens in resolveShiftBusinessAndOutlet / handleOpenShift.)
  if (Array.isArray(params.snapshot?.outlets) && resolvedOid) {
    const matchedOutlet = params.snapshot.outlets.find((o: any) => o?.id === resolvedOid);
    const decided = decideTenantScopeFromOutlet(matchedOutlet, resolvedBid);
    if (decided?.businessId && decided.businessId !== resolvedBid) {
      console.warn(
        `[pos-shift-context] business_id ${resolvedBid} diganti ${decided.businessId} sesuai outlet.business_id.`,
      );
      resolvedBid = decided.businessId;
    }
    if (decided?.outletName && decided.outletName !== "Outlet Utama") {
      resolvedOname = decided.outletName;
    }
  }

  return {
    businessId: resolvedBid,
    outletId: resolvedOid,
    outletName: resolvedOname,
    userId: resolvedUid,
  };
}
