-- ============================================================================
-- 01_CLEANUP_TEST_DATA.sql
--
-- Tujuan: menghapus data UJI sebelum hari pertama jualan, tanpa menyentuh
--         data operasional yang sah.
--
-- DIJALANKAN MANUAL di Supabase -> SQL Editor. JANGAN dijalankan otomatis.
-- Seluruhnya dalam SATU transaksi: bila ada error ATAU ada guard yang gagal,
-- COMMIT tidak tercapai dan SEMUA perubahan dibatalkan.
--
-- ===========================================================================
-- YANG DIPERTAHANKAN (guard akan MENGAGALKAN transaksi bila tersentuh)
-- ===========================================================================
--   * business  eec6999f-d71e-427a-8c0b-c104e198c063  ("Kebab's Choice")
--   * outlet    2d459a1e-00ea-406b-99e4-55bee87c0368  ("kebab pasar jumat")
--   * akun      kebabs.choicepasar@gmail.com, ujicobaajaoke@gmail.com
--   * 9 baris staff_profiles business eec6999f (7 karyawan ber-face_descriptor
--     + 2 akun perangkat POS) beserta face_descriptor-nya
--   * receipt_settings business eec6999f
--   * produk "Original" (da222212-...), 4 inventory_items, 2 menu_recipes
--   * 42 order sah (total > Rp 6) + sales_order_items-nya
--   * bisnis LAIN yang punya omzet nyata: "kebabs choice" (35a999b9)
--     -> SENGAJA TIDAK dihapus. Lihat CATATAN BISNIS DUMMY di bawah.
--
-- ===========================================================================
-- YANG DIHAPUS
-- ===========================================================================
--   1. Produk uji:  "tes menu" (Rp 1), "Kebab Uji Test" (Rp 0)
--   2. Order uji:   total <= Rp 6 (42 order)  +  sales_order_items-nya
--   3. Shift uji:   pos_shifts berstatus closed dengan total_sales = 0
--                   (shift ini hanya wadah uji; tidak ada transaksi sah)
--   4. Bisnis dummy: 0268ce37 (AKUARIUM), 567c64f5 & f71ee37f
--      (Flagship Cafe), a111d67d (bakso), 36c8735a (sd), fe440d01 (lkbh),
--      5fecce3d (arsip "kebab")
--
--   5. Shift nyasar efba670c (sebelumnya berstatus OPEN di bisnis arsip 5fecce3d,
--      outlet 2d459a1e, dibuat ujicobaajaoke@gmail.com, 0 order sah).
--      Lihat BAGIAN 1a di bawah — ditutup lebih dulu, lalu dihapus bersama baris
--      bisnis 5fecce3d oleh BAGIAN 1.
--
--   5fecce3d sudah kosong (dikonsolidasikan), tinggal baris bisnisnya.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. SNAPSHOT SEBELUM (tercatat di output, untuk bukti)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  RAISE NOTICE '=== SEBELUM CLEANUP ===';
  FOR r IN
    SELECT 'businesses' AS t, count(*) AS n FROM public.businesses
    UNION ALL SELECT 'outlets', count(*) FROM public.outlets
    UNION ALL SELECT 'products', count(*) FROM public.products
    UNION ALL SELECT 'sales_orders', count(*) FROM public.sales_orders
    UNION ALL SELECT 'sales_order_items', count(*) FROM public.sales_order_items
    UNION ALL SELECT 'pos_shifts', count(*) FROM public.pos_shifts
    UNION ALL SELECT 'staff_profiles', count(*) FROM public.staff_profiles
    UNION ALL SELECT 'receipt_settings', count(*) FROM public.receipt_settings
  LOOP
    RAISE NOTICE '  % = %', r.t, r.n;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 1a. TUTUP SHIFT NYASAR SEBELUM PENGHAPUSAN
--
--     Shift efba670c tertulis OPEN di bawah bisnis arsip 5fecce3d padahal
--     outletnya (2d459a1e) milik eec6999f. Penyebabnya: aplikasi memakai
--     business_id lama dari localStorage, bukan outlet.business_id — sudah
--     diperbaiki di kode. Di sini shift itu ditutup lebih dulu supaya:
--       * tidak ada tabel lain yang menolak karena "masih ada shift OPEN", dan
--       * jejak audit (0 order sah) tetap terbaca sebelum barisnya dihapus.
--
--     AMAN: hanya menyentuh shift yang outlet-nya BUKAN milik bisnis yang
--     dipertahankan, atau shift di bisnis arsip itu sendiri. Shift sah di
--     eec6999f TIDAK disentuh.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_keep_business uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  v_archive_business uuid := '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
  v_stray uuid := 'efba670c';
  v_closed int;
BEGIN
  -- 1a.1 Shift nyasar terdokumentasi (efba670c...) — tutup bila masih OPEN.
  UPDATE public.pos_shifts
     SET status = 'closed',
         end_time = coalesce(end_time, now()),
         notes = coalesce(notes || E'\n', '') ||
                 'Ditutup oleh 01_CLEANUP_TEST_DATA.sql: shift nyasar di bawah bisnis arsip '
                 '(business_id tidak cocok dengan outlet.business_id).',
         updated_at = now()
   WHERE status = 'open'
     AND (id::text LIKE v_stray || '%' OR business_id = v_archive_business);
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RAISE NOTICE 'Shift nyasar %* ditutup: %', v_stray, v_closed;

  -- 1a.2 Setiap shift OPEN yang outlet-nya milik bisnis LAIN (kasus umum yang sama).
  UPDATE public.pos_shifts s
     SET status = 'closed',
         end_time = coalesce(s.end_time, now()),
         notes = coalesce(s.notes || E'\n', '') ||
                 'Ditutup oleh 01_CLEANUP_TEST_DATA.sql: business_id shift tidak cocok dengan outlets.business_id.',
         updated_at = now()
    FROM public.outlets o
   WHERE s.status = 'open'
     AND s.outlet_id = o.id
     AND s.business_id IS DISTINCT FROM o.business_id
     AND o.business_id = v_keep_business;
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RAISE NOTICE 'Shift OPEN dengan business_id silang ditutup: %', v_closed;
END $$;

-- ---------------------------------------------------------------------------
-- 1. HAPUS BISNIS DUMMY
--    FK: outlets/products/sales_orders dkk -> businesses ON DELETE CASCADE,
--        jadi menghapus bisnis akan ikut menghapus isinya.
--    Karena itu SEMUA baris di bisnis ini dihapus eksplisit lebih dulu,
--    supaya jelas apa yang hilang (dan guard di bawah bisa memverifikasi).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_dummy uuid[] := ARRAY[
    '0268ce37-db46-4581-9097-468a68a38707', -- AKUARIUM
    '567c64f5-7752-44a3-a186-7c827b29c9a6', -- KebabsChoicePOS Flagship Cafe (duplikat)
    'f71ee37f-974c-405c-b19d-6994e63c1e70', -- KebabsChoicePOS Flagship Cafe
    'a111d67d-45e3-42ec-aeba-0cf566b5e486', -- bakso
    '36c8735a-28ae-4b31-b049-11a31a5bc670', -- sd
    'fe440d01-fc3c-4db6-b67d-ab39d71125e5', -- lkbh
    '5fecce3d-92ee-430b-af5c-fbc9e9951bcb'  -- (ARSIP) kebab
  ];
BEGIN
  -- 1a. Baris anak yang tidak ON DELETE CASCADE
  DELETE FROM public.sales_order_items
   WHERE order_id IN (SELECT id FROM public.sales_orders WHERE business_id = ANY (v_dummy));

  DELETE FROM public.recipe_items
   WHERE recipe_id IN (SELECT id FROM public.recipes WHERE business_id = ANY (v_dummy));

  DELETE FROM public.cash_movements   WHERE business_id = ANY (v_dummy);
  DELETE FROM public.stock_movements  WHERE business_id = ANY (v_dummy);
  DELETE FROM public.qris_transactions WHERE business_id = ANY (v_dummy);
  DELETE FROM public.kds_tickets      WHERE business_id = ANY (v_dummy);
  DELETE FROM public.open_bills       WHERE business_id = ANY (v_dummy);
  DELETE FROM public.staff_attendances WHERE business_id = ANY (v_dummy);
  DELETE FROM public.staff_payrolls   WHERE business_id = ANY (v_dummy);
  DELETE FROM public.customers        WHERE business_id = ANY (v_dummy);
  DELETE FROM public.staff_profiles   WHERE business_id = ANY (v_dummy);
  DELETE FROM public.receipt_settings WHERE business_id = ANY (v_dummy);
  DELETE FROM public.menu_recipes     WHERE business_id = ANY (v_dummy);
  DELETE FROM public.recipes          WHERE business_id = ANY (v_dummy);
  DELETE FROM public.pos_shifts       WHERE business_id = ANY (v_dummy);
  DELETE FROM public.sales_orders     WHERE business_id = ANY (v_dummy);
  DELETE FROM public.products         WHERE business_id = ANY (v_dummy);
  DELETE FROM public.inventory_items  WHERE business_id = ANY (v_dummy);
  DELETE FROM public.business_members WHERE business_id = ANY (v_dummy);

  -- 1b. Bisnisnya
  DELETE FROM public.businesses WHERE id = ANY (v_dummy);

  RAISE NOTICE 'Bisnis dummy dihapus: %', array_length(v_dummy, 1);
END $$;

-- ---------------------------------------------------------------------------
-- 2. HAPUS ORDER UJI (total <= Rp 6) DI BISNIS YANG DIPERTAHANKAN
--    Definisi ketat: hanya order bernilai sangat kecil (Rp 1-6).
--    Order sah termurah di produksi adalah Rp 11.000, jadi ambang ini aman.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_keep_business uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  v_ids uuid[];
  v_count int;
BEGIN
  SELECT array_agg(id) INTO v_ids
    FROM public.sales_orders
   WHERE business_id = v_keep_business
     AND total <= 6;

  IF v_ids IS NULL THEN
    RAISE NOTICE 'Tidak ada order uji <= Rp 6.';
  ELSE
    DELETE FROM public.sales_order_items WHERE order_id = ANY (v_ids);

    -- Lepas referensi order_id pada tabel yang memakai ON DELETE SET NULL
    UPDATE public.stock_movements SET order_id = NULL WHERE order_id = ANY (v_ids);
    UPDATE public.qris_transactions SET order_id = NULL WHERE order_id = ANY (v_ids);

    DELETE FROM public.sales_orders WHERE id = ANY (v_ids);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RAISE NOTICE 'Order uji dihapus: % order', v_count;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. HAPUS PRODUK UJI
--    "tes menu" & "Kebab Uji Test" beserta varian, resep, dan item menu-nya.
--    "Original" TIDAK disentuh.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_keep_business uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  v_prod uuid[];
BEGIN
  SELECT array_agg(id) INTO v_prod
    FROM public.products
   WHERE business_id = v_keep_business
     AND (
       name IN ('tes menu', 'Kebab Uji Test')
       OR (name ILIKE 'tes menu%')
       OR (name ILIKE '%uji test%')
     );

  IF v_prod IS NULL THEN
    RAISE NOTICE 'Tidak ada produk uji ditemukan.';
  ELSE
    -- Varian & resep (sebagian tidak ON DELETE CASCADE)
    DELETE FROM public.menu_variant_options
     WHERE group_id IN (SELECT id FROM public.menu_variant_groups WHERE product_id = ANY (v_prod));
    DELETE FROM public.menu_variant_groups WHERE product_id = ANY (v_prod);
    DELETE FROM public.menu_modifiers      WHERE product_id = ANY (v_prod) OR menu_item_id = ANY (v_prod);
    DELETE FROM public.outlet_menu_items   WHERE product_id = ANY (v_prod) OR menu_item_id = ANY (v_prod);

    DELETE FROM public.recipe_items
     WHERE recipe_id IN (
       SELECT id FROM public.recipes WHERE product_id = ANY (v_prod)
       UNION
       SELECT id FROM public.menu_recipes WHERE product_id = ANY (v_prod) OR menu_item_id = ANY (v_prod)
     );
    DELETE FROM public.recipes       WHERE product_id = ANY (v_prod) OR menu_item_id = ANY (v_prod);
    DELETE FROM public.menu_recipes  WHERE product_id = ANY (v_prod) OR menu_item_id = ANY (v_prod);

    DELETE FROM public.menu_items    WHERE id = ANY (v_prod);
    DELETE FROM public.products      WHERE id = ANY (v_prod);

    RAISE NOTICE 'Produk uji dihapus: %', array_length(v_prod, 1);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. HAPUS SHIFT UJI
--
--    PENTING: `pos_shifts.total_sales` TIDAK PERNAH diisi oleh aplikasi
--    (selalu 0 di 6/6 shift), jadi kolom itu TIDAK BOLEH dipakai sebagai
--    kriteria. Yang dipakai adalah kebenaran sesungguhnya: apakah ada order
--    sah (total > Rp 6) di dalam rentang waktu shift tersebut.
--
--    Hasilnya: hanya shift yang benar-benar kosong dari transaksi sah yang
--    dihapus. Shift yang membungkus penjualan nyata (walau label uji)
--    TETAP DIPERTAHANKAN karena menghapusnya akan menghilangkan jejak
--    rekonsiliasi kas.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_keep_business uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  v_outlet uuid := '2d459a1e-00ea-406b-99e4-55bee87c0368';
  v_ids uuid[];
  v_kept int;
  v_open int;
BEGIN
  -- Shift OPEN yang masih tersisa di outlet operasional sekarang hanya shift sah milik
  -- eec6999f. Shift nyasar (bisnis arsip / business_id silang) sudah ditutup di BAGIAN 1a,
  -- jadi guard ini tidak lagi membatalkan seluruh pembersihan. Shift sah memang TIDAK
  -- boleh dihapus — tutup manual bila memang sudah selesai.
  SELECT count(*) INTO v_open
    FROM public.pos_shifts
   WHERE business_id = v_keep_business AND status = 'open';

  IF v_open > 0 THEN
    RAISE NOTICE 'PERHATIAN: % shift OPEN sah milik eec6999f dibiarkan utuh (tutup manual bila perlu).', v_open;
  END IF;

  -- Shift uji = closed, dan TIDAK ada order sah di dalam rentangnya.
  SELECT array_agg(s.id) INTO v_ids
    FROM public.pos_shifts s
   WHERE s.business_id = v_keep_business
     AND s.outlet_id = v_outlet
     AND s.status = 'closed'
     AND NOT EXISTS (
       SELECT 1 FROM public.sales_orders o
        WHERE o.business_id = v_keep_business
          AND o.status = 'paid'
          AND o.total > 6
          AND o.created_at >= s.start_time
          AND o.created_at <= coalesce(s.end_time, now())
     );

  SELECT count(*) INTO v_kept
    FROM public.pos_shifts s
   WHERE s.business_id = v_keep_business
     AND s.outlet_id = v_outlet
     AND s.status = 'closed'
     AND EXISTS (
       SELECT 1 FROM public.sales_orders o
        WHERE o.business_id = v_keep_business
          AND o.status = 'paid'
          AND o.total > 6
          AND o.created_at >= s.start_time
          AND o.created_at <= coalesce(s.end_time, now())
     );

  IF v_ids IS NULL THEN
    RAISE NOTICE 'Tidak ada shift uji untuk dihapus.';
  ELSE
    DELETE FROM public.cash_movements WHERE shift_id = ANY (v_ids);
    DELETE FROM public.pos_shifts    WHERE id = ANY (v_ids);
    RAISE NOTICE 'Shift uji dihapus: % | shift berisi penjualan sah DIPERTAHANKAN: %',
      array_length(v_ids, 1), v_kept;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. LAPOR (TIDAK MENGHAPUS) — inventori ganda
--    Ada 2 baris "Daging Kebab Uji" di outlet yang sama:
--      ea4473be (stok 5, Rp 120.000) -> DIPAKAI resep "Resep Original"
--      62c57680 (stok 9, Rp 1.000)   -> TIDAK dipakai resep
--    Skrip ini SENGAJA TIDAK menghapus item inventori, karena item itu punya
--    riwayat stock_movements (waste/transfer). Menghapusnya akan menghapus
--    jejak audit stok. Bereskan manual di menu Inventori bila diinginkan.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_keep_business uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  r record;
BEGIN
  RAISE NOTICE '=== INVENTORI PERLU DIBERESKAN MANUAL (tidak dihapus skrip ini) ===';
  FOR r IN
    SELECT ii.id, ii.name, ii.outlet_id, ii.stock, ii.cost_price,
           (SELECT count(*) FROM public.recipe_items ri WHERE ri.inventory_item_id = ii.id) AS dipakai_resep
      FROM public.inventory_items ii
     WHERE ii.business_id = v_keep_business
       AND ii.name IN (
         SELECT name FROM public.inventory_items
          WHERE business_id = v_keep_business
          GROUP BY name HAVING count(*) > 1
       )
     ORDER BY ii.name, ii.created_at
  LOOP
    RAISE NOTICE '  % | % | outlet % | stok % | cost % | dipakai resep: %',
      r.id, r.name, coalesce(r.outlet_id::text, '-'), r.stock, r.cost_price, r.dipakai_resep;
  END LOOP;
END $$;

-- ===========================================================================
-- 6. GUARD AKHIR — transaksi DIGAGALKAN bila ada yang wajib utuh hilang
-- ===========================================================================
DO $$
DECLARE
  v_keep_business uuid := 'eec6999f-d71e-427a-8c0b-c104e198c063';
  v_outlet uuid := '2d459a1e-00ea-406b-99e4-55bee87c0368';
  v_n int;
  v_faces int;
BEGIN
  -- 6a. Bisnis wajib ada
  SELECT count(*) INTO v_n FROM public.businesses WHERE id = v_keep_business;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'GUARD: business eec6999f hilang!';
  END IF;

  -- 6b. Outlet operasional wajib ada & milik bisnis yang benar
  SELECT count(*) INTO v_n
    FROM public.outlets WHERE id = v_outlet AND business_id = v_keep_business;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'GUARD: outlet kebab pasar jumat hilang / pindah bisnis!';
  END IF;

  -- 6c. staff_profiles wajib utuh: 9 baris, 7 di antaranya ber-face_descriptor
  SELECT count(*), count(*) FILTER (WHERE face_descriptor IS NOT NULL)
    INTO v_n, v_faces
    FROM public.staff_profiles WHERE business_id = v_keep_business;
  IF v_n <> 9 THEN
    RAISE EXCEPTION 'GUARD: staff_profiles harus 9 baris, ditemukan %', v_n;
  END IF;
  IF v_faces <> 7 THEN
    RAISE EXCEPTION 'GUARD: face_descriptor harus 7, ditemukan %', v_faces;
  END IF;

  -- 6d. receipt_settings wajib ada minimal 1
  SELECT count(*) INTO v_n FROM public.receipt_settings WHERE business_id = v_keep_business;
  IF v_n < 1 THEN
    RAISE EXCEPTION 'GUARD: receipt_settings hilang!';
  END IF;

  -- 6e. Produk "Original" wajib tetap ada
  SELECT count(*) INTO v_n
    FROM public.products
   WHERE id = 'da222212-d5f0-4443-9688-23cdebf11854'
     AND business_id = v_keep_business;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'GUARD: produk Original hilang!';
  END IF;

  -- 6f. Tidak boleh ada order uji tersisa
  SELECT count(*) INTO v_n
    FROM public.sales_orders WHERE business_id = v_keep_business AND total <= 6;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'GUARD: masih ada % order uji (<= Rp 6)', v_n;
  END IF;

  -- 6g. Tidak boleh ada produk uji tersisa
  SELECT count(*) INTO v_n
    FROM public.products
   WHERE business_id = v_keep_business
     AND (name IN ('tes menu','Kebab Uji Test') OR name ILIKE '%uji test%');
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'GUARD: masih ada % produk uji', v_n;
  END IF;

  RAISE NOTICE 'GUARD LULUS: bisnis, outlet, 9 staf (7 face), receipt, Original utuh.';
END $$;

-- ---------------------------------------------------------------------------
-- 7. SNAPSHOT SESUDAH
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  RAISE NOTICE '=== SESUDAH CLEANUP ===';
  FOR r IN
    SELECT 'businesses' AS t, count(*) AS n FROM public.businesses
    UNION ALL SELECT 'outlets', count(*) FROM public.outlets
    UNION ALL SELECT 'products', count(*) FROM public.products
    UNION ALL SELECT 'sales_orders', count(*) FROM public.sales_orders
    UNION ALL SELECT 'sales_order_items', count(*) FROM public.sales_order_items
    UNION ALL SELECT 'pos_shifts', count(*) FROM public.pos_shifts
    UNION ALL SELECT 'staff_profiles', count(*) FROM public.staff_profiles
    UNION ALL SELECT 'receipt_settings', count(*) FROM public.receipt_settings
  LOOP
    RAISE NOTICE '  % = %', r.t, r.n;
  END LOOP;
END $$;

COMMIT;

-- ============================================================================
-- CATATAN BISNIS DUMMY — BACA SEBELUM MENJALANKAN
-- ============================================================================
-- Bisnis "kebabs choice" (35a999b9-1e31-43bf-a532-3136f7340611) SENGAJA TIDAK
-- dihapus oleh skrip ini, meskipun namanya mirip bisnis operasional.
-- Alasannya: isinya BUKAN data Rp 1, melainkan 5 order senilai total
-- Rp 764.000 (Kopi Aren / Matcha Cloud / Croissant) dari 24-25 Sep 2026.
-- Itu data demo template kafe, tapi nilainya nyata-nyata tercatat sebagai omzet.
--
-- Bila Anda memastikan itu demo dan ingin dihapus, jalankan TERPISAH:
--
--   BEGIN;
--   DELETE FROM public.sales_order_items
--    WHERE order_id IN (SELECT id FROM public.sales_orders
--                         WHERE business_id='35a999b9-1e31-43bf-a532-3136f7340611');
--   DELETE FROM public.sales_orders    WHERE business_id='35a999b9-1e31-43bf-a532-3136f7340611';
--   DELETE FROM public.business_members WHERE business_id='35a999b9-1e31-43bf-a532-3136f7340611';
--   DELETE FROM public.outlets          WHERE business_id='35a999b9-1e31-43bf-a532-3136f7340611';
--   DELETE FROM public.businesses       WHERE id='35a999b9-1e31-43bf-a532-3136f7340611';
--   COMMIT;
--
-- ============================================================================
-- VERIFIKASI SETELAH COMMIT
-- ============================================================================
-- 1. Sisa bisnis
--    SELECT id, name FROM public.businesses ORDER BY name;
--
-- 2. Yang wajib utuh
--    SELECT count(*) AS staf, count(face_descriptor) AS ber_face
--      FROM public.staff_profiles WHERE business_id='eec6999f-d71e-427a-8c0b-c104e198c063';
--    SELECT count(*) AS receipt FROM public.receipt_settings
--     WHERE business_id='eec6999f-d71e-427a-8c0b-c104e198c063';
--    SELECT count(*) AS outlet FROM public.outlets
--     WHERE id='2d459a1e-00ea-406b-99e4-55bee87c0368';
--
-- 3. Order yang tersisa + omzet
--    SELECT count(*) AS order_sah, sum(total) AS omzet
--      FROM public.sales_orders WHERE business_id='eec6999f-d71e-427a-8c0b-c104e198c063';
--    -- Harapan: 42 order, omzet Rp 2.014.300 (total lama 2.014.360 - 42 order uji = Rp 60)
--
-- 4. Tidak ada lagi produk uji / order uji
--    SELECT name FROM public.products
--     WHERE business_id='eec6999f-d71e-427a-8c0b-c104e198c063';
--    -- Harapan: hanya "Original"
--
-- 5. Shift nyasar efba670c sudah hilang dan tidak ada shift silang tersisa
--    SELECT id, business_id, outlet_id, status FROM public.pos_shifts
--     WHERE id::text LIKE 'efba670c%';
--    -- Harapan: 0 baris
--
--    SELECT count(*) AS shift_business_silang
--      FROM public.pos_shifts s
--      JOIN public.outlets o ON o.id = s.outlet_id
--     WHERE s.business_id IS DISTINCT FROM o.business_id;
--    -- Harapan: 0
--
--    SELECT count(*) AS shift_open_arsip
--      FROM public.pos_shifts
--     WHERE status = 'open'
--       AND business_id = '5fecce3d-92ee-430b-af5c-fbc9e9951bcb';
--    -- Harapan: 0
