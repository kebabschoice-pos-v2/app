-- ============================================================================
-- 20261207020000_cash_movements_alignment.sql
--
-- Masalah yang diperbaiki:
--   Aplikasi POS menulis dua kolom yang TIDAK ADA / salah tipe di produksi:
--     1. `notes`      -> kolom tidak ada di public.cash_movements.
--                        (Produksi memakai `description` + `reason`.)
--     2. `created_by` -> bertipe uuid, tetapi aplikasi mengirim NAMA supervisor
--                        (mis. "Supervisor (kebab pasar jumat)") sehingga insert
--                        gagal dengan 22P02 invalid input syntax for type uuid.
--   Kedua kegagalan hanya di-`console.warn`, jadi kas masuk/keluar hilang diam-diam.
--
-- Perbaikan:
--   - Payload kode sudah disesuaikan (hanya kolom yang benar-benar ada).
--   - Migrasi ini MENAMBAHKAN `notes` sebagai alias/idempoten agar kode lama,
--     tablet yang belum update, dan integrasi lain tidak gagal lagi.
--   - Backfill `notes` dari `description` supaya pembaca yang memakai `notes`
--     tetap mendapat keterangan.
--   - Menjaga `created_by` tetap uuid: TIDAK diubah tipenya. Nama supervisor
--     disimpan di `authorized_by` (text) sesuai skema.
--
-- AMAN: idempoten, tidak menghapus data, tidak mengubah tipe kolom, TRX tunggal.
-- Jalankan di Supabase -> SQL Editor.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Kolom `notes` sebagai alias keterangan (idempoten)
-- ---------------------------------------------------------------------------
ALTER TABLE public.cash_movements
  ADD COLUMN IF NOT EXISTS notes text;

COMMENT ON COLUMN public.cash_movements.notes IS
  'Alias keterangan kas. Sumber utama tetap `description`; diisi otomatis oleh trigger bila kosong.';

-- ---------------------------------------------------------------------------
-- 2. Sinkronkan description <-> notes untuk baris lama
--    (hanya bila salah satu kosong, supaya tidak menimpa tulisan manual)
-- ---------------------------------------------------------------------------
UPDATE public.cash_movements
   SET description = notes
 WHERE (description IS NULL OR description = '')
   AND notes IS NOT NULL
   AND notes <> '';

UPDATE public.cash_movements
   SET notes = description
 WHERE (notes IS NULL OR notes = '')
   AND description IS NOT NULL
   AND description <> '';

-- ---------------------------------------------------------------------------
-- 3. Trigger dua arah agar ke depan tidak pernah divergen
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_cash_movement_notes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (NEW.description IS NULL OR NEW.description = '') AND NEW.notes IS NOT NULL THEN
      NEW.description := NEW.notes;
    ELSIF (NEW.notes IS NULL OR NEW.notes = '') AND NEW.description IS NOT NULL THEN
      NEW.notes := NEW.description;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Ikuti sisi yang berubah; description tetap otoritatif bila keduanya berubah.
    IF NEW.description IS DISTINCT FROM OLD.description THEN
      NEW.notes := NEW.description;
    ELSIF NEW.notes IS DISTINCT FROM OLD.notes THEN
      NEW.description := NEW.notes;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sync_cash_movement_notes ON public.cash_movements;
CREATE TRIGGER trg_sync_cash_movement_notes
  BEFORE INSERT OR UPDATE ON public.cash_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_cash_movement_notes();

-- ---------------------------------------------------------------------------
-- 4. Verifikasi skema: pastikan kolom yang dipakai aplikasi benar-benar ada
--    dan `created_by` tetap uuid (bukan text).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
  v_created_by_type text;
BEGIN
  SELECT string_agg(required, ', ') INTO v_missing
    FROM unnest(ARRAY['business_id','outlet_id','shift_id','type','amount','description','notes','authorized_by','created_by','created_at']) AS required
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = 'cash_movements'
        AND c.column_name = required
   );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'cash_movements masih kehilangan kolom: %', v_missing;
  END IF;

  SELECT data_type INTO v_created_by_type
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'cash_movements' AND column_name = 'created_by';

  IF v_created_by_type IS DISTINCT FROM 'uuid' THEN
    RAISE NOTICE 'PERINGATAN: created_by bertipe % (diharapkan uuid). Aplikasi mengirim uuid/null.', v_created_by_type;
  END IF;

  RAISE NOTICE 'cash_movements selaras: notes tersedia, deskripsi tersinkron.';
END $$;

COMMIT;

-- ============================================================================
-- VERIFIKASI SETELAH COMMIT (jalankan manual)
-- ============================================================================
-- 1. Kolom final
--    SELECT column_name, data_type, is_nullable
--      FROM information_schema.columns
--     WHERE table_schema='public' AND table_name='cash_movements'
--     ORDER BY ordinal_position;
--
-- 2. Tidak ada baris yang keterangannya hilang di kedua kolom
--    SELECT count(*) AS tanpa_keterangan
--      FROM public.cash_movements
--     WHERE coalesce(nullif(description,''), nullif(notes,'')) IS NULL;
--
-- 3. Uji trigger (dibatalkan otomatis dengan ROLLBACK)
--    BEGIN;
--      INSERT INTO public.cash_movements (business_id, type, amount, notes)
--      VALUES ('eec6999f-d71e-427a-8c0b-c104e198c063','in',1,'uji sinkron notes');
--      SELECT description, notes FROM public.cash_movements
--       WHERE business_id='eec6999f-d71e-427a-8c0b-c104e198c063'
--       ORDER BY created_at DESC LIMIT 1;
--    ROLLBACK;
--    -- Harapan: description = notes = 'uji sinkron notes'
