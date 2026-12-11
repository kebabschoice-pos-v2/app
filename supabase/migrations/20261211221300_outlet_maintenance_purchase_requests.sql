ALTER TABLE public.outlet_maintenance_tickets
  ADD COLUMN IF NOT EXISTS request_type text NOT NULL DEFAULT 'maintenance'
    CHECK (request_type IN ('maintenance', 'purchase')),
  ADD COLUMN IF NOT EXISTS quantity integer,
  ADD COLUMN IF NOT EXISTS estimated_price numeric;
