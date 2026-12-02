export type ThemeAppearance = "light" | "dark" | "system";
export type ThemeColor = "orange" | "blue" | "green" | "purple";
export type UiScale = "70" | "75" | "80" | "85" | "90" | "100";

const UI_SCALE_VALUES: readonly UiScale[] = ["70", "75", "80", "85", "90", "100"];
export type PosViewMode = "compact" | "normal" | "list";

export const POS_VIEW_MODE_OPTIONS: Array<{
  value: PosViewMode;
  label: string;
  desc: string;
}> = [
  { value: "compact", label: "Kotak Padat", desc: "Default Tablet" },
  { value: "normal", label: "Normal", desc: "Foto sedang" },
  { value: "list", label: "List", desc: "Baris ringkas" },
];

export const STORAGE_POS_VIEW_MODE_KEY = "kebabschoicepos_view_mode";

export function getStoredPosViewMode(): PosViewMode {
  if (typeof window === "undefined") return "compact";
  try {
    const saved = localStorage.getItem(STORAGE_POS_VIEW_MODE_KEY);
    if (saved === "compact" || saved === "normal" || saved === "list") {
      return saved;
    }
  } catch {}
  return "compact";
}

export function savePosViewMode(mode: PosViewMode) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_POS_VIEW_MODE_KEY, mode);
  } catch {}
  window.dispatchEvent(new CustomEvent("pos:view-mode-changed", { detail: mode }));
}

export const UI_SCALE_OPTIONS: Array<{
  value: UiScale;
  label: string;
  desc: string;
}> = [
  { value: "70", label: "70%", desc: "Ultra Padat" },
  { value: "75", label: "75%", desc: "Default Tablet" },
  { value: "80", label: "80%", desc: "Padat" },
  { value: "85", label: "85%", desc: "Menengah" },
  { value: "90", label: "90%", desc: "Sedang" },
  { value: "100", label: "100%", desc: "Normal" },
];

/** Root html font-size (px) per scale — drives rem-based UI across HQ & POS. */
export const UI_SCALE_ROOT_PX_MAP: Record<UiScale, number> = {
  "70": 11.2,
  "75": 12,
  "80": 12.8,
  "85": 13.6,
  "90": 14.4,
  "100": 16,
};

export function uiScaleToRootFontPx(scale: UiScale): string {
  const px = UI_SCALE_ROOT_PX_MAP[scale] ?? 16;
  return `${px}px`;
}

/** @deprecated Use UI_SCALE_ROOT_PX_MAP / uiScaleToRootFontPx. */
export const UI_SCALE_PX_MAP: Record<UiScale, string> = {
  "70": "11.2px",
  "75": "12px",
  "80": "12.8px",
  "85": "13.6px",
  "90": "14.4px",
  "100": "16px",
};

export const THEME_COLOR_CONFIG: Record<
  ThemeColor,
  { label: string; primary: string; hex: string; ring: string; shadow: string }
> = {
  orange: {
    label: "Orange (Kebabs)",
    primary: "hsl(25 95% 53%)",
    hex: "#f97316",
    ring: "hsl(25 95% 53%)",
    shadow: "0 16px 45px -18px hsl(25 95% 53% / 72%)",
  },
  blue: {
    label: "Blue (Sky)",
    primary: "hsl(201 96% 39%)",
    hex: "#0284c7",
    ring: "hsl(201 96% 39%)",
    shadow: "0 16px 45px -18px hsl(201 96% 39% / 72%)",
  },
  green: {
    label: "Green (Kebab's Choice)",
    primary: "hsl(142 76% 36%)",
    hex: "#16a34a",
    ring: "hsl(142 76% 36%)",
    shadow: "0 16px 45px -18px hsl(142 76% 36% / 72%)",
  },
  purple: {
    label: "Purple (Royal)",
    primary: "hsl(271 81% 56%)",
    hex: "#9333ea",
    ring: "hsl(271 81% 56%)",
    shadow: "0 16px 45px -18px hsl(271 81% 56% / 72%)",
  },
};

const STORAGE_APPEARANCE_KEY = "kebabschoicepos_theme_appearance";
const STORAGE_COLOR_KEY = "kebabschoicepos_theme_color";
export const STORAGE_UI_SCALE_KEY = "kebabschoicepos_ui_scale";

export function isValidUiScale(val: unknown): val is UiScale {
  return typeof val === "string" && (UI_SCALE_VALUES as readonly string[]).includes(val);
}

export function resolveAutoUiScale(viewportWidth?: number): UiScale {
  const width =
    typeof viewportWidth === "number"
      ? viewportWidth
      : typeof window !== "undefined"
        ? window.innerWidth
        : 1440;
  const isCoarsePointer =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  if (width <= 1280 || isCoarsePointer) {
    return "80";
  }
  return "100";
}

export function hasExplicitUiScale(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return isValidUiScale(localStorage.getItem(STORAGE_UI_SCALE_KEY));
  } catch {
    return false;
  }
}

export function getStoredUiScale(): UiScale {
  if (typeof window === "undefined") {
    return "100";
  }
  try {
    const saved = localStorage.getItem(STORAGE_UI_SCALE_KEY);
    if (isValidUiScale(saved)) {
      return saved;
    }
  } catch {}
  return resolveAutoUiScale(window.innerWidth);
}

export function applyUiScale(scale?: UiScale) {
  if (typeof window === "undefined") return;
  const resolved = scale && isValidUiScale(scale) ? scale : getStoredUiScale();
  const root = document.documentElement;
  root.style.fontSize = uiScaleToRootFontPx(resolved);
  root.dataset.uiScale = resolved;
}

export function saveUiScale(scale: UiScale) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_UI_SCALE_KEY, scale);
  } catch {}
  applyUiScale(scale);
  window.dispatchEvent(new CustomEvent("ui-scale-changed", { detail: scale }));
}

export function getStoredTheme(): { appearance: ThemeAppearance; color: ThemeColor } {
  if (typeof window === "undefined") {
    return { appearance: "system", color: "green" };
  }
  const appearance = (localStorage.getItem(STORAGE_APPEARANCE_KEY) as ThemeAppearance) || "light";
  const color = (localStorage.getItem(STORAGE_COLOR_KEY) as ThemeColor) || "green";
  return { appearance, color };
}

export function applyTheme(appearance: ThemeAppearance, color: ThemeColor) {
  if (typeof window === "undefined") return;

  const root = document.documentElement;

  // 1. Appearance (Dark / Light / System)
  let isDark = false;
  if (appearance === "dark") {
    isDark = true;
  } else if (appearance === "light") {
    isDark = false;
  } else if (appearance === "system") {
    isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  if (isDark) {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }

  // 2. Custom Color
  const colorConfig = THEME_COLOR_CONFIG[color] || THEME_COLOR_CONFIG.green;
  root.style.setProperty("--primary", colorConfig.primary);
  root.style.setProperty("--ring", colorConfig.ring);
  root.style.setProperty("--sidebar-primary", colorConfig.primary);
  root.style.setProperty("--shadow-brand", colorConfig.shadow);

  // 3. Global UI Scale (html font-size; auto 75% on tablet unless explicitly saved)
  applyUiScale();
}

export function saveTheme(appearance: ThemeAppearance, color: ThemeColor) {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_APPEARANCE_KEY, appearance);
  localStorage.setItem(STORAGE_COLOR_KEY, color);
  applyTheme(appearance, color);
}
