/**
 * Kolom `public.outlets` di Supabase Singapore (live) memakai `is_active`, bukan `active`/`status`.
 * Memilih kolom yang tidak ada membuat seluruh query gagal (42703) dan UI menampilkan nol cabang.
 */
export const OUTLETS_LIST_SELECT =
  "id,name,code,address,is_active,business_id,phone,created_at";

export const OUTLETS_LIST_WITH_SETTINGS_SELECT =
  "id,name,code,address,is_active,business_id,phone,created_at,settings";

export const OUTLETS_SETTINGS_LIGHT_SELECT = "id,name,settings,is_active";

/** Map baris DB → bentuk yang dipakai UI (kompatibel `active`/`status` legacy). */
export function mapOutletRowFromDb<T extends Record<string, unknown>>(
  row: T | null | undefined,
): T & { active: boolean; status: string } {
  if (!row) {
    return { active: true, status: "active" } as T & { active: boolean; status: string };
  }
  const isActive = row.active !== false && row.is_active !== false;
  return {
    ...row,
    active: row.active ?? isActive,
    status:
      typeof row.status === "string" && row.status
        ? row.status
        : isActive
          ? "active"
          : "inactive",
  } as T & { active: boolean; status: string };
}