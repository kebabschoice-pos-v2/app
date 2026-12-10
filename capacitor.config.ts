import type { CapacitorConfig } from "@capacitor/cli";

/**
 * KebabsChoice POS — Android (.apk) wrapper via Capacitor.
 *
 * BUNDLED OFFLINE MODE:
 * Aset web di-bundle penuh ke dalam APK dari folder `dist/` sehingga aplikasi
 * dapat dibuka dan bertransaksi kasir secara instan 100% offline tanpa internet.
 */
const config: CapacitorConfig = {
  appId: "com.kebabschoice.pos",
  appName: "KebabsChoice POS",
  webDir: "dist",
  server: {
    androidScheme: "https",
    hostname: "localhost",
    cleartext: false,
    allowNavigation: ["*.supabase.co"],
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: {
      /** Harus sama dengan @color/splash_background agar transisi native → web tanpa kedipan. */
      backgroundColor: "#15803D",
      launchShowDuration: 0,
    },
  },
};

export default config;
