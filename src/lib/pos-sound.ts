import { playSound } from "./pos-sound-engine";

export type PosSoundMode = "off" | "beep" | "pop" | "chime";

export const POS_SOUND_OPTIONS: Array<{
  value: PosSoundMode;
  label: string;
  desc: string;
}> = [
  { value: "off", label: "Mati", desc: "Tanpa suara" },
  { value: "beep", label: "Beep Klasik", desc: "Default kasir" },
  { value: "pop", label: "Pop Lembut", desc: "Halus modern" },
  { value: "chime", label: "Chime", desc: "Nada jernih" },
];

export const STORAGE_POS_SOUND_KEY = "kebabschoicepos_sound_mode";

export function isValidPosSoundMode(val: unknown): val is PosSoundMode {
  return val === "off" || val === "beep" || val === "pop" || val === "chime";
}

export function getStoredPosSoundMode(): PosSoundMode {
  if (typeof window === "undefined") return "beep";
  try {
    const saved = localStorage.getItem(STORAGE_POS_SOUND_KEY);
    if (isValidPosSoundMode(saved)) return saved;
  } catch {}
  return "beep";
}

export function savePosSoundMode(mode: PosSoundMode): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_POS_SOUND_KEY, mode);
  } catch {}
  window.dispatchEvent(new CustomEvent("pos:sound-changed", { detail: mode }));
}

export function playPosSound(trigger: "tap" | "option" | "pay" | "success" = "tap"): void {
  playSound(trigger === "success" ? "payment_success" : "tap_item");
}

export function testPosSound(explicitMode?: PosSoundMode): void {
  const mode = explicitMode ?? getStoredPosSoundMode();
  if (mode === "off") return;
  playSound("payment_success");
}
