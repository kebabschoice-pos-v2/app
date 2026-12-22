import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentBusinessIds } from "@/services/outlet.service";
import {
  normalizeVoucherCode,
  type VoucherRecord,
} from "@/lib/loyalty-voucher";

export type VoucherInput = {
  code: string;
  name: string;
  discount_type: "percent" | "fixed";
  discount_value: number;
  min_order_amount?: number;
  max_discount_amount?: number | null;
  valid_from?: string | null;
  valid_until?: string | null;
  usage_limit?: number | null;
  is_active?: boolean;
  outlet_id?: string | null;
};

function isMissingSchemaError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = String(err.message || "").toLowerCase();
  return (
    err.code === "PGRST204" ||
    err.code === "PGRST205" ||
    err.code === "42P01" ||
    msg.includes("schema cache") ||
    msg.includes("does not exist")
  );
}

function mapRow(row: any): VoucherRecord {
  return {
    id: row.id,
    business_id: row.business_id,
    outlet_id: row.outlet_id ?? null,
    code: row.code,
    name: row.name,
    discount_type: row.discount_type,
    discount_value: Number(row.discount_value) || 0,
    min_order_amount: Number(row.min_order_amount) || 0,
    max_discount_amount:
      row.max_discount_amount != null ? Number(row.max_discount_amount) : null,
    valid_from: row.valid_from,
    valid_until: row.valid_until,
    usage_limit: row.usage_limit != null ? Number(row.usage_limit) : null,
    used_count: Number(row.used_count) || 0,
    is_active: row.is_active !== false,
  };
}

export async function listVouchers(businessId?: string): Promise<VoucherRecord[]> {
  const { primaryId } = await resolveCurrentBusinessIds(businessId);
  const { data, error } = await supabase
    .from("vouchers" as any)
    .select("*")
    .eq("business_id", primaryId)
    .order("created_at", { ascending: false });
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  return (data || []).map(mapRow);
}

export async function fetchVoucherByCode(
  code: string,
  businessId?: string,
): Promise<VoucherRecord | null> {
  const normalized = normalizeVoucherCode(code);
  if (!normalized) return null;
  const { primaryId } = await resolveCurrentBusinessIds(businessId);
  const { data, error } = await supabase
    .from("vouchers" as any)
    .select("*")
    .eq("business_id", primaryId)
    .eq("code", normalized)
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error)) return null;
    console.warn("[voucher.service] fetchByCode:", error);
    return null;
  }
  return data ? mapRow(data) : null;
}

export async function createVoucher(input: VoucherInput, businessId?: string): Promise<VoucherRecord> {
  const { primaryId } = await resolveCurrentBusinessIds(businessId);
  const payload = {
    business_id: primaryId,
    outlet_id: input.outlet_id ?? null,
    code: normalizeVoucherCode(input.code),
    name: input.name.trim(),
    discount_type: input.discount_type,
    discount_value: input.discount_value,
    min_order_amount: input.min_order_amount ?? 0,
    max_discount_amount: input.max_discount_amount ?? null,
    valid_from: input.valid_from ?? null,
    valid_until: input.valid_until ?? null,
    usage_limit: input.usage_limit ?? null,
    is_active: input.is_active !== false,
    used_count: 0,
  };
  const { data, error } = await supabase
    .from("vouchers" as any)
    .insert(payload as any)
    .select("*")
    .single();
  if (error) throw error;
  return mapRow(data);
}

export async function updateVoucher(
  id: string,
  input: Partial<VoucherInput>,
): Promise<VoucherRecord> {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.code !== undefined) patch.code = normalizeVoucherCode(input.code);
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.discount_type !== undefined) patch.discount_type = input.discount_type;
  if (input.discount_value !== undefined) patch.discount_value = input.discount_value;
  if (input.min_order_amount !== undefined) patch.min_order_amount = input.min_order_amount;
  if (input.max_discount_amount !== undefined) patch.max_discount_amount = input.max_discount_amount;
  if (input.valid_from !== undefined) patch.valid_from = input.valid_from;
  if (input.valid_until !== undefined) patch.valid_until = input.valid_until;
  if (input.usage_limit !== undefined) patch.usage_limit = input.usage_limit;
  if (input.is_active !== undefined) patch.is_active = input.is_active;
  if (input.outlet_id !== undefined) patch.outlet_id = input.outlet_id;

  const { data, error } = await supabase
    .from("vouchers" as any)
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  return mapRow(data);
}

export async function deleteVoucher(id: string): Promise<void> {
  const { error } = await supabase.from("vouchers" as any).delete().eq("id", id);
  if (error) throw error;
}

export async function incrementVoucherUsedCount(
  voucherId: string,
  businessId?: string,
): Promise<void> {
  if (!voucherId) return;

  // 1. Jalur atomik (RPC): satu UPDATE ... used_count = used_count + 1 AND
  //    (usage_limit IS NULL OR used_count < usage_limit) — bebas race
  //    read-modify-write saat dua checkout memakai voucher yang sama.
  const rpcRes = await supabase.rpc("increment_voucher_used_count" as any, {
    p_voucher_id: voucherId,
  });
  const rpcErr = rpcRes.error as
    | { message?: string; code?: string }
    | null
    | undefined;
  if (!rpcErr) {
    void businessId;
    return;
  }

  // RPC belum ada (migrasi belum diterapkan) → fallback ke UPDATE lama, dengan
  // peringatan jelas. Fallback lain tidak boleh diam-diam dianggap atomic.
  const rpcMissing =
    isMissingSchemaError(rpcErr) ||
    String(rpcErr.message || "").toLowerCase().includes("could not find the function") ||
    String(rpcErr.message || "").toLowerCase().includes("increment_voucher_used_count");
  if (!rpcMissing) {
    console.warn("[voucher.service] increment_voucher_used_count RPC error:", rpcErr);
  }

  const voucher = await supabase
    .from("vouchers" as any)
    .select("used_count, business_id")
    .eq("id", voucherId)
    .maybeSingle();
  if (voucher.error || !voucher.data) {
    if (isMissingSchemaError(voucher.error)) return;
    return;
  }
  const row = voucher.data as unknown as { used_count?: number | string | null };
  const used = Number(row.used_count) || 0;
  const { error } = await supabase
    .from("vouchers" as any)
    .update({ used_count: used + 1, updated_at: new Date().toISOString() })
    .eq("id", voucherId);
  if (error && !isMissingSchemaError(error)) {
    console.warn("[voucher.service] increment used_count:", error);
  }
  void businessId;
}

export async function incrementVoucherUsedCountByCode(
  code: string,
  businessId?: string,
): Promise<void> {
  const v = await fetchVoucherByCode(code, businessId);
  if (!v?.id) return;
  await incrementVoucherUsedCount(v.id, businessId);
}
