-- ============================================================================
-- 20261207010000_tenant_isolation_rls.sql
--
-- MENGGANTIKAN seluruh policy permisif `USING (true)` dengan isolasi per bisnis.
--
-- KENAPA: policy `Allow authenticated full access to *`, `Manage *`,
-- `Public read *`, dan `Public and authenticated read for *` memakai
-- USING (true)/WITH CHECK (true). Karena policy Postgres digabung dengan OR,
-- policy permisif itu MENANG atas policy berbasis business_members, sehingga
-- setiap user yang login (kasir sekalipun) dapat membaca & menulis data
-- SEMUA bisnis. Anon juga bisa membaca menu & menulis qris_transactions.
--
-- SIFAT: IDEMPOTEN. Aman dijalankan ulang berkali-kali di SQL Editor Supabase.
-- Semua CREATE POLICY didahului DROP POLICY IF EXISTS, dan ada penyapu dinamis
-- (bagian 2c) yang menghapus policy permisif APA PUN — tanpa peduli namanya —
-- pada seluruh tabel target, termasuk yang dibuat langsung di Dashboard.
--
-- BANGUN-BANGUN PENTING:
--   1. `business_members.role` bertipe enum public.business_member_role,
--      sedangkan user_has_business_role() menerima text[]. Perbandingan
--      enum = ANY(text[]) TIDAK punya operator (ERROR 42883). Karena itu
--      SELALU `m.role::text = ANY (p_roles)`. Tanpa cast ini CREATE FUNCTION
--      gagal dan SELURUH policy pengganti tidak pernah terpasang.
--   2. Gate "anggota" memakai user_has_tenant_access(), bukan
--      user_has_business_access(): akun tablet POS cabang bisa hanya tercatat
--      di outlets.settings (outlet_login_email / outlet_login_account /
--      manager_user_id / assigned_staff_ids) atau di staff_profiles.user_id.
--   3. Baca (SELECT) dan tulis (INSERT/UPDATE) dibuka untuk SEMUA anggota
--      tenant supaya kasir & HQ tidak terkunci saat transaksi, cetak struk,
--      shift, dan stok. Yang dibatasi per-role hanya DELETE data master.
--      Isolasi antar-bisnis tetap terjaga: setiap baris hanya terlihat dan
--      hanya bisa diubah oleh tenant pemiliknya.
--
-- SEBELUM MENJALANKAN: backfill baris dengan business_id NULL (lihat blok
-- verifikasi di bagian akhir file) — baris NULL akan tidak terlihat oleh user
-- biasa karena EXISTS pada NULL selalu false.
--
-- ROLLBACK: drop semua policy `strict_*`, lalu recreate policy permisif dari
-- MASTER_SCHEMA_SYNC.sql dan migrasi asal tiap tabel.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Guard: pastikan semua tabel target ada sebelum DDL dijalankan.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(t, ', ')
    INTO missing
  FROM unnest(ARRAY[
    'businesses', 'outlets', 'business_members', 'customers',
    'products', 'menu_categories', 'menu_items', 'menu_modifiers',
    'menu_variant_groups', 'menu_variant_options', 'menu_recipes', 'recipes',
    'recipe_items', 'ingredients', 'inventory_items', 'outlet_menu_items',
    'sales_orders', 'sales_order_items',
    'staff_profiles', 'staff_shifts', 'staff_attendances', 'staff_payrolls',
    'pos_shifts', 'cash_movements', 'qris_transactions', 'stock_movements',
    'suppliers', 'purchase_orders', 'purchase_order_items',
    'stock_opnames', 'stock_opname_items', 'stock_transfers',
    'stock_transfer_items', 'waste_records', 'receipt_settings'
  ]) AS t
  WHERE to_regclass('public.' || t) IS NULL;

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'RLS tenant: tabel berikut tidak ditemukan: %', missing;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Helper functions
-- ----------------------------------------------------------------------------

-- Semua business_id yang boleh diakses caller (owned + member).
CREATE OR REPLACE FUNCTION public.current_user_business_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT b.id
    FROM public.businesses b
   WHERE b.owner_id = auth.uid()
  UNION
  SELECT m.business_id
    FROM public.business_members m
   WHERE m.user_id = auth.uid();
$$;

-- Apakah caller punya akses (owner atau member) ke business ini?
CREATE OR REPLACE FUNCTION public.user_has_business_access(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_business_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.current_user_business_ids() AS ids(id)
        WHERE ids.id = p_business_id
     );
$$;

-- Apakah caller punya salah satu role pada business ini?
-- Owner selalu lolos (via businesses.owner_id), role lain via business_members.
-- WAJIB: m.role::text — role adalah enum, p_roles adalah text[].
CREATE OR REPLACE FUNCTION public.user_has_business_role(p_business_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_business_id IS NOT NULL
     AND (
       EXISTS (
         SELECT 1 FROM public.businesses b
          WHERE b.id = p_business_id AND b.owner_id = auth.uid()
       )
       OR EXISTS (
         SELECT 1 FROM public.business_members m
          WHERE m.business_id = p_business_id
            AND m.user_id = auth.uid()
            AND m.role::text = ANY (p_roles)
       )
     );
$$;

-- Gate "anggota tenant" untuk SEMUA tabel: owner, business_members,
-- staff_profiles.user_id, dan akun perangkat/terminal outlet yang hanya
-- tercatat di outlets.settings.
--
-- Ini satu-satunya jalur bagi tablet kasir cabang yang tidak punya baris
-- business_members. Tanpa jalur ini, kasir terkunci dari transaksi, cetak
-- struk, shift, dan stok.
CREATE OR REPLACE FUNCTION public.user_has_tenant_access(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
     AND p_business_id IS NOT NULL
     AND (
       public.user_has_business_access(p_business_id)
       OR EXISTS (
         SELECT 1 FROM public.staff_profiles sp
          WHERE sp.business_id = p_business_id
            AND sp.user_id = auth.uid()
       )
       OR EXISTS (
         SELECT 1 FROM public.outlets o
          WHERE o.business_id = p_business_id
            AND o.settings IS NOT NULL
            AND (
              (
                coalesce(auth.jwt() ->> 'email', '') <> ''
                AND lower(coalesce(o.settings ->> 'outlet_login_email', '')) =
                    lower(auth.jwt() ->> 'email')
              )
              OR (
                coalesce(auth.jwt() ->> 'email', '') <> ''
                AND lower(coalesce(o.settings -> 'outlet_login_account' ->> 'email', '')) =
                    lower(auth.jwt() ->> 'email')
              )
              OR (o.settings -> 'outlet_login_account' ->> 'user_id') = auth.uid()::text
              OR (o.settings ->> 'manager_user_id') = auth.uid()::text
              OR (
                jsonb_typeof(o.settings -> 'assigned_staff_ids') = 'array'
                AND (o.settings -> 'assigned_staff_ids') ? (auth.uid()::text)
              )
            )
       )
     );
$$;

REVOKE ALL ON FUNCTION public.current_user_business_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_has_business_access(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_has_business_role(uuid, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_has_tenant_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_business_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_business_access(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_business_role(uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_tenant_access(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Hapus policy permisif yang lama
-- ----------------------------------------------------------------------------

-- 2a. 23 tabel yang dilaporkan masih terbuka di produksi.
DROP POLICY IF EXISTS "Allow authenticated full access to waste_records" ON public.waste_records;
DROP POLICY IF EXISTS "Allow authenticated full access to menu_categories" ON public.menu_categories;
DROP POLICY IF EXISTS "Allow authenticated full access to menu_variant_groups" ON public.menu_variant_groups;
DROP POLICY IF EXISTS "Allow authenticated full access to menu_variant_options" ON public.menu_variant_options;
DROP POLICY IF EXISTS "Allow authenticated full access to menu_modifiers" ON public.menu_modifiers;
DROP POLICY IF EXISTS "Allow authenticated full access to outlet_menu_items" ON public.outlet_menu_items;
DROP POLICY IF EXISTS "Allow authenticated full access to menu_recipes" ON public.menu_recipes;
DROP POLICY IF EXISTS "Allow authenticated full access to recipes" ON public.recipes;
DROP POLICY IF EXISTS "Allow authenticated full access to ingredients" ON public.ingredients;
DROP POLICY IF EXISTS "Allow authenticated full access to recipe_items" ON public.recipe_items;
DROP POLICY IF EXISTS "Allow authenticated full access to stock_movements" ON public.stock_movements;
DROP POLICY IF EXISTS "Allow authenticated full access to suppliers" ON public.suppliers;
DROP POLICY IF EXISTS "Allow authenticated full access to purchase_orders" ON public.purchase_orders;
DROP POLICY IF EXISTS "Allow authenticated full access to purchase_order_items" ON public.purchase_order_items;
DROP POLICY IF EXISTS "Allow authenticated full access to stock_opnames" ON public.stock_opnames;
DROP POLICY IF EXISTS "Allow authenticated full access to stock_opname_items" ON public.stock_opname_items;
DROP POLICY IF EXISTS "Allow authenticated full access to stock_transfers" ON public.stock_transfers;
DROP POLICY IF EXISTS "Allow authenticated full access to stock_transfer_items" ON public.stock_transfer_items;
DROP POLICY IF EXISTS "Allow authenticated full access to cash_movements" ON public.cash_movements;
DROP POLICY IF EXISTS "Allow authenticated full access to staff_shifts" ON public.staff_shifts;
DROP POLICY IF EXISTS "Allow authenticated full access to staff_payrolls" ON public.staff_payrolls;
DROP POLICY IF EXISTS "Allow authenticated full access to receipt_settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "Allow authenticated full access to qris_transactions" ON public.qris_transactions;

-- 2b. Nama lama lain yang juga permisif.
DROP POLICY IF EXISTS "Allow authenticated full access to businesses" ON public.businesses;
DROP POLICY IF EXISTS "Allow authenticated full access to outlets" ON public.outlets;
DROP POLICY IF EXISTS "Allow authenticated full access to products" ON public.products;
DROP POLICY IF EXISTS "Allow authenticated full access to menu_items" ON public.menu_items;
DROP POLICY IF EXISTS "Allow authenticated full access to sales_orders" ON public.sales_orders;
DROP POLICY IF EXISTS "Allow authenticated full access to sales_order_items" ON public.sales_order_items;
DROP POLICY IF EXISTS "Allow authenticated full access to inventory_items" ON public.inventory_items;
DROP POLICY IF EXISTS "Allow authenticated full access to staff_profiles" ON public.staff_profiles;
DROP POLICY IF EXISTS "Allow authenticated full access to staff_attendances" ON public.staff_attendances;
DROP POLICY IF EXISTS "Allow authenticated full access to pos_shifts" ON public.pos_shifts;

-- 20261003010000_comprehensive_menu_management_schema.sql
DROP POLICY IF EXISTS "Public read menu_categories" ON public.menu_categories;
DROP POLICY IF EXISTS "Manage menu_categories" ON public.menu_categories;
DROP POLICY IF EXISTS "Public read products" ON public.products;
DROP POLICY IF EXISTS "Manage products" ON public.products;
DROP POLICY IF EXISTS "Public read menu_items" ON public.menu_items;
DROP POLICY IF EXISTS "Manage menu_items" ON public.menu_items;
DROP POLICY IF EXISTS "Public read menu_variant_groups" ON public.menu_variant_groups;
DROP POLICY IF EXISTS "Manage menu_variant_groups" ON public.menu_variant_groups;
DROP POLICY IF EXISTS "Public read menu_variant_options" ON public.menu_variant_options;
DROP POLICY IF EXISTS "Manage menu_variant_options" ON public.menu_variant_options;
DROP POLICY IF EXISTS "Public read menu_recipes" ON public.menu_recipes;
DROP POLICY IF EXISTS "Manage menu_recipes" ON public.menu_recipes;
DROP POLICY IF EXISTS "Public read recipes" ON public.recipes;
DROP POLICY IF EXISTS "Manage recipes" ON public.recipes;
DROP POLICY IF EXISTS "Public read recipe_items" ON public.recipe_items;
DROP POLICY IF EXISTS "Manage recipe_items" ON public.recipe_items;
DROP POLICY IF EXISTS "Public read inventory_items" ON public.inventory_items;
DROP POLICY IF EXISTS "Manage inventory_items" ON public.inventory_items;
DROP POLICY IF EXISTS "Public read ingredients" ON public.ingredients;
DROP POLICY IF EXISTS "Manage ingredients" ON public.ingredients;
DROP POLICY IF EXISTS "Public read outlet_menu_items" ON public.outlet_menu_items;
DROP POLICY IF EXISTS "Manage outlet_menu_items" ON public.outlet_menu_items;

-- 20260930040000_menu_variant_groups.sql (policy publik, tanpa TO authenticated)
DROP POLICY IF EXISTS "Public and authenticated read for menu_variant_groups" ON public.menu_variant_groups;
DROP POLICY IF EXISTS "Manage menu_variant_groups for authenticated" ON public.menu_variant_groups;
DROP POLICY IF EXISTS "Public and authenticated read for menu_variant_options" ON public.menu_variant_options;
DROP POLICY IF EXISTS "Manage menu_variant_options for authenticated" ON public.menu_variant_options;

-- 20260930000000_pos_shifts_and_cash_movements.sql
DROP POLICY IF EXISTS "Authenticated users can manage pos_shifts" ON public.pos_shifts;
DROP POLICY IF EXISTS "Authenticated users can manage cash_movements" ON public.cash_movements;

-- 20260930030000_hr_staff_attendance_payroll.sql
DROP POLICY IF EXISTS "Authenticated users can manage staff_profiles" ON public.staff_profiles;
DROP POLICY IF EXISTS "Authenticated users can manage staff_shifts" ON public.staff_shifts;
DROP POLICY IF EXISTS "Authenticated users can manage staff_attendances" ON public.staff_attendances;
DROP POLICY IF EXISTS "Authenticated users can manage staff_payrolls" ON public.staff_payrolls;

-- 20260928060000 / 20261201000000_receipt_settings.sql
DROP POLICY IF EXISTS "Members can view receipt settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "Admins and Owners can insert receipt settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "Admins and Owners can update receipt settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "Admins and Owners can delete receipt settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "Business members can select receipt settings" ON public.receipt_settings;
DROP POLICY IF EXISTS "POS and Business members can select receipt settings" ON public.receipt_settings;

-- 20261022100000_dynamic_qris_and_webhooks.sql
-- Policy anon dihapus TOTAL: verifikasi pembayaran QRIS hanya boleh lewat
-- webhook server (service_role). Browser tidak boleh menyentuh tabel ini
-- tanpa JWT. Tidak ada policy anon pengganti (lihat bagian 8).
DROP POLICY IF EXISTS "Authenticated users can manage qris_transactions" ON public.qris_transactions;
DROP POLICY IF EXISTS "Anon users can view and update qris_transactions for payment verification" ON public.qris_transactions;

-- 20261204000000_face_descriptor_persistence_hardening.sql
-- Digantikan oleh strict_staff_profiles_* yang memakai gate tenant yang sama.
DROP POLICY IF EXISTS "staff_descriptor_branch_select" ON public.staff_profiles;
DROP POLICY IF EXISTS "staff_descriptor_branch_insert" ON public.staff_profiles;
DROP POLICY IF EXISTS "staff_descriptor_branch_update" ON public.staff_profiles;

-- ----------------------------------------------------------------------------
-- 2c. Penyapu dinamis: hapus policy permisif APA PUN (nama apa pun) pada tabel
--     target, dan pastikan RLS aktif. Inilah yang menutup policy permisif yang
--     dibuat lewat Dashboard atau skrip di luar repo.
--
--     Definisi policy permisif di sini = USING(true) ATAU WITH CHECK(true),
--     untuk role apa pun (authenticated, public, anon).
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  targets text[] := ARRAY[
    'businesses', 'outlets', 'business_members', 'customers',
    'products', 'menu_categories', 'menu_items', 'menu_modifiers',
    'menu_variant_groups', 'menu_variant_options', 'menu_recipes', 'recipes',
    'recipe_items', 'ingredients', 'inventory_items', 'outlet_menu_items',
    'sales_orders', 'sales_order_items',
    'staff_profiles', 'staff_shifts', 'staff_attendances', 'staff_payrolls',
    'pos_shifts', 'cash_movements', 'qris_transactions', 'stock_movements',
    'suppliers', 'purchase_orders', 'purchase_order_items',
    'stock_opnames', 'stock_opname_items', 'stock_transfers',
    'stock_transfer_items', 'waste_records', 'receipt_settings'
  ];
  pol record;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
      FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = ANY (targets)
       AND (qual = 'true' OR with_check = 'true')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I',
                   pol.policyname, pol.schemaname, pol.tablename);
    RAISE NOTICE 'Policy permisif dihapus: %.%', pol.tablename, pol.policyname;
  END LOOP;

  FOR pol IN
    SELECT c.relname AS tablename
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace
       AND c.relkind = 'r'
       AND c.relname = ANY (targets)
       AND c.relrowsecurity IS DISTINCT FROM true
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', pol.tablename);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. businesses
--    SELECT: anggota tenant (termasuk akun perangkat cabang)
--    INSERT: hanya untuk diri sendiri sebagai owner
--    UPDATE/DELETE: hanya Owner (mencegah admin menaikkan dirinya jadi owner)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "strict_businesses_select" ON public.businesses;
CREATE POLICY "strict_businesses_select" ON public.businesses
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(id));

DROP POLICY IF EXISTS "strict_businesses_insert" ON public.businesses;
CREATE POLICY "strict_businesses_insert" ON public.businesses
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "strict_businesses_update" ON public.businesses;
CREATE POLICY "strict_businesses_update" ON public.businesses
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "strict_businesses_delete" ON public.businesses;
CREATE POLICY "strict_businesses_delete" ON public.businesses
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 4. business_members
--    SELECT: anggota bisnis yang sama
--    INSERT/UPDATE/DELETE: owner/admin bisnis tersebut
--    (Mencegah user menambahkan dirinya ke bisnis lain.)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "strict_business_members_select" ON public.business_members;
CREATE POLICY "strict_business_members_select" ON public.business_members
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));

DROP POLICY IF EXISTS "strict_business_members_insert" ON public.business_members;
CREATE POLICY "strict_business_members_insert" ON public.business_members
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "strict_business_members_update" ON public.business_members;
CREATE POLICY "strict_business_members_update" ON public.business_members
  FOR UPDATE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']))
  WITH CHECK (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "strict_business_members_delete" ON public.business_members;
CREATE POLICY "strict_business_members_delete" ON public.business_members
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- ----------------------------------------------------------------------------
-- 5. Tabel dengan kolom `business_id` langsung.
--
--    Pola seragam:
--      SELECT                : user_has_tenant_access(business_id)
--      INSERT/UPDATE         : user_has_tenant_access(business_id)
--                              (WITH CHECK sama -> baris tidak bisa dipindah
--                              ke business_id lain)
--      DELETE                : owner/admin/manager untuk data master,
--                              anggota tenant untuk data transaksional yang
--                              perlu di-rollback oleh kasir (lihat kolom
--                              delete_scope di daftar VALUES).
--
--    Kolom di bawah sudah diverifikasi terhadap skema produksi:
--      waste_records, receipt_settings, qris_transactions, cash_movements,
--      staff_shifts, staff_payrolls, suppliers, purchase_orders,
--      stock_opnames, stock_transfers, menu_modifiers, menu_categories,
--      menu_variant_groups, menu_recipes, recipes, ingredients, semuanya
--      punya kolom `business_id`.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  rec record;
  v_select text;
  v_write text;
  v_delete text;
  pol_name text;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      -- tabel,              hapus: 'tenant' (semua anggota) atau 'manager' (owner/admin/manager)
      ('outlets',             'manager'),
      ('products',            'manager'),
      ('menu_items',          'manager'),
      ('menu_categories',     'manager'),
      ('menu_modifiers',      'manager'),
      ('menu_variant_groups', 'manager'),
      ('menu_recipes',        'manager'),
      ('recipes',             'manager'),
      ('ingredients',         'manager'),
      ('inventory_items',     'manager'),
      ('stock_movements',     'manager'),
      ('suppliers',           'manager'),
      ('purchase_orders',     'manager'),
      ('stock_opnames',       'manager'),
      ('stock_transfers',     'manager'),
      ('waste_records',       'manager'),
      ('staff_shifts',        'manager'),
      ('staff_attendances',   'manager'),
      ('staff_payrolls',      'manager'),
      ('receipt_settings',    'manager'),
      ('customers',           'manager'),
      ('qris_transactions',   'manager'),
      ('cash_movements',      'manager'),
      ('pos_shifts',          'manager'),
      -- Transaksional: kasir harus bisa rollback pesanan yang gagal simpan.
      ('sales_orders',        'tenant')
    ) AS x(tbl, delete_scope)
  LOOP
    v_select := format('public.user_has_tenant_access(%I.business_id)', rec.tbl);
    v_write  := v_select;

    IF rec.delete_scope = 'tenant' THEN
      v_delete := v_select;
    ELSE
      v_delete := format(
        'public.user_has_business_role(%I.business_id, ARRAY[''owner'', ''admin'', ''manager''])',
        rec.tbl);
    END IF;

    pol_name := 'strict_' || rec.tbl || '_select';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)',
                   pol_name, rec.tbl, v_select);

    pol_name := 'strict_' || rec.tbl || '_insert';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)',
                   pol_name, rec.tbl, v_write);

    pol_name := 'strict_' || rec.tbl || '_update';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',
                   pol_name, rec.tbl, v_write, v_write);

    pol_name := 'strict_' || rec.tbl || '_delete';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)',
                   pol_name, rec.tbl, v_delete);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 6. staff_profiles
--
-- PENTING: memakai user_has_tenant_access(), BUKAN user_has_business_access().
-- Akun tablet POS cabang bisa hanya tercatat di outlets.settings atau di baris
-- staff_profiles-nya sendiri. Memakai user_has_business_access() akan membuat
-- akun tablet kehilangan akses ke baris absensi cabangnya sendiri, sehingga
-- pendaftaran & verifikasi wajah gagal dengan "Wajah gagal disimpan".
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "strict_staff_profiles_select" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_select" ON public.staff_profiles
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS "strict_staff_profiles_insert" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_insert" ON public.staff_profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS "strict_staff_profiles_update" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_update" ON public.staff_profiles
  FOR UPDATE TO authenticated
  USING (public.user_has_tenant_access(business_id))
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS "strict_staff_profiles_delete" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_delete" ON public.staff_profiles
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- ----------------------------------------------------------------------------
-- 7. Tabel anak (tanpa business_id) — isolasi lewat EXISTS ke tabel induk.
--
--    Kolomnya diverifikasi terhadap skema produksi:
--      sales_order_items.order_id             -> sales_orders.business_id
--      menu_variant_options.group_id          -> menu_variant_groups.business_id
--      outlet_menu_items.outlet_id            -> outlets.business_id
--      purchase_order_items.purchase_order_id -> purchase_orders.business_id
--      stock_opname_items.opname_id           -> stock_opnames.business_id
--      stock_transfer_items.transfer_id       -> stock_transfers.business_id
--    (recipe_items punya jalur sendiri di bagian 7b karena induction gandanya.)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  rec record;
  v_select text;
  v_write text;
  v_delete text;
  pol_name text;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      -- anak,                  induk,                kolom FK,            hapus
      ('sales_order_items',    'sales_orders',        'order_id',          'tenant'),
      ('menu_variant_options', 'menu_variant_groups', 'group_id',          'manager'),
      ('outlet_menu_items',    'outlets',             'outlet_id',         'manager'),
      ('purchase_order_items', 'purchase_orders',     'purchase_order_id', 'manager'),
      ('stock_opname_items',   'stock_opnames',       'opname_id',         'manager'),
      ('stock_transfer_items', 'stock_transfers',     'transfer_id',       'manager')
    ) AS x(child, parent, fk_col, delete_scope)
  LOOP
    v_select := format(
      'EXISTS (SELECT 1 FROM public.%I p WHERE p.id = %I.%I AND public.user_has_tenant_access(p.business_id))',
      rec.parent, rec.child, rec.fk_col);
    v_write := v_select;

    IF rec.delete_scope = 'tenant' THEN
      v_delete := v_select;
    ELSE
      v_delete := format(
        'EXISTS (SELECT 1 FROM public.%I p WHERE p.id = %I.%I AND public.user_has_business_role(p.business_id, ARRAY[''owner'', ''admin'', ''manager'']))',
        rec.parent, rec.child, rec.fk_col);
    END IF;

    pol_name := 'strict_' || rec.child || '_select';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.child);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)',
                   pol_name, rec.child, v_select);

    pol_name := 'strict_' || rec.child || '_insert';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.child);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)',
                   pol_name, rec.child, v_write);

    pol_name := 'strict_' || rec.child || '_update';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.child);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',
                   pol_name, rec.child, v_write, v_write);

    pol_name := 'strict_' || rec.child || '_delete';
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.child);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)',
                   pol_name, rec.child, v_delete);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 7b. recipe_items
--
--     recipe_items.recipe_id ber-FK ke menu_recipes, tetapi kode lama juga
--     menulis recipe_id yang menunjuk public.recipes. Policy ini menerima
--     KEDUA induk supaya baris lama tidak menjadi tak terlihat — yang akan
--     membuat pemotongan stok BOM diam-diam berhenti.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "strict_recipe_items_select" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_select" ON public.recipe_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.menu_recipes mr
       WHERE mr.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(mr.business_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(r.business_id)
    )
  );

DROP POLICY IF EXISTS "strict_recipe_items_insert" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_insert" ON public.recipe_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.menu_recipes mr
       WHERE mr.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(mr.business_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(r.business_id)
    )
  );

DROP POLICY IF EXISTS "strict_recipe_items_update" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_update" ON public.recipe_items
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.menu_recipes mr
       WHERE mr.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(mr.business_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(r.business_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.menu_recipes mr
       WHERE mr.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(mr.business_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_tenant_access(r.business_id)
    )
  );

DROP POLICY IF EXISTS "strict_recipe_items_delete" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_delete" ON public.recipe_items
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.menu_recipes mr
       WHERE mr.id = recipe_items.recipe_id
         AND public.user_has_business_role(mr.business_id, ARRAY['owner', 'admin', 'manager'])
    )
    OR EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_business_role(r.business_id, ARRAY['owner', 'admin', 'manager'])
    )
  );

-- ----------------------------------------------------------------------------
-- 8. qris_transactions: TIDAK ADA akses anon sama sekali.
--
--    Webhook server memakai service_role (bypass RLS), jadi pembuatan &
--    pembaruan status pembayaran tetap berjalan.
--
--    Policy lama `anon FOR ALL USING (true)` bukan cuma celah tulis publik —
--    ia juga membocorkan nomor pesanan + nominal pembayaran SEMUA tenant ke
--    siapa pun tanpa login. Pengecekan status QRIS di aplikasi
--    (checkQrisPaymentStatus / subscribeQrisStatus) hanya dipanggil dari POS
--    yang sudah login, jadi policy anon tidak dibutuhkan. Bila sesi tablet
--    kedaluwarsa, service itu sudah punya fallback ke local store.
--
--    Karena itu policy anon sengaja TIDAK dibuat ulang, dan guard di bagian 9
--    tidak memberi pengecualian apa pun.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "anon_read_qris_transactions" ON public.qris_transactions;

-- ----------------------------------------------------------------------------
-- 9. Guard akhir.
--    Gagal (RAISE EXCEPTION) bila:
--      a. masih ada policy permisif di tabel target,
--      b. ada tabel target yang tidak punya policy sama sekali (artinya kasir
--         atau HQ akan terkunci),
--      c. RLS tidak aktif,
--      d. helper function tidak bisa dieksekusi (mis. perbandingan enum vs
--         text[] tanpa cast -> ERROR 42883).
--    Dengan begitu migrasi tidak pernah "sukses diam-diam" dengan celah
--    terbuka maupun dengan tabel yang tidak bisa diakses.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  targets text[] := ARRAY[
    'businesses', 'outlets', 'business_members', 'customers',
    'products', 'menu_categories', 'menu_items', 'menu_modifiers',
    'menu_variant_groups', 'menu_variant_options', 'menu_recipes', 'recipes',
    'recipe_items', 'ingredients', 'inventory_items', 'outlet_menu_items',
    'sales_orders', 'sales_order_items',
    'staff_profiles', 'staff_shifts', 'staff_attendances', 'staff_payrolls',
    'pos_shifts', 'cash_movements', 'qris_transactions', 'stock_movements',
    'suppliers', 'purchase_orders', 'purchase_order_items',
    'stock_opnames', 'stock_opname_items', 'stock_transfers',
    'stock_transfer_items', 'waste_records', 'receipt_settings'
  ];
  v_problem text;
BEGIN
  -- (a) Policy permisif tersisa. Tidak ada pengecualian: baca QRIS untuk anon
  --     sudah ditutup di bagian 8 karena tidak ada halaman pra-login yang
  --     memakainya.
  SELECT string_agg(tablename || '.' || policyname, ', ')
    INTO v_problem
    FROM pg_policies
   WHERE schemaname = 'public'
     AND tablename = ANY (targets)
     AND (qual = 'true' OR with_check = 'true');

  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'RLS belum tertutup rapat. Policy permisif tersisa: %', v_problem;
  END IF;

  -- (b) Tabel target tanpa policy = terkunci total untuk kasir/HQ.
  SELECT string_agg(t, ', ')
    INTO v_problem
    FROM unnest(targets) AS t
   WHERE NOT EXISTS (
     SELECT 1 FROM pg_policies p
      WHERE p.schemaname = 'public' AND p.tablename = t
   );

  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Tabel berikut tidak punya policy pengganti (akses akan terkunci): %', v_problem;
  END IF;

  -- (c) RLS harus aktif.
  SELECT string_agg(c.relname, ', ')
    INTO v_problem
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace
     AND c.relkind = 'r'
     AND c.relname = ANY (targets)
     AND c.relrowsecurity IS DISTINCT FROM true;

  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'ROW LEVEL SECURITY belum aktif pada tabel: %', v_problem;
  END IF;

  -- (d) Smoke test: buktikan perbandingan enum vs text[] benar-benar resolve.
  --     Tanpa cast `m.role::text`, baris ini gagal ERROR 42883.
  PERFORM public.user_has_business_role(gen_random_uuid(), ARRAY['owner', 'admin']);
  PERFORM public.user_has_tenant_access(gen_random_uuid());

  RAISE NOTICE 'RLS isolasi tenant selesai: % tabel terlindungi, tidak ada policy permisif tersisa.',
    array_length(targets, 1);
END $$;

-- Muat ulang cache skema PostgREST agar definisi policy baru langsung dipakai.
NOTIFY pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- 10. Verifikasi cepat setelah apply (jalankan manual, bukan bagian migrasi):
--
--   -- Policy apa pun yang masih permisif di seluruh public schema:
--   SELECT tablename, policyname, roles, cmd, qual
--     FROM pg_policies
--    WHERE schemaname = 'public' AND (qual = 'true' OR with_check = 'true')
--    ORDER BY tablename, policyname;
--
--   -- Policy per tabel target:
--   SELECT tablename, policyname, roles, cmd
--     FROM pg_policies
--    WHERE schemaname = 'public'
--      AND tablename IN ('qris_transactions','waste_records','receipt_settings',
--                        'stock_movements','staff_shifts','menu_modifiers',
--                        'sales_order_items','purchase_order_items')
--    ORDER BY tablename, policyname;
--
--   -- Deteksi baris tenant tanpa business_id (harus di-backfill):
--   SELECT 'qris_transactions' AS tbl, count(*) FROM public.qris_transactions WHERE business_id IS NULL
--   UNION ALL SELECT 'pos_shifts', count(*) FROM public.pos_shifts WHERE business_id IS NULL
--   UNION ALL SELECT 'cash_movements', count(*) FROM public.cash_movements WHERE business_id IS NULL
--   UNION ALL SELECT 'staff_profiles', count(*) FROM public.staff_profiles WHERE business_id IS NULL
--   UNION ALL SELECT 'waste_records', count(*) FROM public.waste_records WHERE business_id IS NULL
--   UNION ALL SELECT 'stock_movements', count(*) FROM public.stock_movements WHERE business_id IS NULL
--   UNION ALL SELECT 'staff_attendances', count(*) FROM public.staff_attendances WHERE business_id IS NULL
--   UNION ALL SELECT 'receipt_settings', count(*) FROM public.receipt_settings WHERE business_id IS NULL;
-- ----------------------------------------------------------------------------
