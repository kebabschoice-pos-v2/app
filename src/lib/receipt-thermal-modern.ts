import type { ReceiptSettings } from "@/lib/receipt-settings-cache";

export type ThermalPrintStyle = "modern" | "fast";
export type ThermalFontWeight = "bold" | "normal";

const MODERN_FONT_STACK =
  '"Roboto", "Inter", "Segoe UI", Arial, sans-serif';

export function normalizeThermalPrintStyle(
  style?: string | null,
  legacyPrintMode?: string | null,
): ThermalPrintStyle {
  const raw = String(style || "").trim().toLowerCase();
  if (raw === "fast" || raw === "fast_text" || raw === "printer") return "fast";
  if (raw === "modern" || raw === "sans" || raw === "modern_sans") return "modern";

  const legacy = String(legacyPrintMode || "").trim().toLowerCase();
  if (legacy === "fast_text" || legacy === "fast") return "fast";
  return "modern";
}

export function normalizeThermalFontWeight(value?: string | null): ThermalFontWeight {
  const v = String(value || "").trim().toLowerCase();
  return v === "normal" ? "normal" : "bold";
}

/** 85–125%, step 5, default 100. */
export function normalizeThermalFontScale(value?: number | string | null): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 100;
  const stepped = Math.round(n / 5) * 5;
  return Math.max(85, Math.min(125, stepped));
}

export function thermalFontScaleMultiplier(scalePct: number): number {
  return normalizeThermalFontScale(scalePct) / 100;
}

export function getModernThermalFontStack(weight: ThermalFontWeight): string {
  const bodyWeight = weight === "bold" ? 600 : 400;
  const headingWeight = weight === "bold" ? 800 : 600;
  return `${MODERN_FONT_STACK} ${bodyWeight} ${headingWeight}`;
}

/** Canvas font shorthand untuk bagian body (px sudah diskalakan). */
export function modernThermalCanvasFont(
  px: number,
  weight: ThermalFontWeight,
  emphasis: "body" | "store" | "total" = "body",
): string {
  const size = Math.max(8, Math.round(px));
  let w = weight === "bold" ? 600 : 400;
  if (emphasis === "store") w = weight === "bold" ? 800 : 700;
  if (emphasis === "total") w = weight === "bold" ? 800 : 700;
  return `${w} ${size}px ${MODERN_FONT_STACK}`;
}

export function applyThermalFontScaleToReceiptSettings(
  settings: Partial<ReceiptSettings>,
): Partial<ReceiptSettings> {
  const scale = thermalFontScaleMultiplier(
    settings.thermal_font_scale ?? 100,
  );
  if (scale === 1) return settings;

  const scalePx = (v: number | undefined, fallback: number) =>
    Math.max(1, Math.round((Number.isFinite(Number(v)) ? Number(v) : fallback) * scale));

  return {
    ...settings,
    store_name_px: scalePx(settings.store_name_px, 20),
    header_info_px: scalePx(settings.header_info_px, 12),
    meta_text_px: scalePx(settings.meta_text_px, 11),
    item_text_px: scalePx(settings.item_text_px, 13),
    total_text_px: scalePx(settings.total_text_px, 16),
    footer_text_px: scalePx(settings.footer_text_px, 11),
    logo_width_px: scalePx(settings.logo_width_px, 150),
    qr_size_px: scalePx(settings.qr_size_px, 150),
  };
}

export function readThermalReceiptOptions(settings: Partial<ReceiptSettings>): {
  style: ThermalPrintStyle;
  weight: ThermalFontWeight;
  scalePct: number;
} {
  return {
    style: normalizeThermalPrintStyle(
      settings.thermal_print_style,
      settings.print_mode,
    ),
    weight: normalizeThermalFontWeight(settings.thermal_font_weight),
    scalePct: normalizeThermalFontScale(settings.thermal_font_scale),
  };
}