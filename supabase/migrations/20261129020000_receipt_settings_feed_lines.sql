-- Migration: Add feed_lines control to receipt_settings
ALTER TABLE public.receipt_settings
  ADD COLUMN IF NOT EXISTS feed_lines INTEGER NOT NULL DEFAULT 2;
