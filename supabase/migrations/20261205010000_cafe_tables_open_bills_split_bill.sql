-- Gelombang 2: Manajemen meja, open bill (cloud sync), split bill metadata on sales_orders
-- Idempotent: safe to run multiple times in Supabase SQL Editor

CREATE TABLE IF NOT EXISTS public.outlet_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  table_number text NOT NULL,
  table_name text,
  zone text NOT NULL DEFAULT 'Indoor',
  capacity int NOT NULL DEFAULT 4,
  status text NOT NULL DEFAULT 'available',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outlet_tables_status_check CHECK (status IN ('available', 'occupied', 'billing')),
  CONSTRAINT outlet_tables_outlet_table_number_unique UNIQUE (outlet_id, table_number)
);

CREATE INDEX IF NOT EXISTS idx_outlet_tables_outlet ON public.outlet_tables(outlet_id, is_active);
CREATE INDEX IF NOT EXISTS idx_outlet_tables_business ON public.outlet_tables(business_id);

CREATE TABLE IF NOT EXISTS public.open_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  table_id uuid REFERENCES public.outlet_tables(id) ON DELETE SET NULL,
  table_number text,
  bill_label text,
  order_channel text NOT NULL DEFAULT 'dine_in',
  status text NOT NULL DEFAULT 'open',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal numeric(14, 2) NOT NULL DEFAULT 0,
  discount_amount numeric(14, 2) NOT NULL DEFAULT 0,
  paid_amount numeric(14, 2) NOT NULL DEFAULT 0,
  cashier_id uuid,
  cashier_name text,
  notes text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT open_bills_status_check CHECK (
    status IN ('open', 'partially_paid', 'settled', 'cancelled')
  )
);

CREATE INDEX IF NOT EXISTS idx_open_bills_outlet_status ON public.open_bills(outlet_id, status);
CREATE INDEX IF NOT EXISTS idx_open_bills_table ON public.open_bills(table_id) WHERE table_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_open_bills_business ON public.open_bills(business_id, updated_at DESC);

ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS open_bill_id uuid REFERENCES public.open_bills(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS split_group_id uuid,
  ADD COLUMN IF NOT EXISTS split_index int,
  ADD COLUMN IF NOT EXISTS split_total_parts int,
  ADD COLUMN IF NOT EXISTS bom_deducted boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_sales_orders_open_bill ON public.sales_orders(open_bill_id) WHERE open_bill_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_orders_split_group ON public.sales_orders(split_group_id) WHERE split_group_id IS NOT NULL;

-- updated_at triggers (reuse project helper if present)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'update_updated_at_column' AND pronamespace = 'public'::regnamespace
  ) THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_outlet_tables_updated_at') THEN
      CREATE TRIGGER update_outlet_tables_updated_at
        BEFORE UPDATE ON public.outlet_tables
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_open_bills_updated_at') THEN
      CREATE TRIGGER update_open_bills_updated_at
        BEFORE UPDATE ON public.open_bills
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
    END IF;
  END IF;
EXCEPTION
  WHEN others THEN
    NULL;
END $$;

ALTER TABLE public.outlet_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.open_bills ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.outlet_tables TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.open_bills TO authenticated;
GRANT ALL ON public.outlet_tables TO service_role;
GRANT ALL ON public.open_bills TO service_role;

DROP POLICY IF EXISTS "Members can manage outlet_tables" ON public.outlet_tables;
CREATE POLICY "Members can manage outlet_tables" ON public.outlet_tables
  FOR ALL TO authenticated
  USING (private.is_business_member(business_id, auth.uid()))
  WITH CHECK (private.is_business_member(business_id, auth.uid()));

DROP POLICY IF EXISTS "Members can manage open_bills" ON public.open_bills;
CREATE POLICY "Members can manage open_bills" ON public.open_bills
  FOR ALL TO authenticated
  USING (private.is_business_member(business_id, auth.uid()))
  WITH CHECK (private.is_business_member(business_id, auth.uid()));

