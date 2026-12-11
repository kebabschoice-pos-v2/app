-- ============================================================================
-- Permintaan Stok Cabang (POS  ->  HQ)
--
-- Tanpa tabel ini, tombol "Minta Stok ke HQ" di POS Inventory hanya menulis ke
-- localStorage tablet: HQ tidak pernah melihat permintaan, dan data hilang saat
-- cache dibersihkan / tablet diganti.
--
-- Alur status:
--   pending    -> dikirim kasir, menunggu HQ
--   approved   -> HQ Setujui & Kirim, transfer_id menunjuk stock_transfers
--   sent       -> barang dalam perjalanan (mengikuti transfer)
--   completed  -> cabang sudah menerima (stok bertambah)
--   rejected   -> ditolak HQ + review_notes (alasan)
--   cancelled  -> dibatalkan cabang
--
-- Isolasi tenant: semua policy memakai public.user_has_tenant_access(business_id)
-- karena akun tablet cabang tidak punya baris business_members.
--
-- anon diblokir dua lapis: tidak ada policy anon, dan REVOKE ALL ... FROM anon.
--
-- Ringkasan: 1 CREATE TABLE + 2 CREATE INDEX + ENABLE RLS + REVOKE + 4 POLICY.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.outlet_stock_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  qty numeric(12,3) NOT NULL CHECK (qty > 0),
  unit text NOT NULL DEFAULT 'pcs',
  notes text,
  urgency text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'urgent')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'sent', 'completed', 'rejected', 'cancelled')),
  requested_by_name text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by_name text,
  review_notes text,
  transfer_id uuid REFERENCES public.stock_transfers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outlet_stock_requests_business
  ON public.outlet_stock_requests(business_id, status, requested_at DESC);

CREATE INDEX IF NOT EXISTS idx_outlet_stock_requests_outlet
  ON public.outlet_stock_requests(outlet_id, requested_at DESC);

ALTER TABLE public.outlet_stock_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.outlet_stock_requests FROM anon;

DROP POLICY IF EXISTS strict_outlet_stock_requests_select ON public.outlet_stock_requests;
CREATE POLICY strict_outlet_stock_requests_select ON public.outlet_stock_requests
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_outlet_stock_requests_insert ON public.outlet_stock_requests;
CREATE POLICY strict_outlet_stock_requests_insert ON public.outlet_stock_requests
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_tenant_access(business_id));

-- Cabang boleh membatalkan permintaannya sendiri, HQ boleh menyetujui/menolak.
DROP POLICY IF EXISTS strict_outlet_stock_requests_update ON public.outlet_stock_requests;
CREATE POLICY strict_outlet_stock_requests_update ON public.outlet_stock_requests
  FOR UPDATE TO authenticated
  USING (public.user_has_tenant_access(business_id))
  WITH CHECK (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_outlet_stock_requests_delete ON public.outlet_stock_requests;
CREATE POLICY strict_outlet_stock_requests_delete ON public.outlet_stock_requests
  FOR DELETE TO authenticated
  USING (public.user_has_business_role(business_id, ARRAY['owner', 'admin', 'manager']));
