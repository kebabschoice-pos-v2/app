/**
 * Penyimpanan biometrik wajah permanen di Supabase (`public.staff_profiles.face_descriptor`)
 * dengan `localStorage` hanya sebagai cache offline.
 *
 * Kenapa modul ini ada (akar masalah "wajah hilang saat update APK"):
 *   1. `updateHRStaffProfile` menulis ke baris `staff_profiles` milik `business_id`
 *      hasil `resolveBusinessId()`. Untuk akun terminal POS cabang, fungsi itu
 *      mengembalikan business yang dimiliki / pertama ditemukan — yang bisa jadi
 *      BUKAN business pemilik outlet cabang tersebut. Akibatnya descriptor
 *      tersimpan di baris yang salah (mis. business HQ) sementara halaman absensi
 *      membaca baris cabang yang `face_descriptor`-nya masih NULL.
 *   2. Tanpa kolom/baris yang benar di server, satu-satunya salinan descriptor
 *      ada di `localStorage`. Update APK / ganti tablet / clear storage =
 *      descriptor hilang, karyawan diminta daftar wajah ulang.
 *
 * Modul ini menulis descriptor ke SEMUA baris `staff_profiles` milik `user_id`
 * tersebut (lintas business_id) dan ke baris baru pada business outlet aktif bila
 * belum ada, lalu MEMBACA ULANG dari server untuk memastikan persist benar-benar
 * terjadi. Kegagalan server dilaporkan sebagai error — tidak pernah ditelan diam-diam.
 */

import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentBusinessIds } from "./outlet.service";
import {
  FACE_DESCRIPTOR_LENGTH,
  isValidFaceDescriptor,
  parseFaceDescriptor,
} from "@/lib/face-biometrics";

export interface PersistedFaceDescriptor {
  userId: string;
  descriptor: number[];
  businessId: string | null;
  rowId: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidStaffUserId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function looksLikeColumnMissingError(message?: string | null): boolean {
  const m = String(message || "").toLowerCase();
  return (
    m.includes("face_descriptor") &&
    (m.includes("does not exist") ||
      m.includes("could not find") ||
      m.includes("schema cache") ||
      m.includes("column"))
  );
}

/** Pesan error yang bisa ditampilkan langsung ke kasir. */
export class FaceDescriptorPersistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FaceDescriptorPersistError";
  }
}

async function resolveOutletBusinessId(outletId?: string | null): Promise<string | null> {
  if (!outletId || !UUID_PATTERN.test(outletId)) return null;
  try {
    const { data } = await supabase
      .from("outlets")
      .select("business_id")
      .eq("id", outletId)
      .maybeSingle();
    const bizId = (data as { business_id?: string } | null)?.business_id;
    return bizId && UUID_PATTERN.test(bizId) ? bizId : null;
  } catch {
    return null;
  }
}

/**
 * Simpan descriptor ke Supabase. Wajib dipanggil dengan outlet aktif agar baris
 * pada business pemilik outlet cabang ikut terisi.
 *
 * @throws FaceDescriptorPersistError bila server tidak menerima descriptor.
 */
export async function persistFaceDescriptor(params: {
  userId: string;
  fullName?: string | null;
  descriptor: number[];
  businessId?: string | null;
  outletId?: string | null;
}): Promise<PersistedFaceDescriptor> {
  const { userId, descriptor, outletId } = params;
  const fullName = String(params.fullName || "").trim();

  if (!isValidStaffUserId(userId)) {
    throw new FaceDescriptorPersistError(
      "ID karyawan tidak valid (harus UUID). Wajah belum dapat disimpan permanen ke server.",
    );
  }
  if (!isValidFaceDescriptor(descriptor)) {
    throw new FaceDescriptorPersistError(
      `Vektor wajah tidak valid: harus tepat ${FACE_DESCRIPTOR_LENGTH} angka finite. Wajah belum tersimpan.`,
    );
  }

  const outletBizId = await resolveOutletBusinessId(outletId);
  const preferredBizId =
    outletBizId ||
    (params.businessId && UUID_PATTERN.test(params.businessId) ? params.businessId : null);

  const resolvedIds = await resolveCurrentBusinessIds(params.businessId || undefined, outletId || null)
    .then((r) => r.allIds)
    .catch(() => [] as string[]);
  const targetBusinessIds = new Set<string>();
  if (preferredBizId) targetBusinessIds.add(preferredBizId);
  for (const id of resolvedIds) {
    if (UUID_PATTERN.test(id)) targetBusinessIds.add(id);
  }

  // Semua baris milik karyawan ini, lintas business, ikut diperbarui supaya
  // descriptor tidak "hilang" ketika halaman membaca business lain.
  const { data: allRows, error: readErr } = await (supabase
    .from("staff_profiles" as any)
    .select("id, business_id, outlet_id, full_name, face_descriptor")
    .eq("user_id", userId) as any);

  if (readErr) {
    if (looksLikeColumnMissingError(readErr.message)) {
      throw new FaceDescriptorPersistError(
        "Kolom staff_profiles.face_descriptor belum ada di database produksi. Jalankan migrasi face descriptor terlebih dahulu.",
      );
    }
    throw new FaceDescriptorPersistError(
      `Gagal membaca data karyawan dari server: ${readErr.message}`,
    );
  }

  const rows = (Array.isArray(allRows) ? allRows : []) as unknown as Array<{
    id: string;
    business_id: string | null;
    outlet_id: string | null;
    full_name: string | null;
  }>;

  for (const row of rows) {
    if (row?.business_id && UUID_PATTERN.test(row.business_id)) {
      targetBusinessIds.add(row.business_id);
    }
  }

  let persistedRowId: string | null = null;
  let persistedBizId: string | null = preferredBizId;
  let lastError: string | null = null;

  // 1. Perbarui setiap baris yang sudah ada untuk user_id ini.
  for (const row of rows) {
    if (!row?.id) continue;
    const { error } = await supabase
      .from("staff_profiles" as any)
      .update({ face_descriptor: descriptor, updated_at: new Date().toISOString() })
      .eq("id", row.id);

    if (error) {
      if (looksLikeColumnMissingError(error.message)) {
        throw new FaceDescriptorPersistError(
          "Kolom staff_profiles.face_descriptor belum ada di database produksi. Jalankan migrasi face descriptor terlebih dahulu.",
        );
      }
      lastError = error.message;
      continue;
    }
    if (!persistedRowId) {
      persistedRowId = row.id;
      persistedBizId = row.business_id || preferredBizId;
    }
  }

  // 2. Pastikan baris pada business outlet aktif ada dan terisi.
  if (preferredBizId && !rows.some((r) => r?.business_id === preferredBizId)) {
    const outletForRow = outletId && UUID_PATTERN.test(outletId) ? outletId : null;
    const { data: inserted, error: insErr } = await supabase
      .from("staff_profiles" as any)
      .insert({
        user_id: userId,
        business_id: preferredBizId,
        outlet_id: outletForRow,
        full_name: fullName || "Karyawan",
        role: "cashier",
        employment_status: "Tetap",
        face_descriptor: descriptor,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select("id")
      .maybeSingle();

    if (insErr) {
      if (looksLikeColumnMissingError(insErr.message)) {
        throw new FaceDescriptorPersistError(
          "Kolom staff_profiles.face_descriptor belum ada di database produksi. Jalankan migrasi face descriptor terlebih dahulu.",
        );
      }
      lastError = insErr.message;
    } else if ((inserted as any)?.id) {
      persistedRowId = persistedRowId || (inserted as any).id;
      persistedBizId = preferredBizId;
    }
  }

  // 3. Verifikasi baca-ulang dari server: descriptor HARUS benar-benar tersimpan.
  const { data: verifyRows, error: verifyErr } = await (supabase
    .from("staff_profiles" as any)
    .select("id, business_id, face_descriptor")
    .eq("user_id", userId) as any);

  if (verifyErr) {
    throw new FaceDescriptorPersistError(
      `Wajah gagal diverifikasi tersimpan di server: ${verifyErr.message}`,
    );
  }

  const verified = ((Array.isArray(verifyRows) ? verifyRows : []) as unknown as Array<{
    id: string;
    business_id: string | null;
    face_descriptor: unknown;
  }>).find((r) => parseFaceDescriptor(r?.face_descriptor) !== null);

  if (!verified) {
    throw new FaceDescriptorPersistError(
      lastError
        ? `Wajah gagal disimpan permanen ke server: ${lastError}`
        : "Wajah gagal disimpan permanen ke server. Periksa koneksi internet lalu daftarkan ulang.",
    );
  }

  return {
    userId,
    descriptor,
    businessId: verified.business_id || persistedBizId || null,
    rowId: verified.id || persistedRowId,
  };
}

/** Hapus descriptor dari semua baris karyawan ini di server. */
export async function clearPersistedFaceDescriptor(userId: string): Promise<boolean> {
  if (!isValidStaffUserId(userId)) return false;
  const { error } = await supabase
    .from("staff_profiles" as any)
    .update({ face_descriptor: null, updated_at: new Date().toISOString() })
    .eq("user_id", userId);
  if (error) {
    console.error("[clearPersistedFaceDescriptor] Gagal menghapus descriptor:", error.message);
    return false;
  }
  return true;
}

export interface RemoteFaceDescriptorRow {
  userId: string;
  fullName: string;
  outletId: string | null;
  businessId: string | null;
  descriptor: number[];
}

/**
 * Muat ulang SELURUH descriptor karyawan dari Supabase (sumber kebenaran).
 * Dipakai setiap halaman absensi dibuka, sehingga update APK / ganti tablet
 * tidak pernah memaksa karyawan mendaftar wajah ulang.
 */
export async function loadFaceDescriptorsFromServer(params: {
  businessIds: string[];
  outletId?: string | null;
}): Promise<RemoteFaceDescriptorRow[]> {
  const bizIds = Array.from(
    new Set((params.businessIds || []).filter((id) => id && UUID_PATTERN.test(id))),
  );

  const queries: PromiseLike<{ data: unknown; error: { message: string } | null }>[] = [];

  if (bizIds.length > 0) {
    queries.push(
      supabase
        .from("staff_profiles" as any)
        .select("user_id, full_name, outlet_id, business_id, face_descriptor")
        .in("business_id", bizIds) as any,
    );
  }
  if (params.outletId && UUID_PATTERN.test(params.outletId)) {
    queries.push(
      supabase
        .from("staff_profiles" as any)
        .select("user_id, full_name, outlet_id, business_id, face_descriptor")
        .eq("outlet_id", params.outletId) as any,
    );
  }

  if (queries.length === 0) return [];

  const results = await Promise.all(
    queries.map((q) =>
      Promise.resolve(q).catch((err: unknown) => ({
        data: null,
        error: { message: err instanceof Error ? err.message : String(err) },
      })),
    ),
  );

  const byUser = new Map<string, RemoteFaceDescriptorRow>();

  for (const res of results) {
    if (!res || res.error || !Array.isArray(res.data)) continue;
    for (const raw of res.data as Array<Record<string, unknown>>) {
      const userId = typeof raw.user_id === "string" ? raw.user_id : "";
      if (!isValidStaffUserId(userId)) continue;
      const descriptor = parseFaceDescriptor(raw.face_descriptor);
      if (!descriptor) continue;
      // Baris pertama menang (business/outlet resmi lebih diprioritaskan).
      if (byUser.has(userId)) continue;
      byUser.set(userId, {
        userId,
        fullName: String(raw.full_name || ""),
        outletId: (raw.outlet_id as string | null) ?? null,
        businessId: (raw.business_id as string | null) ?? null,
        descriptor,
      });
    }
  }

  return Array.from(byUser.values());
}

/**
 * Sinkronkan hasil muat server ke cache localStorage supaya absensi berikutnya
 * tetap bisa diverifikasi saat offline.
 */
export function syncFaceCacheFromServer(
  rows: RemoteFaceDescriptorRow[],
  saveCached: (userId: string, fullName: string, descriptor: number[]) => void,
): number {
  let count = 0;
  for (const row of rows) {
    if (!isValidFaceDescriptor(row.descriptor)) continue;
    try {
      saveCached(row.userId, row.fullName, row.descriptor);
      count++;
    } catch {}
  }
  return count;
}
