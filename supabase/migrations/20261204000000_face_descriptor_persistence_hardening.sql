-- ============================================================================
-- Migration: Face descriptor persistence hardening (idempotent, safe to re-run)
--
-- Tujuan:
--   1. Pastikan `public.staff_profiles.face_descriptor` benar-benar ada di
--      produksi sebagai jsonb.
--   2. Backfill descriptor yang dulu tersimpan di `outlets.settings`
--      (hr_profiles / outlet_staff_roster) ke `staff_profiles`, supaya karyawan
--      tidak perlu daftar wajah ulang setelah update APK.
--   3. Pastikan RLS mengizinkan akun kasir cabang membaca & memperbarui
--      descriptor karyawan cabangnya SENDIRI (tidak lintas tenant).
--
-- Tidak ada DROP kolom, tidak ada DELETE data.
-- ============================================================================

-- 1. Kolom descriptor ---------------------------------------------------------
ALTER TABLE public.staff_profiles
  ADD COLUMN IF NOT EXISTS face_descriptor jsonb;

COMMENT ON COLUMN public.staff_profiles.face_descriptor IS
  'Vektor biometrik wajah 128 dimensi (face-api faceRecognitionNet). Sumber kebenaran; localStorage hanya cache offline.';

-- 2. Index bantu pencarian karyawan berwajah per business ----------------------
CREATE INDEX IF NOT EXISTS idx_staff_profiles_face_present
  ON public.staff_profiles (business_id, user_id)
  WHERE face_descriptor IS NOT NULL;

-- 3. RLS: akses descriptor per anggota bisnis --------------------------------
ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;

-- 3a. Helper: apakah auth user berhak atas business tertentu.
--     Mencakup: owner bisnis, anggota business_members, dan akun terminal POS
--     cabang yang tercatat di outlets.settings (outlet_login_email /
--     outlet_login_account.user_id / manager_user_id) atau punya baris
--     staff_profiles sendiri pada business tersebut.
CREATE OR REPLACE FUNCTION public.user_has_staff_descriptor_access(target_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND target_business_id IS NOT NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.businesses b
        WHERE b.id = target_business_id
          AND b.owner_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.business_members m
        WHERE m.business_id = target_business_id
          AND m.user_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.business_id = target_business_id
          AND sp.user_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.outlets o
        WHERE o.business_id = target_business_id
          AND o.settings IS NOT NULL
          AND (
            lower(coalesce(o.settings->>'outlet_login_email', '')) =
              lower(coalesce(auth.jwt() ->> 'email', ''))
            OR lower(coalesce(o.settings->'outlet_login_account'->>'email', '')) =
              lower(coalesce(auth.jwt() ->> 'email', ''))
            OR (o.settings->'outlet_login_account'->>'user_id') = auth.uid()::text
            OR (o.settings->>'manager_user_id') = auth.uid()::text
          )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.user_has_staff_descriptor_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_has_staff_descriptor_access(uuid) TO authenticated;

-- 3b. Kebijakan akses karyawan cabang.
--     Policy permisif lama ("Authenticated users can manage staff_profiles",
--     USING true) sengaja TIDAK dihapus di sini agar migrasi ini tidak
--     memutus alur HQ yang sudah berjalan; policy baru ini menjamin akun
--     kasir cabang tetap punya akses baca/tulis pada baris cabangnya sendiri.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'staff_profiles'
      AND policyname = 'staff_descriptor_branch_select'
  ) THEN
    CREATE POLICY "staff_descriptor_branch_select" ON public.staff_profiles
      FOR SELECT TO authenticated
      USING (public.user_has_staff_descriptor_access(business_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'staff_profiles'
      AND policyname = 'staff_descriptor_branch_update'
  ) THEN
    CREATE POLICY "staff_descriptor_branch_update" ON public.staff_profiles
      FOR UPDATE TO authenticated
      USING (public.user_has_staff_descriptor_access(business_id))
      WITH CHECK (public.user_has_staff_descriptor_access(business_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'staff_profiles'
      AND policyname = 'staff_descriptor_branch_insert'
  ) THEN
    CREATE POLICY "staff_descriptor_branch_insert" ON public.staff_profiles
      FOR INSERT TO authenticated
      WITH CHECK (public.user_has_staff_descriptor_access(business_id));
  END IF;
END $$;

-- 4. Backfill dari outlets.settings -------------------------------------------
-- Descriptor lama bisa tertinggal di dua tempat di settings outlet:
--   a. settings->'hr_profiles' -> { "<user_id>": { face_descriptor: [...] } }
--   b. settings->'outlet_staff_roster' -> [ { id|user_id, name, face_descriptor } ]
-- Pindahkan ke staff_profiles hanya bila kolom target masih NULL, dan hanya
-- untuk user_id berbentuk UUID.
DO $$
DECLARE
  outlet_row record;
  hr_entry record;
  roster_entry record;
  candidate_desc jsonb;
  candidate_uid uuid;
  candidate_outlet uuid;
BEGIN
  FOR outlet_row IN
    SELECT id, business_id, settings
    FROM public.outlets
    WHERE settings IS NOT NULL
      AND business_id IS NOT NULL
  LOOP
    candidate_outlet := outlet_row.id;

    -- (a) hr_profiles map
    IF jsonb_typeof(outlet_row.settings -> 'hr_profiles') = 'object' THEN
      FOR hr_entry IN
        SELECT key AS uid, value AS payload
        FROM jsonb_each(outlet_row.settings -> 'hr_profiles')
      LOOP
        IF hr_entry.uid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          candidate_uid := hr_entry.uid::uuid;
          candidate_desc := hr_entry.payload -> 'face_descriptor';
          IF candidate_desc IS NOT NULL
             AND jsonb_typeof(candidate_desc) = 'array'
             AND jsonb_array_length(candidate_desc) = 128 THEN
            UPDATE public.staff_profiles sp
               SET face_descriptor = candidate_desc,
                   updated_at = now()
             WHERE sp.user_id = candidate_uid
               AND sp.business_id = outlet_row.business_id
               AND sp.face_descriptor IS NULL;
          END IF;
        END IF;
      END LOOP;
    END IF;

    -- (b) outlet_staff_roster array
    IF jsonb_typeof(outlet_row.settings -> 'outlet_staff_roster') = 'array' THEN
      FOR roster_entry IN
        SELECT value AS payload
        FROM jsonb_array_elements(outlet_row.settings -> 'outlet_staff_roster')
      LOOP
        candidate_desc := roster_entry.payload -> 'face_descriptor';
        IF candidate_desc IS NOT NULL
           AND jsonb_typeof(candidate_desc) = 'array'
           AND jsonb_array_length(candidate_desc) = 128 THEN
          IF coalesce(roster_entry.payload ->> 'user_id', '') ~*
             '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            candidate_uid := (roster_entry.payload ->> 'user_id')::uuid;
          ELSIF coalesce(roster_entry.payload ->> 'id', '') ~*
             '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            candidate_uid := (roster_entry.payload ->> 'id')::uuid;
          ELSE
            candidate_uid := NULL;
          END IF;

          IF candidate_uid IS NOT NULL THEN
            UPDATE public.staff_profiles sp
               SET face_descriptor = candidate_desc,
                   updated_at = now()
             WHERE sp.user_id = candidate_uid
               AND sp.business_id = outlet_row.business_id
               AND sp.face_descriptor IS NULL;
          END IF;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- 5. Duplikasi baris lintas-business ------------------------------------------
-- Bila satu user punya baris wajah di lebih dari satu business, salin ke baris
-- lain yang masih NULL (descriptor adalah milik orang, bukan milik tenant).
WITH donor AS (
  SELECT DISTINCT ON (user_id)
    user_id,
    face_descriptor
  FROM public.staff_profiles
  WHERE face_descriptor IS NOT NULL
    AND user_id IS NOT NULL
  ORDER BY user_id, updated_at DESC NULLS LAST
)
UPDATE public.staff_profiles target
   SET face_descriptor = donor.face_descriptor,
       updated_at = now()
  FROM donor
 WHERE target.user_id = donor.user_id
   AND target.face_descriptor IS NULL;
