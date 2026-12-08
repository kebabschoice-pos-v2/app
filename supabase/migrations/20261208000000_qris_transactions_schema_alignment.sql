-- ============================================================================
-- 20261208000000_qris_transactions_schema_alignment.sql
--
-- Masalah yang diperbaiki (terbukti pada produksi 2026-12-08):
--   Tabel `public.qris_transactions` di produksi MENYIMPANG dari repo:
--     ADA     : paid_at, provider, expires_at, webhook_payload
--     HILANG  : payment_time, settlement_reference, customer_name, metadata
--
--   Aplikasi (src/services/qris.service.ts) MENULIS empat kolom yang hilang
--   itu. PostgREST menolak INSERT dengan 42703 "column ... does not exist",
--   lalu kode hanya `console.warn` -> transaksi QRIS hilang tanpa jejak:
--     qris_transactions = 0 baris padahal ada order QRIS yang sudah lunas.
--
-- Perbaikan (pola sama dengan 20261207020000_cash_movements_alignment.sql):
--   1. Tambahkan kolom yang hilang (idempoten).
--   2. Backfill dua arah: payment_time <-> paid_at.
--   3. Trigger dua arah agar ke depan tidak pernah divergen.
--   4. Tambahkan `cash_movements.notes` bila belum ada (migrasi
--      20261207020000 dilaporkan sukses tetapi pada produksi kolom itu
--      TIDAK ADA — lihat catatan di bagian 5).
--   5. Guard akhir: RAISE EXCEPTION bila masih ada kolom wajib yang hilang.
--      Migrasi tidak boleh "sukses diam-diam" seperti sebelumnya.
--
-- AMAN: idempoten, tidak menghapus baris, tidak mengubah tipe kolom,
--       satu transaksi. Tidak ada DROP TABLE / DROP COLUMN.
--
-- JALANKAN di Supabase -> SQL Editor pada project yang SAMA dengan aplikasi
-- (lihat SUPABASE_URL di .env.local).
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. qris_transactions: kolom yang ditulis aplikasi tetapi tidak ada di DB
-- ---------------------------------------------------------------------------
ALTER TABLE public.qris_transactions
  ADD COLUMN IF NOT EXISTS payment_time timestamptz,
  ADD COLUMN IF NOT EXISTS settlement_reference text,
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.qris_transactions.payment_time IS
  'Waktu pembayaran terkonfirmasi. Cermin dari paid_at (disinkronkan trigger).';
COMMENT ON COLUMN public.qris_transactions.settlement_reference IS
  'Nomor referensi settlement/konfirmasi kasir (mis. CASHIER-...).';
COMMENT ON COLUMN public.qris_transactions.metadata IS
  'Metadata tambahan (mode static/dynamic, merchant_name, expires_at, dsb).';

-- `status` produksi memakai nilai huruf besar; pastikan default konsisten.
ALTER TABLE public.qris_transactions
  ALTER COLUMN status SET DEFAULT 'PENDING';

-- ---------------------------------------------------------------------------
-- 2. Backfill dua arah payment_time <-> paid_at (tidak menimpa tulisan manual)
-- ---------------------------------------------------------------------------
UPDATE public.qris_transactions
   SET payment_time = paid_at
 WHERE payment_time IS NULL
   AND paid_at IS NOT NULL;

UPDATE public.qris_transactions
   SET paid_at = payment_time
 WHERE paid_at IS NULL
   AND payment_time IS NOT NULL;

-- `metadata` NULL -> '{}' supaya pembaca jsonb tidak error.
UPDATE public.qris_transactions
   SET metadata = '{}'::jsonb
 WHERE metadata IS NULL;

-- ---------------------------------------------------------------------------
-- 3. Trigger dua arah: payment_time <-> paid_at tidak pernah divergen
--    `payment_time` diperlakukan sebagai sisi otoritatif bila keduanya berubah.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_qris_payment_time()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_time IS NULL AND NEW.paid_at IS NOT NULL THEN
      NEW.payment_time := NEW.paid_at;
    ELSIF NEW.paid_at IS NULL AND NEW.payment_time IS NOT NULL THEN
      NEW.paid_at := NEW.payment_time;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.payment_time IS DISTINCT FROM OLD.payment_time THEN
      NEW.paid_at := NEW.payment_time;
    ELSIF NEW.paid_at IS DISTINCT FROM OLD.paid_at THEN
      NEW.payment_time := NEW.paid_at;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sync_qris_payment_time ON public.qris_transactions;
CREATE TRIGGER trg_sync_qris_payment_time
  BEFORE INSERT OR UPDATE ON public.qris_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_qris_payment_time();

-- ---------------------------------------------------------------------------
-- 4. RLS: pastikan INSERT/UPDATE untuk anggota tenant tetap ada.
--    (20261207010000 sudah membuat strict_qris_transactions_*; blok ini hanya
--     memastikan tidak ada yang menghapusnya secara tidak sengaja.)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'qris_transactions'
       AND policyname = 'strict_qris_transactions_insert'
  ) THEN
    CREATE POLICY "strict_qris_transactions_insert" ON public.qris_transactions
      FOR INSERT TO authenticated
      WITH CHECK (public.user_has_tenant_access(business_id));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. cash_movements.notes — migrasi 20261207020000 dilaporkan sukses tetapi
--    kolom ini TERBUKTI tidak ada pada produksi. Ulangi di sini agar satu
--    berkas cukup untuk menyelaraskan keduanya.
-- ---------------------------------------------------------------------------
ALTER TABLE public.cash_movements
  ADD COLUMN IF NOT EXISTS notes text;

COMMENT ON COLUMN public.cash_movements.notes IS
  'Alias keterangan kas. Sumber utama tetap `description`; diisi otomatis oleh trigger bila kosong.';

UPDATE public.cash_movements
   SET notes = description
 WHERE (notes IS NULL OR notes = '')
   AND description IS NOT NULL
   AND description <> '';

UPDATE public.cash_movements
   SET description = notes
 WHERE (description IS NULL OR description = '')
   AND notes IS NOT NULL
   AND notes <> '';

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
-- 6. GUARD AKHIR — gagal keras bila kolom wajib masih hilang.
--    Inilah yang mencegah "Success. No rows returned" palsu: bila kolom tidak
--    bisa ditambahkan, transaksi dibatalkan dan SQL Editor menampilkan error.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(required, ', ') INTO v_missing
    FROM (
      SELECT 'qris_transactions.' || c AS required
        FROM unnest(ARRAY[
          'business_id','outlet_id','order_id','order_number',
          'external_reference_id','amount','qris_payload','status',
          'payment_time','settlement_reference','customer_name','metadata',
          'paid_at','expires_at','created_at','updated_at'
        ]) AS c
       WHERE NOT EXISTS (
         SELECT 1 FROM information_schema.columns ic
          WHERE ic.table_schema = 'public'
            AND ic.table_name = 'qris_transactions'
            AND ic.column_name = c
       )
      UNION ALL
      SELECT 'cash_movements.' || c AS required
        FROM unnest(ARRAY[
          'business_id','outlet_id','shift_id','type','amount',
          'description','notes','reason','authorized_by','created_by','created_at'
        ]) AS c
       WHERE NOT EXISTS (
         SELECT 1 FROM information_schema.columns ic
          WHERE ic.table_schema = 'public'
            AND ic.table_name = 'cash_movements'
            AND ic.column_name = c
       )
    ) AS m;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'SKEMA MASIH MENYIMPANG, kolom hilang: %', v_missing;
  END IF;

  RAISE NOTICE 'qris_transactions & cash_movements selaras: semua kolom yang ditulis aplikasi tersedia.';
END $$;

COMMIT;

-- ============================================================================
-- VERIFIKASI SETELAH COMMIT (jalankan manual)
-- ============================================================================
-- 1. Kolom qris_transactions
--    SELECT column_name, data_type
--      FROM information_schema.columns
--     WHERE table_schema='public' AND table_name='qris_transactions'
--     ORDER BY ordinal_position;
--    -- Harapan: payment_time, settlement_reference, customer_name, metadata
--    --          ADA di samping paid_at, provider, expires_at, webhook_payload.
--
-- 2. Kolom cash_movements.notes
--    SELECT notes FROM public.cash_movements LIMIT 1;
--    -- Harapan: tidak error.
--
-- 3. Uji insert QRIS nyata lalu bersihkan (ROLLBACK, tidak mengubah data)
--    BEGIN;
--      INSERT INTO public.qris_transactions
--        (business_id, order_number, external_reference_id, amount,
--         qris_payload, status, payment_time, settlement_reference, metadata)
--      VALUES
--        ('eec6999f-d71e-427a-8c0b-c104e198c063','UJI-NOTES','UJI-REF-1',1,
--         'STATIC_QRIS_OFFICIAL','PAID', now(), 'CASHIER-UJI',
--         '{"mode":"static"}'::jsonb);
--      SELECT status, payment_time, paid_at, settlement_reference, metadata
--        FROM public.qris_transactions WHERE external_reference_id='UJI-REF-1';
--    ROLLBACK;
--    -- Harapan: payment_time = paid_at (trigger), kolom lain terisi.
-- ============================================================================
