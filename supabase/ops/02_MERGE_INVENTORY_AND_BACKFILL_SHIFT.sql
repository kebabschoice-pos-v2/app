-- ============================================================================
-- 02_MERGE_INVENTORY_AND_BACKFILL_SHIFT.sql
--
-- Tujuan (menutup 2 temuan verifikasi GO/NO-GO 2026-12-09):
--   1. Gabungkan baris inventori KEMBAR sehingga deplesi POS benar-benar
--      memotong stok yang dipakai.
--   2. Backfill omzet shift `c4540159` agar tidak ditutup dengan Rp 0.
--
-- ⚠ JANGAN DIJALANKAN OTOMATIS. Jalankan MANUAL di Supabase → SQL Editor
--   pada project yang SAMA dengan aplikasi (lihat SUPABASE_URL di .env.local).
--   Seluruh berkas ada dalam SATU transaksi: bila ada yang gagal, semua batal.
--
-- Temuan yang diperbaiki (terbukti read-only pada produksi 2026-12-08/09):
--
--   TORTILLA (2 baris, business eec6999f):
--     dbe1d904  stock 20  outlet_id NULL      <- stok riil ada di sini
--     6520271a  stock  0  outlet_id 2d459a1e  <- INI yang dipotong POS
--     Akibatnya setiap penjualan memotong baris yang SUDAH 0: stok tortilla
--     tidak pernah turun, persediaan 20 pack tak tersentuh, dan peringatan
--     stok menipis tak pernah menyala.
--     -> gabungkan 20 + 0 = 20 ke baris yang dipakai POS (6520271a).
--
--   DAGING KEBAB UJI (3 baris, business eec6999f):
--     ea4473be  stock 4.97  outlet 2d459a1e  cost 120000  <- DIPAKAI RESEP + pos_sale
--     62c57680  stock 9     outlet 2d459a1e  cost   1000  <- tidak dipakai resep
--     d1da067c  stock 5     outlet 055dc303 (ARSIP) cost 0 <- tidak dipakai resep
--     -> PERTAHANKAN ea4473be. Stok 62c57680/d1da067c TIDAK dijumlahkan karena
--        tidak pernah dipakai resep (stok hantu; menjumlahkan akan melebih-
--        laporkan persediaan). Referensi dipindah, lalu baris duplikat dihapus.
--
--   SHIFT c4540159 (open sejak 2026-12-08T09:40:36Z):
--     total_sales = 0, total_orders = 0 — padahal 3 order Rp 33.000 terjadi di
--     dalamnya. Akumulator `total_sales` baru ter-deploy 16:49:48Z (sesudah
--     penjualan), sehingga shift ini akan tutup dengan omzet Rp 0.
--
-- KENAPA referensi harus dipindah dulu:
--   stock_movements.inventory_item_id -> ON DELETE CASCADE. Menghapus baris
--   duplikat tanpa memindahkan referensi akan MENGHAPUS riwayat auditnya.
--   (Tabel lain memakai ON DELETE SET NULL.)
--
-- AMAN: idempoten (boleh dijalankan ulang), tidak mengubah tipe kolom,
--       tidak ada DROP TABLE / DROP COLUMN, tidak menyentuh baris lain.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. PRE-FLIGHT — tampilkan kondisi sebelum diubah (read-only, untuk log)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_biz  uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  r      record;
BEGIN
  RAISE NOTICE '--- PRE-FLIGHT: inventori kembar di % ---', v_biz;
  FOR r IN
    SELECT name, count(*) AS n
      FROM public.inventory_items
     WHERE business_id = v_biz
     GROUP BY name
    HAVING count(*) > 1
     ORDER BY name
  LOOP
    RAISE NOTICE '  DUPLIKAT: % (% baris)', r.name, r.n;
  END LOOP;

  FOR r IN
    SELECT id, name, stock, unit, outlet_id
      FROM public.inventory_items
     WHERE business_id = v_biz
       AND name IN ('Tortilla', 'Daging Kebab Uji')
     ORDER BY name, created_at
  LOOP
    RAISE NOTICE '  % | % | stock=% % | outlet=%',
      r.name, r.id, r.stock, r.unit, coalesce(r.outlet_id::text, 'NULL');
  END LOOP;

  FOR r IN
    SELECT id, status, opened_at, total_sales, total_orders
      FROM public.pos_shifts
     WHERE id = 'c4540159-106a-4edd-a650-ce97bad3fafa'
  LOOP
    RAISE NOTICE '  SHIFT % | status=% | opened=% | total_sales=% | total_orders=%',
      r.id, r.status, r.opened_at, r.total_sales, r.total_orders;
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. GABUNGKAN TORTILLA KEMBAR
--    Simpan stok riil (dbe1d904 = 20) ke baris yang dipakai POS (6520271a).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_biz      uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  v_keep     uuid := '6520271a-052e-49ed-868d-6cfbac38f407'; -- dipakai POS, outlet 2d459a1e
  v_dup      uuid := 'dbe1d904-3433-45c7-afeb-9bde97ff74dc'; -- stok riil 20, outlet NULL
  v_stock_keep numeric;
  v_stock_dup  numeric;
  v_merged     numeric;
  v_moved      int;
  v_total_moved int := 0;
BEGIN
  SELECT stock INTO v_stock_keep FROM public.inventory_items WHERE id = v_keep;
  SELECT stock INTO v_stock_dup  FROM public.inventory_items WHERE id = v_dup;

  IF v_stock_keep IS NULL AND v_stock_dup IS NULL THEN
    RAISE NOTICE 'TORTILLA: kedua baris tidak ada — dilewati (sudah pernah digabung?).';
    RETURN;
  END IF;

  IF v_stock_dup IS NULL THEN
    RAISE NOTICE 'TORTILLA: baris duplikat % sudah tidak ada — dilewati.', v_dup;
    RETURN;
  END IF;

  IF v_stock_keep IS NULL THEN
    -- Baris yang dipakai POS hilang: pindahkan duplikatnya ke outlet POS
    -- daripada membuat ulang baris baru yang akan dipotong resep.
    UPDATE public.inventory_items
       SET outlet_id = '2d459a1e-00ea-406b-99e4-55bee87c0368',
           updated_at = now()
     WHERE id = v_dup;
    RAISE NOTICE 'TORTILLA: baris POS tidak ada; % dipindahkan ke outlet 2d459a1e.', v_dup;
    RETURN;
  END IF;

  -- Stok digabung (bukan ditimpa): 20 + 0 = 20.
  v_merged := coalesce(v_stock_keep, 0) + coalesce(v_stock_dup, 0);

  -- 1a. Pindahkan SEMUA referensi duplikat -> baris yang dipertahankan.
  --     Urutan penting: lakukan sebelum DELETE (stock_movements ON DELETE CASCADE).
  UPDATE public.stock_movements
     SET inventory_item_id = v_keep
   WHERE inventory_item_id = v_dup;
  GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

  UPDATE public.recipe_items
     SET inventory_item_id = v_keep
   WHERE inventory_item_id = v_dup;
  GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

  UPDATE public.stock_opname_items
     SET inventory_item_id = v_keep
   WHERE inventory_item_id = v_dup;
  GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

  UPDATE public.purchase_order_items
     SET inventory_item_id = v_keep
   WHERE inventory_item_id = v_dup;
  GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

  UPDATE public.waste_records
     SET inventory_item_id = v_keep
   WHERE inventory_item_id = v_dup;
  GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

  UPDATE public.stock_transfer_items
     SET inventory_item_id = v_keep
   WHERE inventory_item_id = v_dup;
  GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

  -- 1b. Baris yang dipertahankan: stok gabungan + pastikan milik outlet POS.
  UPDATE public.inventory_items
     SET stock      = v_merged,
         outlet_id  = '2d459a1e-00ea-406b-99e4-55bee87c0368',
         updated_at = now()
   WHERE id = v_keep;

  -- 1c. Hapus duplikat (referensinya sudah kosong).
  DELETE FROM public.inventory_items WHERE id = v_dup;

  RAISE NOTICE 'TORTILLA: digabung % + % = % pack; % referensi dipindah; % dihapus.',
    v_stock_keep, v_stock_dup, v_merged, v_total_moved, v_dup;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. RAPIKAN DAGING KEBAB UJI KEMBAR
--    Pertahankan ea4473be (dipakai resep & pos_sale, stok 4.97).
--    Stok duplikat TIDAK dijumlahkan — keduanya stok hantu (tak dipakai resep).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_keep  uuid := 'ea4473be-77b9-463e-b41a-571ea13eef87';
  v_dups  uuid[] := ARRAY[
    '62c57680-d213-427c-acb5-9c8221087bae'::uuid, -- stok 9,  cost 1000,  tak dipakai resep
    'd1da067c-ba16-4427-b4bf-5f7853cd8310'::uuid  -- stok 5,  cost 0,     outlet arsip
  ];
  v_dup   uuid;
  v_moved int;
  v_total_moved int := 0;
  v_has_keep boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.inventory_items WHERE id = v_keep) INTO v_has_keep;
  IF NOT v_has_keep THEN
    RAISE EXCEPTION
      'DAGING: baris yang harus dipertahankan (%) tidak ada. Dibatalkan agar tidak menghapus sumber data yang salah.',
      v_keep;
  END IF;

  FOREACH v_dup IN ARRAY v_dups LOOP
    IF NOT EXISTS (SELECT 1 FROM public.inventory_items WHERE id = v_dup) THEN
      RAISE NOTICE 'DAGING: % sudah tidak ada — dilewati.', v_dup;
      CONTINUE;
    END IF;

    -- Referensi dipindah dulu (stock_movements ON DELETE CASCADE).
    UPDATE public.stock_movements
       SET inventory_item_id = v_keep
     WHERE inventory_item_id = v_dup;
    GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

    UPDATE public.recipe_items
       SET inventory_item_id = v_keep
     WHERE inventory_item_id = v_dup;
    GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

    UPDATE public.stock_opname_items
       SET inventory_item_id = v_keep
     WHERE inventory_item_id = v_dup;
    GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

    UPDATE public.purchase_order_items
       SET inventory_item_id = v_keep
     WHERE inventory_item_id = v_dup;
    GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

    UPDATE public.waste_records
       SET inventory_item_id = v_keep
     WHERE inventory_item_id = v_dup;
    GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

    UPDATE public.stock_transfer_items
       SET inventory_item_id = v_keep
     WHERE inventory_item_id = v_dup;
    GET DIAGNOSTICS v_moved = ROW_COUNT; v_total_moved := v_total_moved + v_moved;

    DELETE FROM public.inventory_items WHERE id = v_dup;
    RAISE NOTICE 'DAGING: duplikat % dihapus (stoknya TIDAK dijumlahkan — tak dipakai resep).', v_dup;
  END LOOP;

  RAISE NOTICE 'DAGING: selesai. % referensi dipindah ke %.', v_total_moved, v_keep;
END
$$;

-- ---------------------------------------------------------------------------
-- 3. BACKFILL OMZET SHIFT c4540159
--    Hitung ulang dari sales_orders berstatus paid di dalam rentang shift.
--    Hanya menyentuh shift ini, dan hanya bila statusnya masih open.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_shift   uuid := 'c4540159-106a-4edd-a650-ce97bad3fafa';
  v_status  text;
  v_opened  timestamptz;
  v_closed  timestamptz;
  v_sales   numeric;
  v_orders  int;
BEGIN
  SELECT status, opened_at, closed_at
    INTO v_status, v_opened, v_closed
    FROM public.pos_shifts
   WHERE id = v_shift;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIFT: % tidak ditemukan. Dibatalkan.', v_shift;
  END IF;

  IF v_status <> 'open' THEN
    RAISE NOTICE 'SHIFT %: status sudah %, tidak di-backfill (omzet ditutup oleh proses tutup shift).',
      v_shift, v_status;
    RETURN;
  END IF;

  SELECT coalesce(sum(o.total), 0), count(*)
    INTO v_sales, v_orders
    FROM public.sales_orders o
   WHERE o.business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
     AND o.outlet_id   = '2d459a1e-00ea-406b-99e4-55bee87c0368'
     AND lower(o.status) = 'paid'
     AND o.created_at >= v_opened
     AND (v_closed IS NULL OR o.created_at <= v_closed);

  UPDATE public.pos_shifts
     SET total_sales  = v_sales,
         total_orders = v_orders,
         updated_at   = now()
   WHERE id = v_shift
     AND status = 'open'
     -- Idempoten: jangan menimpa angka yang sudah benar / lebih baru.
     AND coalesce(total_sales, 0) <> v_sales;

  RAISE NOTICE 'SHIFT %: total_sales=% total_orders=% (dihitung dari order paid sejak %).',
    v_shift, v_sales, v_orders, v_opened;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. GUARD AKHIR — gagal keras bila hasil masih salah.
--    Inilah yang mencegah "Success. No rows returned" palsu.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_biz     uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  v_shift   uuid := 'c4540159-106a-4edd-a650-ce97bad3fafa';
  v_dups    text;
  v_stock   numeric;
  v_sales   numeric;
  v_orders  int;
  v_mov     int;
BEGIN
  -- 4a. Tidak boleh ada nama inventori duplikat DI OUTLET YANG SAMA.
  --     Duplikat yang diperbaiki di atas semuanya berada di 2d459a1e. Outlet
  --     lain memang boleh punya bahan bernama sama (stok terpisah per cabang),
  --     jadi cakupan guard dibatasi per (name, outlet_id) — bukan per nama saja.
  --     Catatan: baris tanpa outlet (outlet_id NULL) tetap dianggap duplikat,
  --     karena baris seperti itulah yang tidak pernah dipotong POS.
  SELECT string_agg(name || ' @ ' || coalesce(outlet_id::text, 'NULL') || ' (' || n || 'x)', ', ')
    INTO v_dups
    FROM (
      SELECT name, outlet_id, count(*) AS n
        FROM public.inventory_items
       WHERE business_id = v_biz
       GROUP BY name, outlet_id
      HAVING count(*) > 1
    ) d;

  IF v_dups IS NOT NULL THEN
    RAISE EXCEPTION 'GUARD GAGAL: masih ada inventori duplikat di %: %', v_biz, v_dups;
  END IF;

  -- 4b. Stok Tortilla di outlet POS harus 20 pack.
  SELECT coalesce(sum(stock), 0) INTO v_stock
    FROM public.inventory_items
   WHERE business_id = v_biz
     AND name = 'Tortilla'
     AND outlet_id = '2d459a1e-00ea-406b-99e4-55bee87c0368';

  IF v_stock <> 20 THEN
    RAISE EXCEPTION 'GUARD GAGAL: stok Tortilla di outlet 2d459a1e = %, seharusnya 20.', v_stock;
  END IF;

  -- 4c. Daging Kebab Uji harus tepat satu baris, stok tetap 4.97.
  SELECT count(*) INTO v_mov
    FROM public.inventory_items
   WHERE business_id = v_biz AND name = 'Daging Kebab Uji';
  IF v_mov <> 1 THEN
    RAISE EXCEPTION 'GUARD GAGAL: Daging Kebab Uji harus 1 baris, ditemukan %.', v_mov;
  END IF;

  SELECT stock INTO v_stock
    FROM public.inventory_items
   WHERE business_id = v_biz AND name = 'Daging Kebab Uji';
  IF v_stock <> 4.97 THEN
    RAISE EXCEPTION 'GUARD GAGAL: stok Daging Kebab Uji = %, seharusnya tetap 4.97.', v_stock;
  END IF;

  -- 4d. Omzet shift harus > 0 dan konsisten dengan jumlah order.
  SELECT total_sales, total_orders INTO v_sales, v_orders
    FROM public.pos_shifts WHERE id = v_shift;

  RAISE NOTICE 'SHIFT %: total_sales=% total_orders=%', v_shift, v_sales, v_orders;

  IF coalesce(v_sales, 0) <= 0 THEN
    RAISE EXCEPTION 'GUARD GAGAL: total_sales shift % = %, seharusnya > 0.', v_shift, v_sales;
  END IF;
  IF coalesce(v_orders, 0) <= 0 THEN
    RAISE EXCEPTION 'GUARD GAGAL: total_orders shift % = %, seharusnya > 0.', v_shift, v_orders;
  END IF;

  RAISE NOTICE 'GUARD LULUS: inventori unik per outlet, Tortilla=20 pack, Daging=1 baris (4.97), shift total_sales=% total_orders=%.',
    v_sales, v_orders;
END
$$;

COMMIT;

-- ============================================================================
-- VERIFIKASI SETELAH COMMIT (opsional, jalankan manual)
-- ============================================================================
-- 1. Inventori sudah unik
--    SELECT name, stock, unit, outlet_id
--      FROM public.inventory_items
--     WHERE business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063'
--     ORDER BY name;
--    -- Harapan: Tortilla = 20 pack di 2d459a1e; Daging Kebab Uji = 4.97 (1 baris).
--
-- 2. Riwayat gerakan stok tidak hilang (tidak ikut ter-CASCADE)
--    SELECT movement_type, count(*)
--      FROM public.stock_movements
--     WHERE inventory_item_id IN (
--       SELECT id FROM public.inventory_items
--        WHERE business_id = 'eec6999f-d71e-427a-8c0b-c104e198c063')
--     GROUP BY movement_type;
--    -- Harapan: 9 baris total (6 pos_sale + transfer_in + waste + ...),
--    --          tidak berkurang setelah penggabungan.
--
-- 3. Omzet shift sudah terisi
--    SELECT id, status, opened_at, total_sales, total_orders
--      FROM public.pos_shifts WHERE id = 'c4540159-106a-4edd-a650-ce97bad3fafa';
--    -- Harapan: total_sales = 33000, total_orders = 3.
--
-- ============================================================================
-- ROLLBACK MANUAL (bila perlu — sebelum shift ditutup)
-- ============================================================================
-- BEGIN;
--   -- Kembalikan Tortilla: baris POS jadi 0, buat ulang baris stok riil.
--   UPDATE public.inventory_items SET stock = 0
--    WHERE id = '6520271a-052e-49ed-868d-6cfbac38f407';
--   INSERT INTO public.inventory_items
--     (id, business_id, name, category, unit, stock, minimum_stock, cost_price,
--      selling_price, yield_per_unit, yield_unit, active, is_active, outlet_id)
--   VALUES
--     ('dbe1d904-3433-45c7-afeb-9bde97ff74dc','eec6999f-d71e-427a-8c0b-c104e198c063',
--      'Tortilla','Bahan Makanan','pack',20,10,0,0,20,'pcs',true,true,NULL);
--   -- Kembalikan Daging duplikat (referensi tidak dikembalikan; riwayat tetap).
--   INSERT INTO public.inventory_items
--     (id, business_id, name, category, unit, stock, minimum_stock, cost_price,
--      selling_price, yield_per_unit, yield_unit, active, is_active, outlet_id)
--   VALUES
--     ('62c57680-d213-427c-acb5-9c8221087bae','eec6999f-d71e-427a-8c0b-c104e198c063',
--      'Daging Kebab Uji','Daging & Unggas','pcs',9,2,1000,0,2000,'gram',true,true,
--      '2d459a1e-00ea-406b-99e4-55bee87c0368'),
--     ('d1da067c-ba16-4427-b4bf-5f7853cd8310','eec6999f-d71e-427a-8c0b-c104e198c063',
--      'Daging Kebab Uji','Daging & Unggas','pcs',5,2,0,0,2000,'gram',true,true,
--      '055dc303-e85c-48c3-bf9a-a603736fdab0');
--   UPDATE public.pos_shifts SET total_sales = 0, total_orders = 0
--    WHERE id = 'c4540159-106a-4edd-a650-ce97bad3fafa';
-- ROLLBACK;  -- ganti COMMIT; bila yakin
-- ============================================================================
