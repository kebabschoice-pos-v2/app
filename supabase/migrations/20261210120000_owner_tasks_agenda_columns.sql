-- Wave 5: Owner Command Center — kolom agenda/janji pada owner_tasks.
-- Hanya ADD COLUMN IF NOT EXISTS, idempoten, aman dijalankan ulang.
-- UI tetap jalan tanpa kolom ini (fallback otomatis di services).
-- JALANKAN di Supabase -> SQL Editor pada project yang sama dengan SUPABASE_URL.

ALTER TABLE public.owner_tasks ADD COLUMN IF NOT EXISTS entry_type text;
ALTER TABLE public.owner_tasks ADD COLUMN IF NOT EXISTS location text;
