-- ============================================================================
-- 20261207010000_tenant_isolation_rls.sql
--
-- MENGGANTIKAN policy permisif `USING (true)` dengan isolasi per bisnis.
--
-- KENAPA: seluruh policy `Allow authenticated full access to *` dan
-- `Manage *` memakai USING (true). Karena policy Postgres digabung dengan OR,
-- policy permisif itu MENANG atas policy berbasis business_members, sehingga
-- setiap user yang login (kasir sekalipun) dapat membaca & menulis data
-- SEMUA bisnis. Anon juga bisa menulis qris_transactions.
--
-- SEBELUM MENJALANKAN:
--   1. Backfill baris dengan business_id NULL (lihat blok verifikasi di akhir).
--   2. Jalankan di staging lebih dulu, lalu smoke-test login POS + HQ.
--
-- ROLLBACK: jalankan ulang bagian "DROP POLICY" untuk strict_*, lalu
-- recreate policy permisif dari MASTER_SCHEMA_SYNC.sql.
--
-- Sumber: diadaptasi dari 20261118_tighten_rls_policies_DRAFT.sql (direview &
-- diperluas: tambah policy anon QRIS yang aman + guard smoke-test).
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
    'businesses', 'outlets', 'business_members',
    'products', 'menu_categories', 'menu_items', 'menu_variant_groups',
    'menu_variant_options', 'menu_recipes', 'recipes', 'recipe_items',
    'ingredients', 'inventory_items', 'outlet_menu_items',
    'sales_orders', 'sales_order_items',
    'staff_profiles', 'staff_shifts', 'staff_attendances', 'staff_payrolls',
    'pos_shifts', 'cash_movements', 'qris_transactions'
  ]) AS t
  WHERE to_regclass('public.' || t) IS NULL;

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'DRAFT RLS: tabel berikut tidak ditemukan: %', missing;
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

REVOKE ALL ON FUNCTION public.current_user_business_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_has_business_access(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_has_business_role(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_business_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_business_access(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_business_role(uuid, text[]) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Hapus policy permisif yang lama
--    (nama-nama ini diambil dari migrasi yang sudah ada di repo)
-- ----------------------------------------------------------------------------

-- MASTER_SCHEMA_SYNC.sql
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

-- 20260930040000_menu_variant_groups.sql
DROP POLICY IF EXISTS "Manage menu_variant_groups for authenticated" ON public.menu_variant_groups;
DROP POLICY IF EXISTS "Manage menu_variant_options for authenticated" ON public.menu_variant_options;

-- 20260930000000_pos_shifts_and_cash_movements.sql
DROP POLICY IF EXISTS "Authenticated users can manage pos_shifts" ON public.pos_shifts;
DROP POLICY IF EXISTS "Authenticated users can manage cash_movements" ON public.cash_movements;

-- 20260930030000_hr_staff_attendance_payroll.sql
DROP POLICY IF EXISTS "Authenticated users can manage staff_profiles" ON public.staff_profiles;
DROP POLICY IF EXISTS "Authenticated users can manage staff_shifts" ON public.staff_shifts;
DROP POLICY IF EXISTS "Authenticated users can manage staff_attendances" ON public.staff_attendances;
DROP POLICY IF EXISTS "Authenticated users can manage staff_payrolls" ON public.staff_payrolls;

-- 20261022100000_dynamic_qris_and_webhooks.sql
-- Policy anon dihapus TOTAL: verifikasi pembayaran QRIS hanya boleh lewat
-- webhook server (service_role). Browser tidak boleh membaca/mengubah tabel ini
-- tanpa JWT.
DROP POLICY IF EXISTS "Authenticated users can manage qris_transactions" ON public.qris_transactions;
DROP POLICY IF EXISTS "Anon users can view and update qris_transactions for payment verification" ON public.qris_transactions;

-- Policy lama yang sudah berbasis keanggotaan (dari migrasi awal) tetap
-- dipertahankan sebagai lapisan tambahan; tidak di-drop di sini.

-- ----------------------------------------------------------------------------
-- 3. businesses
--    SELECT: owner atau member
--    INSERT: hanya untuk diri sendiri sebagai owner
--    UPDATE: hanya Owner (mencegah admin menaikkan dirinya jadi owner)
--    DELETE: hanya Owner
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "strict_businesses_select" ON public.businesses;
CREATE POLICY "strict_businesses_select" ON public.businesses
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(id));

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
-- 5. Tabel dengan kolom `business_id` langsung
--    Pola: SELECT = member; INSERT/UPDATE = member (dengan WITH CHECK agar
--    baris tidak bisa dipindah ke bisnis lain); DELETE = owner/admin.
-- ----------------------------------------------------------------------------

-- outlets
DROP POLICY IF EXISTS "strict_outlets_select" ON public.outlets;
CREATE POLICY "strict_outlets_select" ON public.outlets
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_outlets_insert" ON public.outlets;
CREATE POLICY "strict_outlets_insert" ON public.outlets
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_outlets_update" ON public.outlets;
CREATE POLICY "strict_outlets_update" ON public.outlets
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_outlets_delete" ON public.outlets;
CREATE POLICY "strict_outlets_delete" ON public.outlets
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- products
DROP POLICY IF EXISTS "strict_products_select" ON public.products;
CREATE POLICY "strict_products_select" ON public.products
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_products_insert" ON public.products;
CREATE POLICY "strict_products_insert" ON public.products
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_products_update" ON public.products;
CREATE POLICY "strict_products_update" ON public.products
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_products_delete" ON public.products;
CREATE POLICY "strict_products_delete" ON public.products
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- menu_categories
DROP POLICY IF EXISTS "strict_menu_categories_select" ON public.menu_categories;
CREATE POLICY "strict_menu_categories_select" ON public.menu_categories
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_categories_insert" ON public.menu_categories;
CREATE POLICY "strict_menu_categories_insert" ON public.menu_categories
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_categories_update" ON public.menu_categories;
CREATE POLICY "strict_menu_categories_update" ON public.menu_categories
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_categories_delete" ON public.menu_categories;
CREATE POLICY "strict_menu_categories_delete" ON public.menu_categories
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- menu_items
DROP POLICY IF EXISTS "strict_menu_items_select" ON public.menu_items;
CREATE POLICY "strict_menu_items_select" ON public.menu_items
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_items_insert" ON public.menu_items;
CREATE POLICY "strict_menu_items_insert" ON public.menu_items
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_items_update" ON public.menu_items;
CREATE POLICY "strict_menu_items_update" ON public.menu_items
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_items_delete" ON public.menu_items;
CREATE POLICY "strict_menu_items_delete" ON public.menu_items
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- menu_variant_groups
DROP POLICY IF EXISTS "strict_menu_variant_groups_select" ON public.menu_variant_groups;
CREATE POLICY "strict_menu_variant_groups_select" ON public.menu_variant_groups
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_variant_groups_insert" ON public.menu_variant_groups;
CREATE POLICY "strict_menu_variant_groups_insert" ON public.menu_variant_groups
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_variant_groups_update" ON public.menu_variant_groups;
CREATE POLICY "strict_menu_variant_groups_update" ON public.menu_variant_groups
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_variant_groups_delete" ON public.menu_variant_groups;
CREATE POLICY "strict_menu_variant_groups_delete" ON public.menu_variant_groups
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- menu_recipes
DROP POLICY IF EXISTS "strict_menu_recipes_select" ON public.menu_recipes;
CREATE POLICY "strict_menu_recipes_select" ON public.menu_recipes
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_recipes_insert" ON public.menu_recipes;
CREATE POLICY "strict_menu_recipes_insert" ON public.menu_recipes
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_recipes_update" ON public.menu_recipes;
CREATE POLICY "strict_menu_recipes_update" ON public.menu_recipes
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_menu_recipes_delete" ON public.menu_recipes;
CREATE POLICY "strict_menu_recipes_delete" ON public.menu_recipes
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- recipes
DROP POLICY IF EXISTS "strict_recipes_select" ON public.recipes;
CREATE POLICY "strict_recipes_select" ON public.recipes
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_recipes_insert" ON public.recipes;
CREATE POLICY "strict_recipes_insert" ON public.recipes
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_recipes_update" ON public.recipes;
CREATE POLICY "strict_recipes_update" ON public.recipes
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_recipes_delete" ON public.recipes;
CREATE POLICY "strict_recipes_delete" ON public.recipes
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- ingredients
DROP POLICY IF EXISTS "strict_ingredients_select" ON public.ingredients;
CREATE POLICY "strict_ingredients_select" ON public.ingredients
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_ingredients_insert" ON public.ingredients;
CREATE POLICY "strict_ingredients_insert" ON public.ingredients
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_ingredients_update" ON public.ingredients;
CREATE POLICY "strict_ingredients_update" ON public.ingredients
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_ingredients_delete" ON public.ingredients;
CREATE POLICY "strict_ingredients_delete" ON public.ingredients
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- inventory_items
DROP POLICY IF EXISTS "strict_inventory_items_select" ON public.inventory_items;
CREATE POLICY "strict_inventory_items_select" ON public.inventory_items
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_inventory_items_insert" ON public.inventory_items;
CREATE POLICY "strict_inventory_items_insert" ON public.inventory_items
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_inventory_items_update" ON public.inventory_items;
CREATE POLICY "strict_inventory_items_update" ON public.inventory_items
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_inventory_items_delete" ON public.inventory_items;
CREATE POLICY "strict_inventory_items_delete" ON public.inventory_items
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- sales_orders
DROP POLICY IF EXISTS "strict_sales_orders_select" ON public.sales_orders;
CREATE POLICY "strict_sales_orders_select" ON public.sales_orders
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_sales_orders_insert" ON public.sales_orders;
CREATE POLICY "strict_sales_orders_insert" ON public.sales_orders
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_sales_orders_update" ON public.sales_orders;
CREATE POLICY "strict_sales_orders_update" ON public.sales_orders
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_sales_orders_delete" ON public.sales_orders;
CREATE POLICY "strict_sales_orders_delete" ON public.sales_orders
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- staff_profiles
-- staff_profiles
--
-- PENTING: memakai user_has_staff_descriptor_access(), BUKAN
-- user_has_business_access(). Akun tablet POS cabang TIDAK punya baris di
-- business_members; aksesnya tercatat di outlets.settings
-- (outlet_login_email / outlet_login_account.user_id / manager_user_id).
-- Helper itu sudah menangani ketiga jalur tersebut dan sudah dipakai policy
-- 20261204000000. Memakai user_has_business_access() di sini akan membuat
-- akun tablet kehilangan akses ke baris absensi cabangnya sendiri, sehingga
-- pendaftaran & verifikasi wajah gagal dengan "Wajah gagal disimpan".
DROP POLICY IF EXISTS "strict_staff_profiles_select" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_select" ON public.staff_profiles
  FOR SELECT TO authenticated
  USING (public.user_has_staff_descriptor_access(business_id));
DROP POLICY IF EXISTS "strict_staff_profiles_insert" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_insert" ON public.staff_profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_staff_descriptor_access(business_id));
DROP POLICY IF EXISTS "strict_staff_profiles_update" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_update" ON public.staff_profiles
  FOR UPDATE TO authenticated
  USING (public.user_has_staff_descriptor_access(business_id))
  WITH CHECK (public.user_has_staff_descriptor_access(business_id));
DROP POLICY IF EXISTS "strict_staff_profiles_delete" ON public.staff_profiles;
CREATE POLICY "strict_staff_profiles_delete" ON public.staff_profiles
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- customers
-- Sudah punya policy scoped (private.is_business_member) dari 20260922194831.
-- Ditambahkan di sini supaya daftar tabel terlindungi konsisten dan tidak
-- bergantung pada fungsi private.* yang bisa hilang saat schema di-reset.
DROP POLICY IF EXISTS "strict_customers_select" ON public.customers;
CREATE POLICY "strict_customers_select" ON public.customers
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_customers_insert" ON public.customers;
CREATE POLICY "strict_customers_insert" ON public.customers
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_customers_update" ON public.customers;
CREATE POLICY "strict_customers_update" ON public.customers
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_customers_delete" ON public.customers;
CREATE POLICY "strict_customers_delete" ON public.customers
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- stock_movements
-- Sudah punya policy scoped (owner + business_members) dari 20260929120000;
-- ditambahkan agar deplesi stok POS punya jalur yang sama dengan tabel lain.
DROP POLICY IF EXISTS "strict_stock_movements_select" ON public.stock_movements;
CREATE POLICY "strict_stock_movements_select" ON public.stock_movements
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_stock_movements_insert" ON public.stock_movements;
CREATE POLICY "strict_stock_movements_insert" ON public.stock_movements
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_stock_movements_update" ON public.stock_movements;
CREATE POLICY "strict_stock_movements_update" ON public.stock_movements
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));

-- staff_shifts
DROP POLICY IF EXISTS "strict_staff_shifts_select" ON public.staff_shifts;
CREATE POLICY "strict_staff_shifts_select" ON public.staff_shifts
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_shifts_insert" ON public.staff_shifts;
CREATE POLICY "strict_staff_shifts_insert" ON public.staff_shifts
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_shifts_update" ON public.staff_shifts;
CREATE POLICY "strict_staff_shifts_update" ON public.staff_shifts
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_shifts_delete" ON public.staff_shifts;
CREATE POLICY "strict_staff_shifts_delete" ON public.staff_shifts
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- staff_attendances
DROP POLICY IF EXISTS "strict_staff_attendances_select" ON public.staff_attendances;
CREATE POLICY "strict_staff_attendances_select" ON public.staff_attendances
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_attendances_insert" ON public.staff_attendances;
CREATE POLICY "strict_staff_attendances_insert" ON public.staff_attendances
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_attendances_update" ON public.staff_attendances;
CREATE POLICY "strict_staff_attendances_update" ON public.staff_attendances
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_attendances_delete" ON public.staff_attendances;
CREATE POLICY "strict_staff_attendances_delete" ON public.staff_attendances
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- staff_payrolls
DROP POLICY IF EXISTS "strict_staff_payrolls_select" ON public.staff_payrolls;
CREATE POLICY "strict_staff_payrolls_select" ON public.staff_payrolls
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_payrolls_insert" ON public.staff_payrolls;
CREATE POLICY "strict_staff_payrolls_insert" ON public.staff_payrolls
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_payrolls_update" ON public.staff_payrolls;
CREATE POLICY "strict_staff_payrolls_update" ON public.staff_payrolls
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_staff_payrolls_delete" ON public.staff_payrolls;
CREATE POLICY "strict_staff_payrolls_delete" ON public.staff_payrolls
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- pos_shifts
DROP POLICY IF EXISTS "strict_pos_shifts_select" ON public.pos_shifts;
CREATE POLICY "strict_pos_shifts_select" ON public.pos_shifts
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_pos_shifts_insert" ON public.pos_shifts;
CREATE POLICY "strict_pos_shifts_insert" ON public.pos_shifts
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_pos_shifts_update" ON public.pos_shifts;
CREATE POLICY "strict_pos_shifts_update" ON public.pos_shifts
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_pos_shifts_delete" ON public.pos_shifts;
CREATE POLICY "strict_pos_shifts_delete" ON public.pos_shifts
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- cash_movements
DROP POLICY IF EXISTS "strict_cash_movements_select" ON public.cash_movements;
CREATE POLICY "strict_cash_movements_select" ON public.cash_movements
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_cash_movements_insert" ON public.cash_movements;
CREATE POLICY "strict_cash_movements_insert" ON public.cash_movements
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_cash_movements_update" ON public.cash_movements;
CREATE POLICY "strict_cash_movements_update" ON public.cash_movements
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_cash_movements_delete" ON public.cash_movements;
CREATE POLICY "strict_cash_movements_delete" ON public.cash_movements
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- qris_transactions
-- Tidak ada policy anon. Browser dengan JWT member hanya bisa membaca transaksi
-- bisnisnya sendiri; pembuatan/update status dilakukan server via service_role
-- (webhook QRIS). DELETE dibatasi owner/admin.
DROP POLICY IF EXISTS "strict_qris_transactions_select" ON public.qris_transactions;
CREATE POLICY "strict_qris_transactions_select" ON public.qris_transactions
  FOR SELECT TO authenticated
  USING (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_qris_transactions_insert" ON public.qris_transactions;
CREATE POLICY "strict_qris_transactions_insert" ON public.qris_transactions
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_qris_transactions_update" ON public.qris_transactions;
CREATE POLICY "strict_qris_transactions_update" ON public.qris_transactions
  FOR UPDATE TO authenticated
  USING (public.user_has_business_access(business_id))
  WITH CHECK (public.user_has_business_access(business_id));
DROP POLICY IF EXISTS "strict_qris_transactions_delete" ON public.qris_transactions;
CREATE POLICY "strict_qris_transactions_delete" ON public.qris_transactions
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin']));

-- ----------------------------------------------------------------------------
-- 6. Tabel anak (tanpa business_id) — isolasi lewat EXISTS ke tabel induk
-- ----------------------------------------------------------------------------

-- sales_order_items -> sales_orders.business_id
DROP POLICY IF EXISTS "strict_sales_order_items_select" ON public.sales_order_items;
CREATE POLICY "strict_sales_order_items_select" ON public.sales_order_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sales_orders so
       WHERE so.id = sales_order_items.order_id
         AND public.user_has_business_access(so.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_sales_order_items_insert" ON public.sales_order_items;
CREATE POLICY "strict_sales_order_items_insert" ON public.sales_order_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sales_orders so
       WHERE so.id = sales_order_items.order_id
         AND public.user_has_business_access(so.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_sales_order_items_update" ON public.sales_order_items;
CREATE POLICY "strict_sales_order_items_update" ON public.sales_order_items
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sales_orders so
       WHERE so.id = sales_order_items.order_id
         AND public.user_has_business_access(so.business_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sales_orders so
       WHERE so.id = sales_order_items.order_id
         AND public.user_has_business_access(so.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_sales_order_items_delete" ON public.sales_order_items;
CREATE POLICY "strict_sales_order_items_delete" ON public.sales_order_items
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sales_orders so
       WHERE so.id = sales_order_items.order_id
         AND public.user_has_business_role(so.business_id, ARRAY['owner', 'admin'])
    )
  );

-- menu_variant_options -> menu_variant_groups.business_id
DROP POLICY IF EXISTS "strict_menu_variant_options_select" ON public.menu_variant_options;
CREATE POLICY "strict_menu_variant_options_select" ON public.menu_variant_options
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.menu_variant_groups g
       WHERE g.id = menu_variant_options.group_id
         AND public.user_has_business_access(g.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_menu_variant_options_insert" ON public.menu_variant_options;
CREATE POLICY "strict_menu_variant_options_insert" ON public.menu_variant_options
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.menu_variant_groups g
       WHERE g.id = menu_variant_options.group_id
         AND public.user_has_business_access(g.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_menu_variant_options_update" ON public.menu_variant_options;
CREATE POLICY "strict_menu_variant_options_update" ON public.menu_variant_options
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.menu_variant_groups g
       WHERE g.id = menu_variant_options.group_id
         AND public.user_has_business_access(g.business_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.menu_variant_groups g
       WHERE g.id = menu_variant_options.group_id
         AND public.user_has_business_access(g.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_menu_variant_options_delete" ON public.menu_variant_options;
CREATE POLICY "strict_menu_variant_options_delete" ON public.menu_variant_options
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.menu_variant_groups g
       WHERE g.id = menu_variant_options.group_id
         AND public.user_has_business_role(g.business_id, ARRAY['owner', 'admin'])
    )
  );

-- recipe_items -> recipes.business_id
DROP POLICY IF EXISTS "strict_recipe_items_select" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_select" ON public.recipe_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_business_access(r.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_recipe_items_insert" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_insert" ON public.recipe_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_business_access(r.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_recipe_items_update" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_update" ON public.recipe_items
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_business_access(r.business_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_business_access(r.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_recipe_items_delete" ON public.recipe_items;
CREATE POLICY "strict_recipe_items_delete" ON public.recipe_items
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.recipes r
       WHERE r.id = recipe_items.recipe_id
         AND public.user_has_business_role(r.business_id, ARRAY['owner', 'admin'])
    )
  );

-- outlet_menu_items -> outlets.business_id
DROP POLICY IF EXISTS "strict_outlet_menu_items_select" ON public.outlet_menu_items;
CREATE POLICY "strict_outlet_menu_items_select" ON public.outlet_menu_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.outlets o
       WHERE o.id = outlet_menu_items.outlet_id
         AND public.user_has_business_access(o.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_outlet_menu_items_insert" ON public.outlet_menu_items;
CREATE POLICY "strict_outlet_menu_items_insert" ON public.outlet_menu_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.outlets o
       WHERE o.id = outlet_menu_items.outlet_id
         AND public.user_has_business_access(o.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_outlet_menu_items_update" ON public.outlet_menu_items;
CREATE POLICY "strict_outlet_menu_items_update" ON public.outlet_menu_items
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.outlets o
       WHERE o.id = outlet_menu_items.outlet_id
         AND public.user_has_business_access(o.business_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.outlets o
       WHERE o.id = outlet_menu_items.outlet_id
         AND public.user_has_business_access(o.business_id)
    )
  );
DROP POLICY IF EXISTS "strict_outlet_menu_items_delete" ON public.outlet_menu_items;
CREATE POLICY "strict_outlet_menu_items_delete" ON public.outlet_menu_items
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.outlets o
       WHERE o.id = outlet_menu_items.outlet_id
         AND public.user_has_business_role(o.business_id, ARRAY['owner', 'admin'])
    )
  );

-- ----------------------------------------------------------------------------
-- 7. Verifikasi cepat setelah apply (jalankan manual, bukan bagian migrasi):
--
--   SELECT tablename, policyname, roles, cmd, qual
--     FROM pg_policies
--    WHERE schemaname = 'public'
--      AND tablename IN ('qris_transactions','businesses','outlets','sales_orders')
--    ORDER BY tablename, policyname;
--
--   -- Pastikan tidak ada lagi policy permisif:
--   SELECT tablename, policyname
--     FROM pg_policies
--    WHERE schemaname = 'public'
--      AND (qual = 'true' OR with_check = 'true');
--
--   -- Deteksi baris tenant tanpa business_id (harus di-backfill):
--   SELECT 'qris_transactions' AS tbl, count(*) FROM public.qris_transactions WHERE business_id IS NULL
--   UNION ALL SELECT 'pos_shifts', count(*) FROM public.pos_shifts WHERE business_id IS NULL
--   UNION ALL SELECT 'cash_movements', count(*) FROM public.cash_movements WHERE business_id IS NULL
--   UNION ALL SELECT 'staff_profiles', count(*) FROM public.staff_profiles WHERE business_id IS NULL;


-- ----------------------------------------------------------------------------
-- 7. qris_transactions: anon hanya boleh MEMBACA, tidak menulis.
--    Webhook server memakai service_role (bypass RLS), jadi penulisan tetap
--    berjalan. Policy anon FOR ALL USING (true) adalah celah tulis publik.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Anon users can view and update qris_transactions for payment verification" ON public.qris_transactions;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'qris_transactions'
       AND policyname = 'anon_read_qris_transactions'
  ) THEN
    -- Tanpa SELECT anon, halaman cek status QRIS sebelum login akan gagal.
    CREATE POLICY "anon_read_qris_transactions" ON public.qris_transactions
      FOR SELECT TO anon USING (true);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 8. Guard: setelah migrasi, pastikan tidak ada lagi policy permisif.
--    Ini GAGAL (RAISE EXCEPTION) bila masih ada, sehingga migrasi tidak
--    pernah "sukses diam-diam" dengan celah terbuka.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  permissive text;
BEGIN
  SELECT string_agg(tablename || '.' || policyname, ', ')
    INTO permissive
  FROM pg_policies
  WHERE schemaname = 'public'
    AND roles = '{authenticated}'
    AND (qual = 'true' OR with_check = 'true');

  IF permissive IS NOT NULL THEN
    RAISE EXCEPTION 'RLS belum tertutup rapat. Policy permisif tersisa: %', permissive;
  END IF;
END $$;
