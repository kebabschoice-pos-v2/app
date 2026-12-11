-- ============================================================================
-- Jejak potong Celengan Belanja Bahan Baku pada Purchase Order
--
-- Sebelum ini, PO hanya menambah stok & mengubah spent_amounts per bahan tanpa
-- menyimpan bukti potongan di baris PO. Akibatnya tidak ada cara idempoten untuk
-- memastikan satu PO hanya memotong celengan SEKALI (klik ulang / refresh /
-- dua rule dari client & server bisa menggandakan potongan).
--
-- Kolom:
--   pocket_deducted_at     stempel kapan celengan dipotong (NULL = belum)
--   pocket_deducted_amount nominal yang benar-benar diambil dari celengan
--   pocket_shortfall       selisih yang ditutup dari kas / modal tambahan
--
-- Idempoten: semua penulis wajib memakai
--   .update({ pocket_deducted_at: now }).is("pocket_deducted_at", null)
-- sehingga hanya satu penulis yang berhasil klaim.
--
-- Tidak ada tabel baru, tidak ada enum baru, tidak ada DROP data.
-- ============================================================================

ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS pocket_deducted_at timestamptz,
  ADD COLUMN IF NOT EXISTS pocket_deducted_amount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pocket_shortfall numeric(14,2) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_pocket_deducted
  ON public.purchase_orders(business_id, pocket_deducted_at);
