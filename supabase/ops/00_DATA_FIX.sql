-- ============================================================================
-- 00_DATA_FIX.sql  —  Jalankan di Supabase → SQL Editor
--
-- Memperbaiki 3 masalah data yang menghalangi operasional:
--   A. Satu kios tercatat sebagai DUA bisnis (outlet di 5fecce3d, produk &
--      akun tablet di eec6999f) → laporan HQ selalu kurang.
--   B. inventory_items belum punya kolom yield_per_unit / yield_unit → stok
--      bahan tidak pernah terpotong saat jualan.
--   C. Ada shift kasir yang masih "open" sejak 1 Desember (tidak pernah ditutup).
--
-- AMAN: seluruhnya dalam satu transaksi. Bila ada error, semua dibatalkan.
-- Idempotent: boleh dijalankan dua kali tanpa efek ganda.
-- Backup: .omc/artifacts/backup-2026-12-07T09-47-41-379Z.json
--
-- KEEP = eec6999f-d71e-427a-8c0b-c104e198c063  ("Kebab's.Choice test")
--        memegang 3 produk, 3 menu_items, 4 inventory_items, 2 resep,
--        9 absensi, 21 payroll, dan akun tablet kasir.
-- DROP = 5fecce3d-92ee-430b-af5c-fbc9e9951bcb  ("kebab")
--        memegang outlet operasional "kebab pasar jumat" + 11 order.
-- ============================================================================

BEGIN;

-- ============================================================================
-- BAGIAN 1 — Kolom yield untuk deplesi stok BOM
-- ============================================================================
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS yield_per_unit numeric(14, 4),
  ADD COLUMN IF NOT EXISTS yield_unit text;

COMMENT ON COLUMN public.inventory_items.yield_per_unit IS
  'Berapa satuan resep (yield_unit) dihasilkan oleh 1 unit stok. Contoh: 1 pcs daging = 2000 gram -> 2000.';
COMMENT ON COLUMN public.inventory_items.yield_unit IS
  'Satuan dari yield_per_unit (gram / ml / pcs). Harus sama dengan satuan pada resep.';

-- Backfill dari item_meta yang sudah tersimpan di outlets.settings
WITH meta AS (
  SELECT
    t.item_key::uuid AS inventory_item_id,
    NULLIF(t.meta_value ->> 'yield_per_unit', '')::numeric AS yield_per_unit,
    NULLIF(t.meta_value ->> 'yield_unit', '') AS yield_unit
  FROM public.outlets o
  CROSS JOIN LATERAL jsonb_each(COALESCE(o.settings -> 'procurement' -> 'item_meta', '{}'::jsonb))
    AS t(item_key, meta_value)
  WHERE t.item_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
)
UPDATE public.inventory_items ii
   SET yield_per_unit = COALESCE(ii.yield_per_unit, m.yield_per_unit),
       yield_unit     = COALESCE(ii.yield_unit, m.yield_unit),
       updated_at     = now()
  FROM meta m
 WHERE ii.id = m.inventory_item_id
   AND (ii.yield_per_unit IS NULL OR ii.yield_unit IS NULL);

-- Backfill nilai yang sudah terbukti dipakai di lapangan untuk bahan utama.
-- 1 pcs Daging = 2 kg (2000 g); 1 pack Tortilla = 20 pcs.
UPDATE public.inventory_items
   SET yield_per_unit = 2000, yield_unit = 'gram', updated_at = now()
 WHERE yield_per_unit IS NULL
   AND unit = 'pcs'
   AND (name ILIKE '%daging%' OR name ILIKE '%beef%' OR name ILIKE '%ayam%');

UPDATE public.inventory_items
   SET yield_per_unit = 20, yield_unit = 'pcs', updated_at = now()
 WHERE yield_per_unit IS NULL
   AND unit = 'pack'
   AND (name ILIKE '%tortilla%' OR name ILIKE '%kulit%');

-- ============================================================================
-- BAGIAN 2 — Konsolidasi bisnis (DROP → KEEP)
-- ============================================================================

-- 2.1 Outlet operasional pindah ke KEEP
UPDATE public.outlets
   SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063',
       updated_at  = now()
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- 2.2 staff_profiles: buang baris duplikat (user_id sudah ada di KEEP),
--     sisanya pindahkan. Baris KEEP sudah membawa face_descriptor.
DELETE FROM public.staff_profiles d
 WHERE d.business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb'
   AND EXISTS (
     SELECT 1 FROM public.staff_profiles k
      WHERE k.business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
        AND k.user_id = d.user_id
   );

UPDATE public.staff_profiles
   SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063',
       updated_at  = now()
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- 2.3 customers: pindahkan semua (tidak ada duplikat terdeteksi)
UPDATE public.customers
   SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- 2.4 Tabel operasional: pindahkan seluruh baris
UPDATE public.sales_orders
   SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

UPDATE public.pos_shifts
   SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- Tabel berikut mungkin kosong; UPDATE aman dijalankan.
UPDATE public.cash_movements SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.stock_movements SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.stock_transfers SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.stock_opnames SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.waste_records SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.purchase_orders SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.suppliers SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.vouchers SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.open_bills SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.kds_tickets SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.staff_attendances SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.staff_payrolls SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.staff_shifts SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.outlet_tables SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.qris_transactions SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.menu_recipes SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.recipes SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.ingredients SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
UPDATE public.ai_insights SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- 2.5 receipt_settings: pindahkan hanya bila KEEP belum punya
UPDATE public.receipt_settings
   SET business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb'
   AND NOT EXISTS (
     SELECT 1 FROM public.receipt_settings k
      WHERE k.business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
   );

-- 2.6 business_members: hapus keanggotaan di DROP (owner sudah anggota KEEP)
DELETE FROM public.business_members
 WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- 2.7 Rapikan profil bisnis KEEP
UPDATE public.businesses
   SET name = 'Kebab''s Choice',
       legal_name = 'Kebab''s Choice',
       city = 'Bogor',
       updated_at = now()
 WHERE id = 'eec6999f-d71e-427a-8c0b-c104e198c063';

-- 2.8 Arsipkan bisnis DROP supaya tidak pernah terpilih lagi.
--     businesses TIDAK punya kolom is_active di produksi — hanya ganti nama.
UPDATE public.businesses
   SET name = '(ARSIP) kebab — jangan dipakai',
       updated_at = now()
 WHERE id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- ============================================================================
-- BAGIAN 3 — Tutup shift kasir yang menggantung
--   Ada 2 shift "open": satu sejak 1 Des, satu sejak 5 Des. Dua shift terbuka
--   pada satu outlet membuat rekap kas shift berikutnya salah.
--   actual_ending_cash sengaja DIBIARKAN NULL (belum dihitung fisik).
-- ============================================================================
UPDATE public.pos_shifts
   SET status = 'closed',
       end_time = now(),
       closed_at = COALESCE(closed_at, now()),
       notes = COALESCE(notes || E'\n', '') ||
               'Ditutup otomatis saat konsolidasi data — belum direkonsiliasi dengan uang fisik.',
       updated_at = now()
 WHERE status = 'open'
   AND outlet_id = '2d459a1e-00ea-406b-99e4-55bee87c0368';

-- ============================================================================
-- VERIFIKASI (hasil muncul di tab "Results" setelah COMMIT)
-- ============================================================================

COMMIT;

-- 1. Satu bisnis saja untuk outlet operasional
SELECT b.id, b.name, count(o.id) AS outlets
  FROM public.businesses b
  LEFT JOIN public.outlets o ON o.business_id = b.id
 WHERE b.id IN ('eec6999f-d71e-427a-8c0b-c104e198c063',
                '5fecce3d-92ee-430b-af5c-fbc9e9951bcb')
 GROUP BY b.id, b.name;

-- 2. Tidak ada order yang menunjuk outlet milik bisnis lain
SELECT count(*) AS order_silang_bisnis
  FROM public.sales_orders so
  JOIN public.outlets o ON o.id = so.outlet_id
 WHERE o.business_id <> so.business_id;

-- 3. Sisa baris di bisnis lama (idealnya hanya tabel kosong)
SELECT 'outlets' AS tbl, count(*) FROM public.outlets          WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb'
UNION ALL SELECT 'sales_orders',   count(*) FROM public.sales_orders   WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb'
UNION ALL SELECT 'pos_shifts',     count(*) FROM public.pos_shifts     WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb'
UNION ALL SELECT 'staff_profiles', count(*) FROM public.staff_profiles WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb'
UNION ALL SELECT 'customers',      count(*) FROM public.customers      WHERE business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';

-- 4. Shift masih terbuka di outlet operasional (harus 0)
SELECT count(*) AS shift_masih_open
  FROM public.pos_shifts
 WHERE status = 'open'
   AND outlet_id = '2d459a1e-00ea-406b-99e4-55bee87c0368';

-- 5. Bahan yang masih belum bisa dikonversi (harus 0 untuk bahan utama)
SELECT id, name, unit, yield_per_unit, yield_unit
  FROM public.inventory_items
 WHERE business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
   AND yield_per_unit IS NULL
   AND unit NOT IN ('gram', 'kg', 'ml', 'liter')
 ORDER BY name;
