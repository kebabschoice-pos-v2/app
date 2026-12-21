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
export interface LiveOutletRowPatch {
  updated_at: string;
  name?: string;
  code?: string;
  address?: string | null;
  phone?: string | null;
  is_active?: boolean;
}

/** Kolom aman untuk UPDATE/INSERT di schema live Singapore (tanpa `active` / `timezone`). */
export function buildLiveOutletRowPatch(input: {
  name?: string;
  code?: string;
  address?: string | null;
  phone?: string | null;
  isActive?: boolean;
}): LiveOutletRowPatch {
  const patch: LiveOutletRowPatch = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.code !== undefined) patch.code = input.code;
  if (input.address !== undefined) patch.address = input.address;
  if (input.phone !== undefined) patch.phone = input.phone;
  if (input.isActive !== undefined) patch.is_active = input.isActive;
  return patch;
}

export function isPostgrestMissingColumnError(error: {
  message?: string;
  code?: string;
}): boolean {
  const msg = String(error?.message || "").toLowerCase();
  return (
    msg.includes("column") ||
    msg.includes("schema cache") ||
    error?.code === "PGRST204" ||
    error?.code === "42703"
  );
}

export function formatSupabaseError(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const e = error as { message?: string; details?: string; hint?: string; code?: string };
    const parts = [e.message, e.details, e.hint, e.code ? `(${e.code})` : ""].filter(Boolean);
    if (parts.length > 0) return parts.join(" — ");
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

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