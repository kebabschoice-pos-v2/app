-- Migration: Add custom font sizes, logo sizes, and QR code to receipt_settings
ALTER TABLE public.receipt_settings
  ADD COLUMN IF NOT EXISTS logo_size TEXT NOT NULL DEFAULT 'md',
  ADD COLUMN IF NOT EXISTS header_font_size TEXT NOT NULL DEFAULT 'sm',
  ADD COLUMN IF NOT EXISTS body_font_size TEXT NOT NULL DEFAULT 'md',
  ADD COLUMN IF NOT EXISTS footer_font_size TEXT NOT NULL DEFAULT 'sm',
  ADD COLUMN IF NOT EXISTS store_name_size TEXT NOT NULL DEFAULT 'lg',
  ADD COLUMN IF NOT EXISTS show_qr BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS qr_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS qr_label TEXT NOT NULL DEFAULT '';
