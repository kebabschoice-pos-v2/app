-- ============================================================================
-- Migration: Ensure show_cashier column exists on public.receipt_settings
-- File: supabase/migrations/20261202000000_receipt_settings_show_cashier.sql
-- Idempotent: Safe to run multiple times in Supabase SQL Editor.
-- ============================================================================

ALTER TABLE public.receipt_settings
  ADD COLUMN IF NOT EXISTS show_cashier BOOLEAN DEFAULT true;

UPDATE public.receipt_settings
SET show_cashier = true
WHERE show_cashier IS NULL;

NOTIFY pgrst, 'reload schema';
