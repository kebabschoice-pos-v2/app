-- Gelombang 3: KDS realtime tickets, loyalty config flags, vouchers, sales_order promo fields
-- Idempotent: safe to run multiple times in Supabase SQL Editor

ALTER TABLE public.outlets
  ADD COLUMN IF NOT EXISTS enable_kds boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_loyalty_vouchers boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS loyalty_config jsonb NOT NULL DEFAULT '{"earn_per_amount":10000,"points_per_unit":1,"redeem_point_value":500,"min_redeem_points":10}'::jsonb;

COMMENT ON COLUMN public.outlets.enable_kds IS 'Layar Dapur/Bar (KDS) — default false for quick_service kebab outlets';
COMMENT ON COLUMN public.outlets.enable_loyalty_vouchers IS 'Tukar poin & kode voucher di POS';

ALTER TABLE public.menu_categories
  ADD COLUMN IF NOT EXISTS kds_station text NOT NULL DEFAULT 'kitchen';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_categories_kds_station_check') THEN
    ALTER TABLE public.menu_categories
      ADD CONSTRAINT menu_categories_kds_station_check
      CHECK (kds_station IN ('kitchen', 'bar'));
  END IF;
EXCEPTION
  WHEN others THEN
    NULL;
END $$;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS loyalty_points int NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.kds_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  order_id uuid REFERENCES public.sales_orders(id) ON DELETE SET NULL,
  open_bill_id uuid REFERENCES public.open_bills(id) ON DELETE SET NULL,
  order_number text NOT NULL,
  order_channel text NOT NULL DEFAULT 'take_away',
  table_number text,
  station text NOT NULL DEFAULT 'kitchen',
  status text NOT NULL DEFAULT 'new',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  cashier_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT kds_tickets_station_check CHECK (station IN ('kitchen', 'bar')),
  CONSTRAINT kds_tickets_status_check CHECK (status IN ('new', 'preparing', 'ready', 'served'))
);

CREATE INDEX IF NOT EXISTS idx_kds_tickets_outlet_status ON public.kds_tickets(outlet_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kds_tickets_business ON public.kds_tickets(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kds_tickets_open_bill ON public.kds_tickets(open_bill_id) WHERE open_bill_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kds_tickets_order ON public.kds_tickets(order_id) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid REFERENCES public.outlets(id) ON DELETE SET NULL,
  code text NOT NULL,
  name text NOT NULL,
  discount_type text NOT NULL,
  discount_value numeric(14, 2) NOT NULL,
  min_order_amount numeric(14, 2) NOT NULL DEFAULT 0,
  max_discount_amount numeric(14, 2),
  valid_from timestamptz,
  valid_until timestamptz,
  usage_limit int,
  used_count int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vouchers_discount_type_check CHECK (discount_type IN ('percent', 'fixed')),
  CONSTRAINT vouchers_business_code_unique UNIQUE (business_id, code)
);

CREATE INDEX IF NOT EXISTS idx_vouchers_business_active ON public.vouchers(business_id, is_active);
CREATE INDEX IF NOT EXISTS idx_vouchers_outlet ON public.vouchers(outlet_id) WHERE outlet_id IS NOT NULL;

ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS voucher_code text,
  ADD COLUMN IF NOT EXISTS voucher_discount numeric(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_points_redeemed int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_discount numeric(14, 2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'update_updated_at_column' AND pronamespace = 'public'::regnamespace
  ) THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_kds_tickets_updated_at') THEN
      CREATE TRIGGER update_kds_tickets_updated_at
        BEFORE UPDATE ON public.kds_tickets
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_vouchers_updated_at') THEN
      CREATE TRIGGER update_vouchers_updated_at
        BEFORE UPDATE ON public.vouchers
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
    END IF;
  END IF;
EXCEPTION
  WHEN others THEN
    NULL;
END $$;

ALTER TABLE public.kds_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vouchers ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.kds_tickets TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vouchers TO authenticated;
GRANT ALL ON public.kds_tickets TO service_role;
GRANT ALL ON public.vouchers TO service_role;

DROP POLICY IF EXISTS "Members can manage kds_tickets" ON public.kds_tickets;
CREATE POLICY "Members can manage kds_tickets" ON public.kds_tickets
  FOR ALL TO authenticated
  USING (
    private.is_business_member(business_id, auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.outlets o
      WHERE o.id = kds_tickets.outlet_id AND o.business_id = kds_tickets.business_id
    )
  )
  WITH CHECK (
    private.is_business_member(business_id, auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.outlets o
      WHERE o.id = kds_tickets.outlet_id AND o.business_id = kds_tickets.business_id
    )
  );

DROP POLICY IF EXISTS "Members can manage vouchers" ON public.vouchers;
CREATE POLICY "Members can manage vouchers" ON public.vouchers
  FOR ALL TO authenticated
  USING (
    private.is_business_member(business_id, auth.uid())
    AND (
      outlet_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.outlets o
        WHERE o.id = vouchers.outlet_id AND o.business_id = vouchers.business_id
      )
    )
  )
  WITH CHECK (
    private.is_business_member(business_id, auth.uid())
    AND (
      outlet_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.outlets o
        WHERE o.id = vouchers.outlet_id AND o.business_id = vouchers.business_id
      )
    )
  );

CREATE OR REPLACE FUNCTION public.apply_loyalty_points(
  p_business_id uuid,
  p_customer_id uuid,
  p_points_to_redeem integer,
  p_points_earned integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, private
AS $$
DECLARE
  updated_balance integer;
  points_to_redeem integer := greatest(coalesce(p_points_to_redeem, 0), 0);
  points_earned integer := greatest(coalesce(p_points_earned, 0), 0);
BEGIN
  IF NOT private.is_business_member(p_business_id, auth.uid()) THEN
    RAISE EXCEPTION 'Akses bisnis ditolak';
  END IF;

  UPDATE public.customers
  SET loyalty_points = greatest(0, coalesce(loyalty_points, 0) - points_to_redeem + points_earned)
  WHERE id = p_customer_id
    AND business_id = p_business_id
    AND coalesce(loyalty_points, 0) >= points_to_redeem
  RETURNING loyalty_points INTO updated_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau saldo poin berubah';
  END IF;

  RETURN updated_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_loyalty_points(uuid, uuid, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_loyalty_points(uuid, uuid, integer, integer) TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'kds_tickets'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.kds_tickets;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
