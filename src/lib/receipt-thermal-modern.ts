import type { ReceiptSettings } from "@/lib/receipt-settings-cache";
import { THERMAL_POPPINS_FONT_STACK } from "./thermal-poppins-font.ts";

export type ThermalPrintStyle = "modern" | "fast";
export type ThermalFontWeight = "bold" | "normal";

/** Lebar kanvas cetak 58mm @ 203 DPI (8 dot/mm × 48mm). */
export const THERMAL_CANVAS_WIDTH_58MM = 384;

/** Padding horizontal tipis pada kanvas 58mm (area konten ~370px). */
export const THERMAL_CANVAS_PAD_58MM = 7;

/** Line-height vertikal lama (non-modern / fallback). */
export const THERMAL_LINE_HEIGHT_MULT = 1.4;
/** Line-height rapat (v2.0.142) untuk pasangan baris sekelompok: nama cabang↔Telp, meta, TUNAI↔KEMBALI. */
export const THERMAL_TIGHT_LINE_HEIGHT_MULT = 1.22;
/** Line-height utama (v2.0.142) item→modifier, modifier→item berikutnya, TOTAL, footer. */
export const THERMAL_MAIN_LINE_HEIGHT_MULT = 1.3;

/** Jarak logo ke nama cabang di bawahnya (px kanvas 384px). */
export const THERMAL_LOGO_GAP_PX = 10;
/** Padding vertikal minimal di atas & bawah garis putus-putus (divider). */
export const THERMAL_DIVIDER_PAD_PX = 12;
/** Ruang ekstra di bawah divider header → meta (#PJ, pelanggan, Take Away) agar tidak mepet garis. */
export const THERMAL_DIVIDER_META_BELOW_PX = 18;
/** Jarak ekstra antar item menu yang berbeda (v2.0.142: 12 px). */
export const THERMAL_ITEM_GAP_PX = 12;
/** Jarak baris TOTAL ke TUNAI/non-tunai. */
export const THERMAL_TOTAL_GAP_PX = 8;
/** Feed ESC d Mode Modern 58mm — v2.0.145: 0 (hanya LF ASCII di ekor, hindari feed ganda). */
export const THERMAL_MODERN58_FEED_LINES = 0;
/** Jumlah byte Line Feed ASCII (0x0A) murni di ekor payload raster 58mm (v2.0.148: 2 ≈ ~6 mm, minimal agar kertas tidak kosong; drain BT 600 ms tetap aman). */
export const THERMAL_MODERN58_LF_TAIL_BYTES = 2;
/** Ruang bawah minimal di kanvas setelah footer (dipangkas raster; tidak boros kertas). */
export const THERMAL_BOTTOM_SAFETY_PX = 4;
/** Threshold luminance 1-bit raster 58mm Mode Modern — lebih pekat di kertas thermal. */
export const THERMAL_MODERN58_LUMINANCE_THRESHOLD = 195;
/**
 * Mode Modern 58mm: jangan ganti celah putih kanvas dengan ESC J (banyak printer BT 58mm feed kurang → baris menumpuk).
 * Celah vertikal tetap dikirim sebagai baris putih GS v 0 (WYSIWYG 1:1 dengan piksel kanvas).
 */
export const THERMAL_MODERN58_STRIP_WHITE_GAP_ESC_J = false;

/** Poppins offline-first untuk Mode Modern 58mm (v2.0.140). */
export const MODERN_THERMAL_FONT_STACK = THERMAL_POPPINS_FONT_STACK;

/** Teks biasa Poppins 500 — Sedang (100). */
export const THERMAL_58MM_REGULAR_PX_SEDANG = 21;
/** Teks utama Poppins 700 — Sedang (100); sama untuk item & TOTAL. */
export const THERMAL_58MM_MAIN_PX_SEDANG = 26;
/** Teks biasa Poppins 500 — Besar (120). */
export const THERMAL_58MM_REGULAR_PX_BESAR = 24;
/** Teks utama Poppins 700 — Besar (120). */
export const THERMAL_58MM_MAIN_PX_BESAR = 30;

/**
 * Referensi dokumentasi / logo_width default @ Sedang.
 * Layout efektif memakai dua tier tetap di {@link resolveModern58mmLayoutPx}.
 */
export const THERMAL_58MM_BASE_PX_AT_100 = {
  store_name_px: THERMAL_58MM_REGULAR_PX_SEDANG,
  header_info_px: THERMAL_58MM_REGULAR_PX_SEDANG,
  meta_text_px: THERMAL_58MM_REGULAR_PX_SEDANG,
  item_text_px: THERMAL_58MM_MAIN_PX_SEDANG,
  modifier_text_px: THERMAL_58MM_REGULAR_PX_SEDANG,
  total_text_px: THERMAL_58MM_MAIN_PX_SEDANG,
  payment_text_px: THERMAL_58MM_REGULAR_PX_SEDANG,
  footer_text_px: THERMAL_58MM_REGULAR_PX_SEDANG,
  logo_width_px: 220,
} as const;

/** Skala DB: 100 = Sedang, 120 = Besar. */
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

function modern58mmRegularPx(scalePct: number): number {
  return normalizeThermalFontScale(scalePct) >= THERMAL_SIZE_PRESET_BESAR
    ? THERMAL_58MM_REGULAR_PX_BESAR
    : THERMAL_58MM_REGULAR_PX_SEDANG;
}

function modern58mmMainPx(scalePct: number): number {
  return normalizeThermalFontScale(scalePct) >= THERMAL_SIZE_PRESET_BESAR
    ? THERMAL_58MM_MAIN_PX_BESAR
    : THERMAL_58MM_MAIN_PX_SEDANG;
}

/** Untuk unit test: dua tier tetap @ Sedang dan Besar (bukan skala linier). */
export function thermal58mmBasePxAtScale(scalePct: number): Thermal58mmLayoutPx {
  const regular = modern58mmRegularPx(scalePct);
  const main = modern58mmMainPx(scalePct);
  const b = THERMAL_58MM_BASE_PX_AT_100;
  return {
    store_name_px: regular,
    header_info_px: regular,
    meta_text_px: regular,
    item_text_px: main,
    modifier_text_px: regular,
    total_text_px: main,
    payment_text_px: regular,
    footer_text_px: regular,
    logo_width_px: b.logo_width_px,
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
 * Layout px efektif Mode Modern 58mm — hanya dua ukuran (biasa vs item/TOTAL).
 */
export function resolveModern58mmLayoutPx(
  settings: Partial<ReceiptSettings>,
): Thermal58mmLayoutPx & { pad_px: number } {
  const scalePct = settings.thermal_font_scale ?? 100;
  const regular = modern58mmRegularPx(scalePct);
  const main = modern58mmMainPx(scalePct);
  const logoRaw = pickModern58BasePx("logo_width_px", settings.logo_width_px);

  return {
    store_name_px: regular,
    header_info_px: regular,
    meta_text_px: regular,
    item_text_px: main,
    modifier_text_px: regular,
    total_text_px: main,
    payment_text_px: regular,
    footer_text_px: regular,
    logo_width_px: logoRaw,
    pad_px: THERMAL_CANVAS_PAD_58MM,
  };
}

export function getModernThermalFontStack(_weight?: ThermalFontWeight): string {
  return MODERN_THERMAL_FONT_STACK;
}

export type ThermalCanvasEmphasis = "body" | "store" | "meta" | "item" | "total";

/**
 * Hierarki Poppins 2 ukuran (v2.0.145): item & TOTAL 700; sisanya Medium 500 (lebih pekat di thermal).
 */
export function modernThermalCanvasFont(
  px: number,
  _weight: ThermalFontWeight,
  emphasis: ThermalCanvasEmphasis = "body",
): string {
  const size = Math.max(8, Math.round(px));
  const w = emphasis === "item" || emphasis === "total" ? 700 : 500;
  return `${w} ${size}px ${MODERN_THERMAL_FONT_STACK}`;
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