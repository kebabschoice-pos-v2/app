-- ============================================================================
-- Migration: Allow POS Outlet Terminal & Staff Accounts to Read HQ receipt_settings
-- File: supabase/migrations/20261201000000_receipt_settings_pos_read_rls.sql
-- Idempotent: Safe to run multiple times in Supabase SQL Editor.
-- ============================================================================

-- 1. Pastikan seluruh kolom pengaturan struk modern tersedia di public.receipt_settings
ALTER TABLE public.receipt_settings
  ADD COLUMN IF NOT EXISTS show_logo BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_cashier BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_queue BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_discount BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_footer BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS font_size TEXT NOT NULL DEFAULT 'md',
  ADD COLUMN IF NOT EXISTS logo_size TEXT NOT NULL DEFAULT 'md',
  ADD COLUMN IF NOT EXISTS header_font_size TEXT NOT NULL DEFAULT 'sm',
  ADD COLUMN IF NOT EXISTS body_font_size TEXT NOT NULL DEFAULT 'md',
  ADD COLUMN IF NOT EXISTS footer_font_size TEXT NOT NULL DEFAULT 'sm',
  ADD COLUMN IF NOT EXISTS store_name_size TEXT NOT NULL DEFAULT 'lg',
  ADD COLUMN IF NOT EXISTS show_qr BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS qr_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS qr_label TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS print_mode TEXT NOT NULL DEFAULT 'wysiwyg_image',
  ADD COLUMN IF NOT EXISTS logo_width_px INTEGER NOT NULL DEFAULT 150,
  ADD COLUMN IF NOT EXISTS store_name_px INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS header_info_px INTEGER NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS meta_text_px INTEGER NOT NULL DEFAULT 11,
  ADD COLUMN IF NOT EXISTS item_text_px INTEGER NOT NULL DEFAULT 13,
  ADD COLUMN IF NOT EXISTS total_text_px INTEGER NOT NULL DEFAULT 16,
  ADD COLUMN IF NOT EXISTS footer_text_px INTEGER NOT NULL DEFAULT 11,
  ADD COLUMN IF NOT EXISTS qr_size_px INTEGER NOT NULL DEFAULT 150,
  ADD COLUMN IF NOT EXISTS feed_lines INTEGER NOT NULL DEFAULT 2;

-- 2. Helper SECURITY DEFINER untuk memverifikasi hak baca receipt_settings bagi:
--    (a) Owner bisnis (businesses.owner_id = auth.uid()),
--    (b) Anggota bisnis (business_members.user_id = auth.uid()),
--    (c) Akun terminal POS cabang (outlets.settings.outlet_login_email / outlet_login_account / assigned_staff_ids / manager_user_id),
--    (d) Staff pada staff_profiles dengan business_id atau outlet_id yang terhubung ke bisnis tersebut.
CREATE OR REPLACE FUNCTION public.can_user_read_receipt_settings(p_business_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_has_staff boolean := false;
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RETURN false;
  END IF;

  -- (a) Owner bisnis langsung
  IF EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id = p_business_id
      AND b.owner_id = v_uid
  ) THEN
    RETURN true;
  END IF;

  -- (b) Anggota business_members
  IF EXISTS (
    SELECT 1 FROM public.business_members bm
    WHERE bm.business_id = p_business_id
      AND bm.user_id = v_uid
  ) THEN
    RETURN true;
  END IF;

  -- (c) Akun terminal POS cabang / manajer / staf yang tertaut pada public.outlets milik business_id
  IF EXISTS (
    SELECT 1 FROM public.outlets o
    WHERE o.business_id = p_business_id
      AND o.settings IS NOT NULL
      AND (
        (v_email <> '' AND LOWER(TRIM(COALESCE(o.settings ->> 'outlet_login_email', ''))) = v_email)
        OR (v_email <> '' AND LOWER(TRIM(COALESCE(o.settings -> 'outlet_login_account' ->> 'email', ''))) = v_email)
        OR (COALESCE(o.settings -> 'outlet_login_account' ->> 'user_id', '') = v_uid::text)
        OR (COALESCE(o.settings ->> 'manager_user_id', '') = v_uid::text)
        OR (
          jsonb_typeof(o.settings -> 'assigned_staff_ids') = 'array'
          AND (o.settings -> 'assigned_staff_ids') ? (v_uid::text)
        )
      )
  ) THEN
    RETURN true;
  END IF;

  -- (d) Akun staf yang terdaftar di public.staff_profiles (bila tabel tersedia)
  IF to_regclass('public.staff_profiles') IS NOT NULL THEN
    EXECUTE
      'SELECT EXISTS (
         SELECT 1
           FROM public.staff_profiles sp
           LEFT JOIN public.outlets so ON so.id = sp.outlet_id
          WHERE sp.user_id = $1
            AND (sp.business_id = $2 OR so.business_id = $2)
       )'
    INTO v_has_staff
    USING v_uid, p_business_id;

    IF v_has_staff THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.can_user_read_receipt_settings(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_user_read_receipt_settings(uuid) TO authenticated;

-- 3. Perbarui SELECT policy pada public.receipt_settings secara idempoten
ALTER TABLE public.receipt_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view receipt settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "Business members can select receipt settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "POS and Business members can select receipt settings" ON public.receipt_settings;

CREATE POLICY "POS and Business members can select receipt settings"
ON public.receipt_settings
FOR SELECT
TO authenticated
USING (public.can_user_read_receipt_settings(business_id));
