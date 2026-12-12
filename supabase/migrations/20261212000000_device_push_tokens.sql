-- ============================================================================
-- 20261212000000_device_push_tokens.sql
-- Token perangkat FCM untuk Push Notification Native (POS & HQ).
-- RLS tenant business_id + REVOKE ALL FROM anon.
-- Idempoten: aman dijalankan ulang di SQL Editor Supabase.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.device_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid REFERENCES public.outlets(id) ON DELETE SET NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  portal text NOT NULL CHECK (portal IN ('pos', 'hq')),
  token text NOT NULL,
  platform text NOT NULL DEFAULT 'android',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_device_push_tokens_user_token
  ON public.device_push_tokens (user_id, token);

CREATE INDEX IF NOT EXISTS idx_device_push_tokens_business_portal_outlet
  ON public.device_push_tokens (business_id, portal, outlet_id);

ALTER TABLE public.device_push_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.device_push_tokens FROM anon;

DROP POLICY IF EXISTS strict_device_push_tokens_select ON public.device_push_tokens;
CREATE POLICY strict_device_push_tokens_select ON public.device_push_tokens
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_device_push_tokens_insert ON public.device_push_tokens;
CREATE POLICY strict_device_push_tokens_insert ON public.device_push_tokens
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_device_push_tokens_update ON public.device_push_tokens;
CREATE POLICY strict_device_push_tokens_update ON public.device_push_tokens
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.user_has_tenant_access(business_id))
  WITH CHECK (user_id = auth.uid() AND public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_device_push_tokens_delete ON public.device_push_tokens;
CREATE POLICY strict_device_push_tokens_delete ON public.device_push_tokens
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND public.user_has_tenant_access(business_id));
