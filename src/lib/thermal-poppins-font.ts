/**
 * Poppins offline-first untuk struk thermal 58mm Mode Modern (APK tanpa internet).
 * CSS font (weight 500 & 700) diimpor global lewat src/styles.css agar bundle offline membawa woff2 lokal.
 */
export const THERMAL_POPPINS_FONT_STACK =
  '"Poppins", "Roboto", "Inter", "Segoe UI", Arial, sans-serif';

let fontsReady: Promise<void> | null = null;

export async function ensureThermalPoppinsFontsLoaded(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  if (!fontsReady) {
    fontsReady = (async () => {
      await Promise.all([
        document.fonts.load("500 16px Poppins"),
        document.fonts.load("700 16px Poppins"),
      ]);
      await document.fonts.ready;
    })().catch(() => undefined);
  }
  await fontsReady;
}