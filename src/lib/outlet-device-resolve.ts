import type { SupabaseClient } from "@supabase/supabase-js";
import { outletSettingsGrantDeviceAccess } from "@/lib/outlet-device-access";

export type MatchedOutletDeviceAccount = {
  id: string;
  name?: string;
  business_id: string;
  settings?: Record<string, unknown> | null;
};

/**
 * Cari outlet terminal (outlet_login_email / outlet_login_account) tanpa menarik
 * seluruh tabel outlets global — batasi ke bisnis yang sudah diketahui atau cap baris.
 */
export async function findOutletDeviceAccount(
  supabase: SupabaseClient,
  userId: string,
  email: string,
  scopedBusinessIds: string[] = [],
): Promise<MatchedOutletDeviceAccount | null> {
  const uniqueBizIds = Array.from(new Set(scopedBusinessIds.filter(Boolean)));
  let query = supabase
    .from("outlets")
    .select("id, name, business_id, settings")
    .order("created_at", { ascending: true });

  if (uniqueBizIds.length > 0) {
    query = query.in("business_id", uniqueBizIds);
  } else {
    query = query.limit(100);
  }

  const { data: outletRows } = await query;
  if (!outletRows?.length) return null;

  const matched = outletRows.find((o: any) =>
    outletSettingsGrantDeviceAccess(o?.settings, userId, email),
  );
  if (!matched?.business_id) return null;
  return matched as MatchedOutletDeviceAccount;
}