-- ============================================================================
-- Chat 2 arah per tiket kerusakan outlet (Outlet  <->  HQ / Owner)
--
-- Tabel kecil & hemat kuota: satu baris per pesan, foto bukti disimpan sebagai
-- data URL JPEG terkompresi (maks 800px, quality 0.7) di kolom photo_data_url.
-- Tidak ada tabel tambahan, tidak ada enum baru, tidak ada DROP, tidak ada
-- UPDATE/DELETE policy: riwayat chat bersifat append-only bagi kedua sisi.
--
-- Isolasi tenant: SEMUA policy memakai public.user_has_tenant_access(business_id)
-- sehingga akun tablet cabang (yang hanya tercatat di outlets.settings, tanpa
-- baris business_members) tetap bisa membaca & mengirim pesan.
--
-- anon diblokir dua lapis:
--   1. Tidak ada policy yang menyebut anon -> RLS menolak semua baris.
--   2. REVOKE ALL ... FROM anon            -> menutup bila ada default GRANT.
--
-- Ringkasan: 1 CREATE TABLE + 2 CREATE INDEX + ENABLE RLS + REVOKE + 2 POLICY.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.outlet_maintenance_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.outlet_maintenance_tickets(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('outlet', 'hq')),
  sender_name text NOT NULL,
  message text NOT NULL,
  photo_data_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outlet_maint_messages_ticket
  ON public.outlet_maintenance_messages(ticket_id, created_at);

CREATE INDEX IF NOT EXISTS idx_outlet_maint_messages_business
  ON public.outlet_maintenance_messages(business_id);

ALTER TABLE public.outlet_maintenance_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.outlet_maintenance_messages FROM anon;

DROP POLICY IF EXISTS strict_outlet_maintenance_messages_select ON public.outlet_maintenance_messages;
CREATE POLICY strict_outlet_maintenance_messages_select ON public.outlet_maintenance_messages
  FOR SELECT TO authenticated
  USING (public.user_has_tenant_access(business_id));

DROP POLICY IF EXISTS strict_outlet_maintenance_messages_insert ON public.outlet_maintenance_messages;
CREATE POLICY strict_outlet_maintenance_messages_insert ON public.outlet_maintenance_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    public.user_has_tenant_access(business_id)
    AND EXISTS (
      SELECT 1
        FROM public.outlet_maintenance_tickets t
       WHERE t.id = outlet_maintenance_messages.ticket_id
         AND t.business_id = outlet_maintenance_messages.business_id
    )
  );
