/**
 * Pencabutan akun perangkat POS lama dari `staff_profiles`.
 *
 * Di database produksi `staff_profiles.user_id` adalah NOT NULL, sehingga
 * `UPDATE staff_profiles SET user_id = NULL` gagal dengan Postgres 23502
 * (not-null violation). Pencabutan karena itu dilakukan dengan MENGHAPUS baris
 * untuk pasangan business_id + user_id, bukan menulis NULL.
 *
 * `staff_attendances.staff_id` mendeklarasikan `ON DELETE CASCADE` ke
 * `staff_profiles(id)`. Bila di produksi constraint itu belum terpasang dengan
 * cascade, DELETE akan ditolak FK (23503). Fallback amannya: hapus referensi
 * anak yang seharusnya ikut cascade, lalu ulangi DELETE — tetap tanpa NULL.
 */

export type RevokedStaffProfileOutcome = "deleted" | "failed" | "skipped";

/** Klien Supabase minimal yang dibutuhkan (admin/service-role). */
export type StaffProfileCleanupClient = {
  from: (table: string) => any;
};

const STAFF_ATTENDANCES_TABLE = "staff_attendances";

export function isForeignKeyViolation(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  const code = String(error?.code || "");
  const msg = String(error?.message || "").toLowerCase();
  return code === "23503" || msg.includes("foreign key") || msg.includes("still referenced");
}

/**
 * Hapus staff_profiles milik akun perangkat yang dicabut di dalam satu bisnis.
 * Mengembalikan hasil per userId supaya pemanggil bisa memverifikasi/melog.
 */
export async function deleteRevokedStaffProfiles(
  admin: StaffProfileCleanupClient,
  params: { businessId: string; userIds?: string[] },
): Promise<Record<string, RevokedStaffProfileOutcome>> {
  const businessId = String(params.businessId || "");
  const userIds = Array.from(
    new Set((params.userIds || []).map((id) => String(id || "").trim()).filter(Boolean)),
  );
  const outcomes: Record<string, RevokedStaffProfileOutcome> = {};
  if (!businessId) return outcomes;

  for (const userId of userIds) {
    try {
      const deleteProfileRows = () =>
        admin
          .from("staff_profiles")
          .delete()
          .eq("business_id", businessId)
          .eq("user_id", userId);

      const { error: deleteError } = await deleteProfileRows();

      if (!deleteError) {
        outcomes[userId] = "deleted";
        continue;
      }

      if (!isForeignKeyViolation(deleteError)) {
        console.error("[revoke-device] staff_profiles delete error:", deleteError);
        outcomes[userId] = "failed";
        continue;
      }

      // FK tanpa cascade: bersihkan referensi anak lalu ulangi DELETE.
      const { data: profileRows } = await admin
        .from("staff_profiles")
        .select("id")
        .eq("business_id", businessId)
        .eq("user_id", userId);
      const profileIds = (profileRows ?? [])
        .map((row: { id?: string } | null) => String(row?.id || ""))
        .filter(Boolean);

      if (profileIds.length > 0) {
        const { error: childError } = await admin
          .from(STAFF_ATTENDANCES_TABLE)
          .delete()
          .in("staff_id", profileIds);
        if (childError) {
          console.warn("[revoke-device] staff_attendances fallback error:", childError);
        }
      }

      const { error: retryError } = await deleteProfileRows();
      if (retryError) {
        console.error("[revoke-device] staff_profiles FK fallback failed:", retryError);
        outcomes[userId] = "failed";
        continue;
      }
      outcomes[userId] = "deleted";
    } catch (err) {
      console.error("[revoke-device] staff_profiles cleanup failed:", err);
      outcomes[userId] = "failed";
    }
  }

  return outcomes;
}
