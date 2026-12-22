import type { CSSProperties } from "react";
import type { ReceiptPrintMode } from "@/lib/receipt-settings-cache";

export type LogoShape = "square" | "circle" | "rounded";

export function normalizeReceiptPrintMode(
  mode?: string | null,
): ReceiptPrintMode {
  const normalized = String(mode || "").trim().toLowerCase();
  if (normalized === "fast_text" || normalized === "fast") return "fast_text";
  if (normalized === "wysiwyg_image" || normalized === "precision") {
    return "wysiwyg_image";
  }
  return "wysiwyg_image";
}

export type ReceiptTextPxField =
  | "store_name_px"
  | "header_info_px"
  | "meta_text_px"
  | "item_text_px"
  | "total_text_px"
  | "footer_text_px";

/** Enam kontrol ukuran teks px yang hanya relevan pada Mode Presisi (WYSIWYG). */
export const RECEIPT_TEXT_PX_FIELDS: readonly ReceiptTextPxField[] = [
  "store_name_px",
  "header_info_px",
  "meta_text_px",
  "item_text_px",
  "total_text_px",
  "footer_text_px",
];

/**
 * Mode Cepat (`fast_text`) memakai font bawaan ESC/POS sehingga kontrol px teks
 * disembunyikan; Mode Presisi (`wysiwyg_image`) menampilkannya kembali.
 */
export function shouldShowReceiptTextPxControls(mode?: string | null): boolean {
  return normalizeReceiptPrintMode(mode) !== "fast_text";
}

export function normalizeLogoShape(shape?: string | null): LogoShape {
  if (shape === "circle" || shape === "rounded") return shape;
  return "square";
}

export function logoShapePreviewClass(shape?: string | null): string {
  const normalized = normalizeLogoShape(shape);
  if (normalized === "circle") return "rounded-full overflow-hidden";
  if (normalized === "rounded") return "rounded-2xl overflow-hidden";
  return "rounded-none overflow-hidden";
}

export function logoShapeSizeStyle(
  shape: LogoShape,
  widthPx: number,
): CSSProperties {
  const w = Math.max(1, widthPx);
  if (shape === "circle") {
    return { width: `${w}px`, height: `${w}px`, maxWidth: "100%" };
  }
  return { width: `${w}px`, maxWidth: "100%", height: "auto" };
}

/** Clip canvas region for logo_shape before drawImage */
export function clipCanvasForLogoShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shape?: string | null,
): void {
  const normalized = normalizeLogoShape(shape);
  ctx.beginPath();
  if (normalized === "circle") {
    const size = Math.min(w, h);
    const ox = x + (w - size) / 2;
    const oy = y + (h - size) / 2;
    ctx.arc(ox + size / 2, oy + size / 2, size / 2, 0, Math.PI * 2);
  } else if (normalized === "rounded") {
    const radius = Math.min(w, h) * 0.18;
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, w, h, radius);
    } else {
      ctx.rect(x, y, w, h);
    }
  } else {
    ctx.rect(x, y, w, h);
  }
  ctx.clip();
}