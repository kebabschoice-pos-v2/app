import type { ReceiptSettings } from "@/lib/receipt-settings-cache";

export type ThermalPrintStyle = "modern" | "fast";
export type ThermalFontWeight = "bold" | "normal";

/** Lebar kanvas cetak 58mm @ 203 DPI (8 dot/mm × 48mm). */
export const THERMAL_CANVAS_WIDTH_58MM = 384;

/** Padding horizontal tipis pada kanvas 58mm (area konten ~370px). */
export const THERMAL_CANVAS_PAD_58MM = 7;

/** Line-height vertikal agar baris tidak berdempetan di kertas fisik. */
export const THERMAL_LINE_HEIGHT_MULT = 1.3;

const MODERN_FONT_STACK =
  '"Roboto", "Inter", "Segoe UI", Arial, sans-serif';

/**
 * Ukuran font dasar kanvas 384px @ skala 100% — setara ~2.8–3mm body, ~4mm TOTAL di kertas 58mm.
 */
export const THERMAL_58MM_BASE_PX_AT_100 = {
  store_name_px: 22,
  header_info_px: 20,
  meta_text_px: 20,
  item_text_px: 23,
  modifier_text_px: 20,
  total_text_px: 30,
  payment_text_px: 20,
  footer_text_px: 20,
  logo_width_px: 220,
} as const;

/** Skala DB: 100 = Sedang, 120 = Besar (~118% visual). */
export const THERMAL_SIZE_PRESET_SEDANG = 100;
export const THERMAL_SIZE_PRESET_BESAR = 120;

/** Nilai px lama (pre v2.0.137) — dianggap belum dikalibrasi, diganti basis 203 DPI. */
const LEGACY_THERMAL_PX_DEFAULTS: Record<keyof typeof THERMAL_58MM_BASE_PX_AT_100, number> = {
  store_name_px: 20,
  header_info_px: 12,
  meta_text_px: 11,
  item_text_px: 13,
  modifier_text_px: 11,
  total_text_px: 16,
  payment_text_px: 13,
  footer_text_px: 11,
  logo_width_px: 150,
};

export type Thermal58mmLayoutPx = {
  [K in keyof typeof THERMAL_58MM_BASE_PX_AT_100]: number;
};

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

/** Hanya dua preset ukuran struk modern 58mm: Sedang (100) atau Besar (120). */
export function normalizeThermalFontScale(value?: number | string | null): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return THERMAL_SIZE_PRESET_SEDANG;
  return n >= 110 ? THERMAL_SIZE_PRESET_BESAR : THERMAL_SIZE_PRESET_SEDANG;
}

export function thermalFontScaleMultiplier(scalePct: number): number {
  return normalizeThermalFontScale(scalePct) / 100;
}

/** Untuk unit test: basis 100% memenuhi floor keterbacaan fisik. */
export function thermal58mmBasePxAtScale(scalePct: number): Thermal58mmLayoutPx {
  const m = thermalFontScaleMultiplier(scalePct);
  const round = (v: number) => Math.max(1, Math.round(v * m));
  const b = THERMAL_58MM_BASE_PX_AT_100;
  return {
    store_name_px: round(b.store_name_px),
    header_info_px: round(b.header_info_px),
    meta_text_px: round(b.meta_text_px),
    item_text_px: round(b.item_text_px),
    modifier_text_px: round(b.modifier_text_px),
    total_text_px: round(b.total_text_px),
    payment_text_px: round(b.payment_text_px),
    footer_text_px: round(b.footer_text_px),
    logo_width_px: round(b.logo_width_px),
  };
}

function pickModern58BasePx(
  key: keyof Thermal58mmLayoutPx,
  stored: number | undefined,
): number {
  const base = THERMAL_58MM_BASE_PX_AT_100[key];
  const legacy = LEGACY_THERMAL_PX_DEFAULTS[key];
  const v = Number(stored);
  if (!Number.isFinite(v)) return base;
  if (v === legacy) return base;
  return v;
}

/**
 * Layout px efektif untuk Mode Modern 58mm: basis 203 DPI × thermal_font_scale.
 * Nilai DB yang masih legacy default diganti basis baru agar cetak fisik tidak terlalu kecil.
 */
export function resolveModern58mmLayoutPx(
  settings: Partial<ReceiptSettings>,
): Thermal58mmLayoutPx & { pad_px: number } {
  const scale = thermalFontScaleMultiplier(settings.thermal_font_scale ?? 100);
  const round = (v: number) => Math.max(1, Math.round(v * scale));

  const raw = {
    store_name_px: pickModern58BasePx("store_name_px", settings.store_name_px),
    header_info_px: pickModern58BasePx("header_info_px", settings.header_info_px),
    meta_text_px: pickModern58BasePx("meta_text_px", settings.meta_text_px),
    item_text_px: pickModern58BasePx("item_text_px", settings.item_text_px),
    modifier_text_px: pickModern58BasePx(
      "modifier_text_px",
      settings.meta_text_px != null && settings.meta_text_px !== settings.item_text_px
        ? Math.max(10, Number(settings.meta_text_px) - 1)
        : undefined,
    ),
    total_text_px: pickModern58BasePx("total_text_px", settings.total_text_px),
    payment_text_px: pickModern58BasePx("payment_text_px", settings.item_text_px),
    footer_text_px: pickModern58BasePx("footer_text_px", settings.footer_text_px),
    logo_width_px: pickModern58BasePx("logo_width_px", settings.logo_width_px),
  };

  return {
    store_name_px: round(raw.store_name_px),
    header_info_px: round(raw.header_info_px),
    meta_text_px: round(raw.meta_text_px),
    item_text_px: round(raw.item_text_px),
    modifier_text_px: round(raw.modifier_text_px),
    total_text_px: round(raw.total_text_px),
    payment_text_px: round(raw.payment_text_px),
    footer_text_px: round(raw.footer_text_px),
    logo_width_px: round(raw.logo_width_px),
    pad_px: THERMAL_CANVAS_PAD_58MM,
  };
}

export function getModernThermalFontStack(weight: ThermalFontWeight): string {
  const bodyWeight = weight === "bold" ? 600 : 400;
  const headingWeight = weight === "bold" ? 800 : 600;
  return `${MODERN_FONT_STACK} ${bodyWeight} ${headingWeight}`;
}

export type ThermalCanvasEmphasis = "body" | "store" | "meta" | "item" | "total";

/**
 * Hierarki font Mode Modern 58mm (v2.0.139): hanya baris item & TOTAL yang bold.
 * `weight` dari DB diabaikan agar cetak tetap bersih di WebView/Android.
 */
export function modernThermalCanvasFont(
  px: number,
  _weight: ThermalFontWeight,
  emphasis: ThermalCanvasEmphasis = "body",
): string {
  const size = Math.max(8, Math.round(px));
  let w = 400;
  if (emphasis === "store") w = 500;
  if (emphasis === "meta" || emphasis === "body") w = 400;
  if (emphasis === "item") w = 700;
  if (emphasis === "total") w = 800;
  return `${w} ${size}px ${MODERN_FONT_STACK}`;
}

export function applyThermalFontScaleToReceiptSettings(
  settings: Partial<ReceiptSettings>,
): Partial<ReceiptSettings> {
  const paper = settings.paper_size || "58mm";
  const style = normalizeThermalPrintStyle(
    settings.thermal_print_style,
    settings.print_mode,
  );

  if (style === "modern" && paper === "58mm") {
    const layout = resolveModern58mmLayoutPx(settings);
    return {
      ...settings,
      store_name_px: layout.store_name_px,
      header_info_px: layout.header_info_px,
      meta_text_px: layout.meta_text_px,
      item_text_px: layout.item_text_px,
      total_text_px: layout.total_text_px,
      footer_text_px: layout.footer_text_px,
      logo_width_px: layout.logo_width_px,
      qr_size_px: Number.isFinite(Number(settings.qr_size_px))
        ? Number(settings.qr_size_px)
        : 150,
    };
  }

  const scale = thermalFontScaleMultiplier(settings.thermal_font_scale ?? 100);
  if (scale === 1) return settings;

  const scalePx = (v: number | undefined, fallback: number) =>
    Math.max(1, Math.round((Number.isFinite(Number(v)) ? Number(v) : fallback) * scale));

  const b = THERMAL_58MM_BASE_PX_AT_100;
  return {
    ...settings,
    store_name_px: scalePx(settings.store_name_px, b.store_name_px),
    header_info_px: scalePx(settings.header_info_px, b.header_info_px),
    meta_text_px: scalePx(settings.meta_text_px, b.meta_text_px),
    item_text_px: scalePx(settings.item_text_px, b.item_text_px),
    total_text_px: scalePx(settings.total_text_px, b.total_text_px),
    footer_text_px: scalePx(settings.footer_text_px, b.footer_text_px),
    logo_width_px: scalePx(settings.logo_width_px, b.logo_width_px),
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

export function isModern58mmThermalLayout(settings: Partial<ReceiptSettings>): boolean {
  const paper = settings.paper_size || "58mm";
  return (
    normalizeThermalPrintStyle(settings.thermal_print_style, settings.print_mode) ===
      "modern" && paper === "58mm"
  );
}