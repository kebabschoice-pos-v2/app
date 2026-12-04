import { registerPlugin } from "@capacitor/core";

/**
 * Jembatan ke plugin native Android `ScreenBrightness`.
 *
 * Saat Smart Ring-Light absensi wajah aktif, backlight tablet dinaikkan sampai
 * 100% agar wajah karyawan benar-benar diterangi layar. Override ini memakai
 * `WindowManager.LayoutParams.screenBrightness`, jadi TIDAK butuh izin
 * `WRITE_SETTINGS` dan otomatis hilang saat aplikasi ditutup.
 *
 * Di browser/PWA semua fungsi ini aman dipanggil tanpa efek samping (no-op).
 */

interface ScreenBrightnessPlugin {
  setBrightness(options: { level: number }): Promise<{ level: number }>;
  resetBrightness(): Promise<{ level: number }>;
}

type CapacitorWindow = {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      ScreenBrightness?: ScreenBrightnessPlugin;
    };
  };
};

const ScreenBrightness = registerPlugin<ScreenBrightnessPlugin>("ScreenBrightness");

/** Level backlight maksimum (0.0f – 1.0f). */
export const SCREEN_BRIGHTNESS_BOOST_LEVEL = 1.0;

function nativePlugin(): ScreenBrightnessPlugin | undefined {
  if (typeof window === "undefined") return undefined;
  const cap = (window as unknown as CapacitorWindow).Capacitor;
  if (!cap?.isNativePlatform?.()) return undefined;
  return cap.Plugins?.ScreenBrightness;
}

/** Naikkan backlight layar ke 100%. No-op di web / bila plugin tidak tersedia. */
export async function boostScreenBrightness(level = SCREEN_BRIGHTNESS_BOOST_LEVEL): Promise<boolean> {
  const plugin = nativePlugin();
  if (!plugin) return false;
  try {
    await plugin.setBrightness({ level });
    return true;
  } catch {
    return false;
  }
}

/** Kembalikan layar ke kecerahan normal tablet. No-op di web / bila plugin tidak tersedia. */
export async function resetScreenBrightness(): Promise<boolean> {
  const plugin = nativePlugin();
  if (!plugin) return false;
  try {
    await plugin.resetBrightness();
    return true;
  } catch {
    return false;
  }
}
