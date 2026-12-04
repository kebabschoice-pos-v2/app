-- Gelombang 1: Outlet mode, feature flags, channel pricing, ojol commission on orders
-- Idempotent: safe to run multiple times in Supabase SQL Editor

ALTER TABLE public.outlets
  ADD COLUMN IF NOT EXISTS outlet_mode text NOT NULL DEFAULT 'quick_service',
  ADD COLUMN IF NOT EXISTS enable_blind_close boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_kitchen_ticket boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_table_management boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_split_bill boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ojol_commission_config jsonb NOT NULL DEFAULT '{"gofood":20,"grabfood":20,"shopeefood":20}'::jsonb;

COMMENT ON COLUMN public.outlets.outlet_mode IS 'quick_service | cafe_dine_in';

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS channel_prices jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS platform_commission_rate numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_commission_amount numeric(14,2) NOT NULL DEFAULT 0;

-- Optional check constraint (skip if already exists)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'outlets_outlet_mode_check'
  ) THEN
    ALTER TABLE public.outlets
      ADD CONSTRAINT outlets_outlet_mode_check
      CHECK (outlet_mode IN ('quick_service', 'cafe_dine_in'));
  END IF;
EXCEPTION
  WHEN others THEN
    NULL;
END $$;
