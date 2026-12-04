import { Capacitor, registerPlugin } from "@capacitor/core";
import { toast } from "sonner";

/**
 * Jembatan ke plugin native Android `ShopeePartnerLauncher` (aktif di dalam .apk Capacitor).
 * Membuka layar utama aplikasi Shopee Partner (com.shopeepay.merchant.id) dalam 1 tap.
 */

export const SHOPEE_PARTNER_PACKAGE = "com.shopeepay.merchant.id";
export const SHOPEE_PARTNER_PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${SHOPEE_PARTNER_PACKAGE}`;
export const SHOPEE_PARTNER_NOT_INSTALLED_MESSAGE = "Aplikasi Shopee Partner belum terinstal di tablet ini";

export interface OpenShopeePartnerResult {
  opened: boolean;
  package?: string;
  reason?: "not_installed" | "unavailable" | "web";
  storeOpened?: boolean;
}

interface ShopeePartnerLauncherPlugin {
  openShopeePartner(options?: { fallbackToStore?: boolean }): Promise<OpenShopeePartnerResult>;
  isInstalled(): Promise<{ installed: boolean }>;
}

type CapacitorWindow = {
  Capacitor?: {
    Plugins?: {
      ShopeePartnerLauncher?: ShopeePartnerLauncherPlugin;
    };
  };
};

const ShopeePartnerLauncher = registerPlugin<ShopeePartnerLauncherPlugin>("ShopeePartnerLauncher");

/**
 * Native APK: buka aplikasi Shopee Partner via plugin native (tanpa crash jika belum terinstal).
 * Web biasa: buka halaman Play Store Shopee Partner di tab baru.
 */
export async function openShopeePartnerApp(): Promise<OpenShopeePartnerResult> {
  if (Capacitor.isNativePlatform()) {
    try {
      const directPlugin =
        typeof window !== "undefined"
          ? (window as unknown as CapacitorWindow).Capacitor?.Plugins?.ShopeePartnerLauncher
          : undefined;
      const plugin = directPlugin ?? ShopeePartnerLauncher;
      const res = await plugin.openShopeePartner({ fallbackToStore: false });
      if (!res.opened) toast.error(SHOPEE_PARTNER_NOT_INSTALLED_MESSAGE);
      return res;
    } catch {
      toast.error(SHOPEE_PARTNER_NOT_INSTALLED_MESSAGE);
      return { opened: false, reason: "unavailable" };
    }
  }

  if (typeof window !== "undefined") {
    window.open(SHOPEE_PARTNER_PLAY_STORE_URL, "_blank", "noopener,noreferrer");
  }
  return { opened: false, reason: "web" };
}
