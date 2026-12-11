-- ============================================================================
-- Offline operational sync: shift backfill, cash movements idempotency,
-- stock request client ids, centralized POS/HQ login activity.
-- Tenant RLS via user_has_tenant_access(business_id); REVOKE ALL FROM anon.
-- ============================================================================

-- 1) pos_shifts: idempotent backfill from tablet client ids (shift-<ts>)
ALTER TABLE public.pos_shifts
  ADD COLUMN IF NOT EXISTS client_shift_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_shifts_business_client_shift
  ON public.pos_shifts (business_id, client_shift_id)
  WHERE client_shift_id IS NOT NULL;

-- 2) cash_movements: idempotency + remap offline shift refs
ALTER TABLE public.cash_movements
  ADD COLUMN IF NOT EXISTS idempotency_key text;

ALTER TABLE public.cash_movements
  ADD COLUMN IF NOT EXISTS client_shift_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_movements_business_idempotency
  ON public.cash_movements (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 3) outlet_stock_requests: idempotent offline queue
ALTER TABLE public.outlet_stock_requests
  ADD COLUMN IF NOT EXISTS client_request_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_outlet_stock_requests_business_client_req
  ON public.outlet_stock_requests (business_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

-- 4) pos_login_activity
CREATE TABLE IF NOT EXISTS public.pos_login_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid REFERENCES public.outlets(id) ON DELETE SET NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  email text,
  role_label text,
  device_label text,
  location_label text,
  event_type text NOT NULL DEFAULT 'login'
    CHECK (event_type IN ('login', 'logout')),
  client_event_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pos_login_activity_business_created
  ON public.pos_login_activity (business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pos_login_activity_outlet_created
  ON public.pos_login_activity (outlet_id, created_at DESC)
  WHERE outlet_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_login_activity_business_client_event
  ON public.pos_login_activity (business_id, client_event_id)
  WHERE client_event_id IS NOT NULL;

ALTER TABLE public.pos_login_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pos_login_activity FROM anon;

DROP POLICY IF EXISTS strict_pos_login_activity_select ON public.pos_login_activity;
CREATE POLICY strict_pos_login_activity_select ON public.pos_login_activity
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_pos_login_activity_insert ON public.pos_login_activity;
CREATE POLICY strict_pos_login_activity_insert ON public.pos_login_activity
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_pos_login_activity_delete ON public.pos_login_activity;
CREATE POLICY strict_pos_login_activity_delete ON public.pos_login_activity
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin', 'manager']));
