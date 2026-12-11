import { supabase } from "@/integrations/supabase/client";
import { isLikelyNetworkError, isShiftClientId } from "@/lib/network-errors";
import {
  queueOfflineShiftCashierPatch,
  queueOfflineShiftClose,
  queueOfflineShiftUpsert,
} from "@/services/offline-sync-operations";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isShiftUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export async function persistMidShiftCashierChange(input: {
  businessId: string;
  outletId?: string | null;
  shiftId: string;
  clientShiftId?: string | null;
  cashierName: string;
  cashierId?: string | null;
  handoverNote?: string | null;
}): Promise<void> {
  const patch = {
    cashier_name: input.cashierName,
    cashier_id: input.cashierId || null,
    notes: input.handoverNote || null,
    updated_at: new Date().toISOString(),
  };
  const idempotency = `cashier_patch_${input.shiftId}_${Date.now()}`;

  if (!isShiftUuid(input.shiftId)) {
    await queueOfflineShiftCashierPatch({
      idempotency_key: idempotency,
      business_id: input.businessId,
      outlet_id: input.outletId,
      client_shift_id: isShiftClientId(input.shiftId) ? input.shiftId : input.clientShiftId,
      shift_id: input.shiftId,
      payload: patch,
    });
    return;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    await queueOfflineShiftCashierPatch({
      idempotency_key: idempotency,
      business_id: input.businessId,
      outlet_id: input.outletId,
      shift_id: input.shiftId,
      payload: patch,
    });
    return;
  }

  try {
    const { error } = await supabase
      .from("pos_shifts" as any)
      .update(patch as never)
      .eq("id", input.shiftId)
      .eq("business_id", input.businessId);
    if (error) {
      if (isLikelyNetworkError(error)) {
        await queueOfflineShiftCashierPatch({
          idempotency_key: idempotency,
          business_id: input.businessId,
          outlet_id: input.outletId,
          shift_id: input.shiftId,
          payload: patch,
        });
      } else {
        console.warn("[pos-shift-remote] patch kasir gagal:", error.message);
      }
    }
  } catch (err: any) {
    if (isLikelyNetworkError(err)) {
      await queueOfflineShiftCashierPatch({
        idempotency_key: idempotency,
        business_id: input.businessId,
        outlet_id: input.outletId,
        shift_id: input.shiftId,
        payload: patch,
      });
    }
  }
}

export async function queueOfflineShiftOpenFromTablet(input: {
  businessId: string;
  outletId?: string | null;
  clientShiftId: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineShiftUpsert({
    idempotency_key: `shift_open_${input.clientShiftId}`,
    business_id: input.businessId,
    outlet_id: input.outletId,
    client_shift_id: input.clientShiftId,
    payload: input.payload,
  });
}

export async function queueOfflineShiftCloseFromTablet(input: {
  businessId: string;
  outletId?: string | null;
  clientShiftId: string;
  shiftId?: string | null;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineShiftClose({
    idempotency_key: `shift_close_${input.clientShiftId}`,
    business_id: input.businessId,
    outlet_id: input.outletId,
    client_shift_id: input.clientShiftId,
    payload: { ...input.payload, client_shift_id: input.clientShiftId, shift_id: input.shiftId },
  });
}
