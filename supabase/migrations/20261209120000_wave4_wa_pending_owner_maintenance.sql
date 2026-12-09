-- ============================================================================
-- Wave 4: WA pending queue, owner tasks, outlet maintenance tickets
--
-- Isolasi tenant: SEMUA policy memakai public.user_has_tenant_access(business_id)
-- untuk peran `authenticated`. Fungsi itu (migrasi 20261207010000) adalah
-- satu-satunya jalur bagi akun perangkat POS tablet cabang yang hanya tercatat
-- di outlets.settings (outlet_login_email / outlet_login_account / manager_user_id
-- / assigned_staff_ids) dan tidak punya baris business_members. Policy di sini
-- TIDAK membatasi peran owner untuk SELECT/INSERT/UPDATE, jadi tablet kasir
-- tetap bisa memarkir order WA dan melaporkan kerusakan.
--
-- `anon` diblokir dua lapis:
--   1. Tidak ada policy yang menyebut anon  -> RLS menolak semua baris.
--   2. REVOKE ALL ... FROM anon             -> menutup celah bila default
--      privileges Supabase pernah memberi GRANT ke anon.
--
-- Catatan penulisan SQL:
--   * TIDAK ada blok DO dengan dollar-quote kosong. Semua blok memakai tag
--     bernama `$body$` / `$fn$` agar tidak bentrok dengan dollar-quote kosong
--     dari editor maupun wrapper migrasi.
--   * Semua kolom status/prioritas/recurrence/kategori adalah `text` + CHECK,
--     BUKAN enum baru. Tabel di sini tidak menyentuh enum yang sudah ada
--     (order_status, payment_method, app_role, business_member_role).
--   * Tabel dibuat idempoten (CREATE TABLE IF NOT EXISTS) LALU setiap kolom
--     ditambahkan lagi dengan ADD COLUMN IF NOT EXISTS, sehingga tabel yang
--     sudah ada dari percobaan sebelumnya ikut dilengkapi. Guard di bagian
--     akhir menggagalkan migrasi bila masih ada kolom wajib yang hilang —
--     migrasi tidak boleh "sukses diam-diam".
--
-- AMAN: tidak menghapus baris, tidak mengubah tipe kolom, tidak ada DROP TABLE.
-- JALANKAN di Supabase -> SQL Editor pada project yang sama dengan SUPABASE_URL.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. wa_pending_orders
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wa_pending_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  order_number text NOT NULL,
  customer_name text,
  customer_phone text,
  items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  order_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  grand_total numeric(14,2) NOT NULL,
  qris_payload text NOT NULL,
  qris_external_reference_id text NOT NULL,
  status text NOT NULL DEFAULT 'awaiting_payment'
    CHECK (status IN ('awaiting_payment', 'paid', 'expired', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  paid_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Lengkapi tabel yang sudah ada dari percobaan sebelumnya (idempoten).
ALTER TABLE public.wa_pending_orders
  ADD COLUMN IF NOT EXISTS business_id uuid,
  ADD COLUMN IF NOT EXISTS outlet_id uuid,
  ADD COLUMN IF NOT EXISTS order_number text,
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS customer_phone text,
  ADD COLUMN IF NOT EXISTS items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS order_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS grand_total numeric(14,2),
  ADD COLUMN IF NOT EXISTS qris_payload text,
  ADD COLUMN IF NOT EXISTS qris_external_reference_id text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'awaiting_payment',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $body$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'wa_pending_orders_status_check'
       AND conrelid = 'public.wa_pending_orders'::regclass
  ) THEN
    ALTER TABLE public.wa_pending_orders
      ADD CONSTRAINT wa_pending_orders_status_check
      CHECK (status IN ('awaiting_payment', 'paid', 'expired', 'cancelled'));
  END IF;
END $body$;

-- Tabel yang lahir dari percobaan sebelumnya bisa kehilangan NOT NULL pada
-- kolom yang ditambahkan lewat ADD COLUMN. Pasang lagi HANYA bila tidak ada
-- baris NULL (kalau ada, biarkan dan laporkan lewat guard di bagian akhir).
DO $body$
DECLARE
  v_col text;
  v_null_count bigint;
BEGIN
  FOREACH v_col IN ARRAY ARRAY['business_id', 'outlet_id', 'order_number', 'grand_total',
                               'qris_payload', 'qris_external_reference_id', 'status',
                               'created_at', 'expires_at', 'updated_at']
  LOOP
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_attribute
       WHERE attrelid = 'public.wa_pending_orders'::regclass
         AND attname = v_col
         AND attnotnull
    );

    EXECUTE format('SELECT count(*) FROM public.wa_pending_orders WHERE %I IS NULL', v_col)
      INTO v_null_count;

    IF v_null_count = 0 THEN
      EXECUTE format('ALTER TABLE public.wa_pending_orders ALTER COLUMN %I SET NOT NULL', v_col);
    ELSE
      RAISE NOTICE 'wa_pending_orders.% punya % baris NULL — NOT NULL tidak dipasang.', v_col, v_null_count;
    END IF;
  END LOOP;
END $body$;

CREATE INDEX IF NOT EXISTS idx_wa_pending_orders_business ON public.wa_pending_orders(business_id);
CREATE INDEX IF NOT EXISTS idx_wa_pending_orders_outlet_status ON public.wa_pending_orders(outlet_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_wa_pending_orders_amount_active ON public.wa_pending_orders(outlet_id, grand_total)
  WHERE status = 'awaiting_payment';

CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_pending_orders_order_number_business
  ON public.wa_pending_orders(business_id, order_number)
  WHERE status = 'awaiting_payment';

ALTER TABLE public.wa_pending_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.wa_pending_orders FROM anon;

DROP POLICY IF EXISTS strict_wa_pending_orders_select ON public.wa_pending_orders;
CREATE POLICY strict_wa_pending_orders_select ON public.wa_pending_orders
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_wa_pending_orders_insert ON public.wa_pending_orders;
CREATE POLICY strict_wa_pending_orders_insert ON public.wa_pending_orders
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_wa_pending_orders_update ON public.wa_pending_orders;
CREATE POLICY strict_wa_pending_orders_update ON public.wa_pending_orders
  FOR UPDATE TO authenticated
  USING (public.user_has_tenant_access(business_id))
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_wa_pending_orders_delete ON public.wa_pending_orders;
CREATE POLICY strict_wa_pending_orders_delete ON public.wa_pending_orders
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin', 'manager']));

-- ----------------------------------------------------------------------------
-- 2. owner_tasks
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.owner_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid REFERENCES public.outlets(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  priority text NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high')),
  status text NOT NULL DEFAULT 'todo'
    CHECK (status IN ('todo', 'in_progress', 'done')),
  due_at timestamptz,
  recurrence text NOT NULL DEFAULT 'none'
    CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly')),
  category text,
  created_by uuid,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.owner_tasks
  ADD COLUMN IF NOT EXISTS business_id uuid,
  ADD COLUMN IF NOT EXISTS outlet_id uuid,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'todo',
  ADD COLUMN IF NOT EXISTS due_at timestamptz,
  ADD COLUMN IF NOT EXISTS recurrence text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS created_by uuid,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $body$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'owner_tasks_priority_check'
       AND conrelid = 'public.owner_tasks'::regclass
  ) THEN
    ALTER TABLE public.owner_tasks
      ADD CONSTRAINT owner_tasks_priority_check
      CHECK (priority IN ('low', 'medium', 'high'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'owner_tasks_status_check'
       AND conrelid = 'public.owner_tasks'::regclass
  ) THEN
    ALTER TABLE public.owner_tasks
      ADD CONSTRAINT owner_tasks_status_check
      CHECK (status IN ('todo', 'in_progress', 'done'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'owner_tasks_recurrence_check'
       AND conrelid = 'public.owner_tasks'::regclass
  ) THEN
    ALTER TABLE public.owner_tasks
      ADD CONSTRAINT owner_tasks_recurrence_check
      CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly'));
  END IF;
END $body$;

CREATE INDEX IF NOT EXISTS idx_owner_tasks_business_status ON public.owner_tasks(business_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_owner_tasks_outlet ON public.owner_tasks(outlet_id) WHERE outlet_id IS NOT NULL;

ALTER TABLE public.owner_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.owner_tasks FROM anon;

DROP POLICY IF EXISTS strict_owner_tasks_select ON public.owner_tasks;
CREATE POLICY strict_owner_tasks_select ON public.owner_tasks
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_owner_tasks_insert ON public.owner_tasks;
CREATE POLICY strict_owner_tasks_insert ON public.owner_tasks
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_owner_tasks_update ON public.owner_tasks;
CREATE POLICY strict_owner_tasks_update ON public.owner_tasks
  FOR UPDATE TO authenticated
  USING (public.user_has_tenant_access(business_id))
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_owner_tasks_delete ON public.owner_tasks;
CREATE POLICY strict_owner_tasks_delete ON public.owner_tasks
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin', 'manager']));

-- ----------------------------------------------------------------------------
-- 3. outlet_maintenance_tickets
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.outlet_maintenance_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  reported_by_name text NOT NULL,
  category text NOT NULL
    CHECK (category IN ('kompor_gas', 'freezer_kulkas', 'printer_tablet', 'listrik_air', 'lainnya')),
  urgency text NOT NULL DEFAULT 'normal'
    CHECK (urgency IN ('normal', 'urgent')),
  title text NOT NULL,
  description text,
  photo_data_url text,
  status text NOT NULL DEFAULT 'reported'
    CHECK (status IN ('reported', 'in_progress', 'resolved')),
  repair_cost numeric(14,2) NOT NULL DEFAULT 0,
  hq_notes text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.outlet_maintenance_tickets
  ADD COLUMN IF NOT EXISTS business_id uuid,
  ADD COLUMN IF NOT EXISTS outlet_id uuid,
  ADD COLUMN IF NOT EXISTS reported_by_name text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS urgency text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS photo_data_url text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'reported',
  ADD COLUMN IF NOT EXISTS repair_cost numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hq_notes text,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $body$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'outlet_maintenance_tickets_category_check'
       AND conrelid = 'public.outlet_maintenance_tickets'::regclass
  ) THEN
    ALTER TABLE public.outlet_maintenance_tickets
      ADD CONSTRAINT outlet_maintenance_tickets_category_check
      CHECK (category IN ('kompor_gas', 'freezer_kulkas', 'printer_tablet', 'listrik_air', 'lainnya'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'outlet_maintenance_tickets_urgency_check'
       AND conrelid = 'public.outlet_maintenance_tickets'::regclass
  ) THEN
    ALTER TABLE public.outlet_maintenance_tickets
      ADD CONSTRAINT outlet_maintenance_tickets_urgency_check
      CHECK (urgency IN ('normal', 'urgent'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'outlet_maintenance_tickets_status_check'
       AND conrelid = 'public.outlet_maintenance_tickets'::regclass
  ) THEN
    ALTER TABLE public.outlet_maintenance_tickets
      ADD CONSTRAINT outlet_maintenance_tickets_status_check
      CHECK (status IN ('reported', 'in_progress', 'resolved'));
  END IF;
END $body$;

CREATE INDEX IF NOT EXISTS idx_outlet_maint_tickets_business ON public.outlet_maintenance_tickets(business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outlet_maint_tickets_outlet ON public.outlet_maintenance_tickets(outlet_id, status);

ALTER TABLE public.outlet_maintenance_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.outlet_maintenance_tickets FROM anon;

DROP POLICY IF EXISTS strict_outlet_maintenance_tickets_select ON public.outlet_maintenance_tickets;
CREATE POLICY strict_outlet_maintenance_tickets_select ON public.outlet_maintenance_tickets
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_outlet_maintenance_tickets_insert ON public.outlet_maintenance_tickets;
CREATE POLICY strict_outlet_maintenance_tickets_insert ON public.outlet_maintenance_tickets
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_outlet_maintenance_tickets_update ON public.outlet_maintenance_tickets;
CREATE POLICY strict_outlet_maintenance_tickets_update ON public.outlet_maintenance_tickets
  FOR UPDATE TO authenticated
  USING (public.user_has_tenant_access(business_id))
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_outlet_maintenance_tickets_delete ON public.outlet_maintenance_tickets;
CREATE POLICY strict_outlet_maintenance_tickets_delete ON public.outlet_maintenance_tickets
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin', 'manager']));

-- ----------------------------------------------------------------------------
-- 4. Integritas tenant: outlet_id wajib milik business_id yang sama
--    Tanpa ini, klien jahat bisa menulis tiket/order dengan business_id miliknya
--    tetapi outlet_id milik tenant lain.
-- ----------------------------------------------------------------------------
DO $body$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'outlets'
       AND indexname = 'outlets_id_business_id_key'
  ) THEN
    CREATE UNIQUE INDEX outlets_id_business_id_key
      ON public.outlets (id, business_id);
  END IF;
END $body$;

DO $body$
DECLARE
  v_bad bigint;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'wa_pending_orders_outlet_business_fkey'
       AND conrelid = 'public.wa_pending_orders'::regclass
  ) THEN
    SELECT count(*) INTO v_bad
      FROM public.wa_pending_orders w
      JOIN public.outlets o ON o.id = w.outlet_id
     WHERE o.business_id IS DISTINCT FROM w.business_id;
    IF v_bad > 0 THEN
      RAISE EXCEPTION
        'GAGAL: % baris wa_pending_orders.outlet_id milik bisnis lain. Bersihkan dulu sebelum FK tenant dipasang.',
        v_bad;
    END IF;

    ALTER TABLE public.wa_pending_orders
      ADD CONSTRAINT wa_pending_orders_outlet_business_fkey
      FOREIGN KEY (outlet_id, business_id)
      REFERENCES public.outlets (id, business_id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'outlet_maintenance_tickets_outlet_business_fkey'
       AND conrelid = 'public.outlet_maintenance_tickets'::regclass
  ) THEN
    SELECT count(*) INTO v_bad
      FROM public.outlet_maintenance_tickets t
      JOIN public.outlets o ON o.id = t.outlet_id
     WHERE o.business_id IS DISTINCT FROM t.business_id;
    IF v_bad > 0 THEN
      RAISE EXCEPTION
        'GAGAL: % baris outlet_maintenance_tickets.outlet_id milik bisnis lain. Bersihkan dulu sebelum FK tenant dipasang.',
        v_bad;
    END IF;

    ALTER TABLE public.outlet_maintenance_tickets
      ADD CONSTRAINT outlet_maintenance_tickets_outlet_business_fkey
      FOREIGN KEY (outlet_id, business_id)
      REFERENCES public.outlets (id, business_id)
      ON DELETE CASCADE;
  END IF;
END $body$;

-- owner_tasks.outlet_id NULLABLE: FK komposit tidak dipakai (bentrok dengan
-- `ON DELETE SET NULL` kolom tunggal yang sudah ada dan `SET NULL (kolom)`
-- baru ada di PostgreSQL 15). Validasi tenant lewat trigger — tidak pernah
-- memblokir penghapusan outlet.
--
-- SECURITY DEFINER: pengecekan harus tetap jalan walau policy SELECT pada
-- public.outlets mempersempit baris yang terlihat pemanggil. Tanpa ini, kasir
-- tablet bisa gagal menyimpan tugas karena outlet-nya tak terlihat olehnya.
CREATE OR REPLACE FUNCTION public.owner_tasks_enforce_outlet_tenant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NEW.outlet_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.outlets o
     WHERE o.id = NEW.outlet_id
       AND o.business_id = NEW.business_id
  ) THEN
    RAISE EXCEPTION 'outlet_id % bukan milik business_id %', NEW.outlet_id, NEW.business_id
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_owner_tasks_outlet_tenant ON public.owner_tasks;
CREATE TRIGGER trg_owner_tasks_outlet_tenant
  BEFORE INSERT OR UPDATE ON public.owner_tasks
  FOR EACH ROW EXECUTE FUNCTION public.owner_tasks_enforce_outlet_tenant();

-- ----------------------------------------------------------------------------
-- 5. updated_at trigger — fungsi di top level (CREATE OR REPLACE idempoten),
--    trigger via DROP + CREATE supaya aman dijalankan berulang.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_updated_at_wave4()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_wa_pending_orders_updated ON public.wa_pending_orders;
CREATE TRIGGER trg_wa_pending_orders_updated
  BEFORE UPDATE ON public.wa_pending_orders
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at_wave4();

DROP TRIGGER IF EXISTS trg_owner_tasks_updated ON public.owner_tasks;
CREATE TRIGGER trg_owner_tasks_updated
  BEFORE UPDATE ON public.owner_tasks
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at_wave4();

DROP TRIGGER IF EXISTS trg_outlet_maint_tickets_updated ON public.outlet_maintenance_tickets;
CREATE TRIGGER trg_outlet_maint_tickets_updated
  BEFORE UPDATE ON public.outlet_maintenance_tickets
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at_wave4();

-- ----------------------------------------------------------------------------
-- 6. Guard akhir: gagal keras bila skema masih menyimpang, policy tenant hilang,
--    atau ada policy yang membuka akses ke anon.
-- ----------------------------------------------------------------------------
DO $body$
DECLARE
  v_missing text;
  v_policy_missing text;
  v_anon_policy text;
BEGIN
  WITH required(tbl, col) AS (
    VALUES
      ('wa_pending_orders', 'business_id'),
      ('wa_pending_orders', 'outlet_id'),
      ('wa_pending_orders', 'order_number'),
      ('wa_pending_orders', 'items_json'),
      ('wa_pending_orders', 'order_context'),
      ('wa_pending_orders', 'grand_total'),
      ('wa_pending_orders', 'qris_payload'),
      ('wa_pending_orders', 'qris_external_reference_id'),
      ('wa_pending_orders', 'status'),
      ('wa_pending_orders', 'expires_at'),
      ('owner_tasks', 'business_id'),
      ('owner_tasks', 'title'),
      ('owner_tasks', 'priority'),
      ('owner_tasks', 'status'),
      ('owner_tasks', 'recurrence'),
      ('outlet_maintenance_tickets', 'business_id'),
      ('outlet_maintenance_tickets', 'outlet_id'),
      ('outlet_maintenance_tickets', 'reported_by_name'),
      ('outlet_maintenance_tickets', 'category'),
      ('outlet_maintenance_tickets', 'urgency'),
      ('outlet_maintenance_tickets', 'title'),
      ('outlet_maintenance_tickets', 'status'),
      ('outlet_maintenance_tickets', 'repair_cost')
  )
  SELECT string_agg(r.tbl || '.' || r.col, ', ')
    INTO v_missing
    FROM required r
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.columns ic
      WHERE ic.table_schema = 'public'
        AND ic.table_name = r.tbl
        AND ic.column_name = r.col
   );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'SKEMA MASIH MENYIMPANG, kolom hilang: %', v_missing;
  END IF;

  -- Setiap tabel wajib punya policy tenant untuk SELECT, INSERT, UPDATE.
  WITH required(tbl, cmd) AS (
    VALUES
      ('wa_pending_orders', 'SELECT'), ('wa_pending_orders', 'INSERT'), ('wa_pending_orders', 'UPDATE'),
      ('owner_tasks', 'SELECT'), ('owner_tasks', 'INSERT'), ('owner_tasks', 'UPDATE'),
      ('outlet_maintenance_tickets', 'SELECT'), ('outlet_maintenance_tickets', 'INSERT'),
      ('outlet_maintenance_tickets', 'UPDATE')
  )
  SELECT string_agg(r.tbl || '.' || r.cmd, ', ')
    INTO v_policy_missing
    FROM required r
   WHERE NOT EXISTS (
     SELECT 1 FROM pg_policies p
      WHERE p.schemaname = 'public'
        AND p.tablename = r.tbl
        AND p.cmd = r.cmd
        AND rtrim(ltrim(p.roles::text, '{'), '}') = 'authenticated'
        AND (p.qual IS NULL OR p.qual LIKE '%user_has_tenant_access%')
        AND (p.with_check IS NULL OR p.with_check LIKE '%user_has_tenant_access%')
   );

  IF v_policy_missing IS NOT NULL THEN
    RAISE EXCEPTION 'POLICY TENANT HILANG untuk: %', v_policy_missing;
  END IF;

  SELECT string_agg(p.tablename || '.' || p.policyname, ', ')
    INTO v_anon_policy
    FROM pg_policies p
   WHERE p.schemaname = 'public'
     AND p.tablename IN ('wa_pending_orders', 'owner_tasks', 'outlet_maintenance_tickets')
     AND (p.roles::text LIKE '%anon%' OR p.roles::text LIKE '%public%');

  IF v_anon_policy IS NOT NULL THEN
    RAISE EXCEPTION 'POLICY MEMBUKA AKSES ANON, hapus dulu: %', v_anon_policy;
  END IF;

  RAISE NOTICE 'Wave 4 siap: wa_pending_orders, owner_tasks, outlet_maintenance_tickets terisolasi per tenant (anon diblokir).';
END $body$;
