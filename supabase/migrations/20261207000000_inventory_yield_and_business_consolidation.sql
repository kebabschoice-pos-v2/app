-- ============================================================================
-- 20261207000000_inventory_yield_and_business_consolidation.sql
--
-- Tujuan:
--   1. Tambah kolom yield_per_unit / yield_unit ke inventory_items.
--      Tanpa kolom ini, konversi resep "gram" -> stok "pcs" menghasilkan 0
--      sehingga penjualan POS TIDAK PERNAH memotong stok bahan.
--   2. Backfill yield dari item_meta localStorage yang sudah tersimpan di
--      outlets.settings.procurement.item_meta.
--
-- AMAN dijalankan berulang (idempotent).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Kolom yield
-- ---------------------------------------------------------------------------
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS yield_per_unit numeric(14, 4),
  ADD COLUMN IF NOT EXISTS yield_unit text;

COMMENT ON COLUMN public.inventory_items.yield_per_unit IS
  'Berapa satuan resep (yield_unit) yang dihasilkan 1 unit stok. Contoh: 1 pcs Daging = 2000 gram -> 2000.';
COMMENT ON COLUMN public.inventory_items.yield_unit IS
  'Satuan dari yield_per_unit (gram, ml, pcs). Harus cocok dengan satuan resep.';

CREATE INDEX IF NOT EXISTS idx_inventory_items_yield
  ON public.inventory_items (business_id, outlet_id)
  WHERE yield_per_unit IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Backfill dari outlets.settings.procurement.item_meta
--    Struktur: settings -> 'procurement' -> 'item_meta' -> <inventory_item_id> -> {yield_per_unit, yield_unit}
-- ---------------------------------------------------------------------------
WITH meta AS (
  SELECT
    (item_key)::uuid                              AS inventory_item_id,
    NULLIF(meta_value ->> 'yield_per_unit', '')::numeric AS yield_per_unit,
    NULLIF(meta_value ->> 'yield_unit', '')       AS yield_unit
  FROM public.outlets o
  CROSS JOIN LATERAL jsonb_each(COALESCE(o.settings -> 'procurement' -> 'item_meta', '{}'::jsonb))
    AS t(item_key, meta_value)
  WHERE o.settings -> 'procurement' -> 'item_meta' IS NOT NULL
    AND item_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
)
UPDATE public.inventory_items ii
SET
  yield_per_unit = COALESCE(ii.yield_per_unit, m.yield_per_unit),
  yield_unit     = COALESCE(ii.yield_unit, m.yield_unit),
  updated_at     = now()
FROM meta m
WHERE ii.id = m.inventory_item_id
  AND (ii.yield_per_unit IS NULL OR ii.yield_unit IS NULL);

-- ---------------------------------------------------------------------------
-- 3. Laporan: bahan mana yang MASIH tidak bisa dikonversi (yield kosong dan
--    satuan tidak sepadan) supaya bisa diperbaiki manual sebelum jualan.
--    Ini tidak mengubah data; hanya menampilkan hasil.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  broken integer;
BEGIN
  SELECT count(*) INTO broken
  FROM public.inventory_items ii
  WHERE ii.yield_per_unit IS NULL
    AND ii.unit NOT IN ('gram', 'kg', 'ml', 'liter');

  IF broken > 0 THEN
    RAISE NOTICE '[BOM] % item inventori masih tanpa yield_per_unit dan satuannya bukan gram/kg/ml/liter. Resep dengan satuan berbeda tidak akan memotong stok item ini.', broken;
  END IF;
END $$;
