import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * Jembatan ke plugin native Android `ShopeePartnerLauncher` (aktif di dalam .apk Capacitor).
 * Di web/PWA: buka Play Store. Pesan toast jika tidak terinstal: {@link SHOPEE_PARTNER_NOT_INSTALLED_MESSAGE}
 */

export const SHOPEE_PARTNER_NOT_INSTALLED_MESSAGE =
  "Aplikasi Shopee Partner belum terinstal di tablet ini";

export interface OpenShopeePartnerResult {
  opened: boolean;
  reason?: string;
  playStoreOpened?: boolean;
}

interface ShopeePartnerLauncherPlugin {
  openShopeePartner(): Promise<OpenShopeePartnerResult>;
  isInstalled(): Promise<{ installed: boolean }>;
}

const SHOPEE_PARTNER_PACKAGE = "com.shopeepay.merchant.id";
const SHOPEE_PARTNER_PLAY_URL = `https://play.google.com/store/apps/details?id=${SHOPEE_PARTNER_PACKAGE}`;

type CapacitorWindow = {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      ShopeePartnerLauncher?: ShopeePartnerLauncherPlugin;
    };
  };
};

const ShopeePartnerLauncher = registerPlugin<ShopeePartnerLauncherPlugin>("ShopeePartnerLauncher");

function getPlugin(): ShopeePartnerLauncherPlugin {
  const directPlugin =
    typeof window !== "undefined"
      ? (window as unknown as CapacitorWindow).Capacitor?.Plugins?.ShopeePartnerLauncher
      : undefined;
  return directPlugin ?? ShopeePartnerLauncher;
}

/** Buka aplikasi Shopee Partner Merchant (1 tap) di APK native; Play Store di browser. */
export async function openShopeePartnerApp(): Promise<OpenShopeePartnerResult> {
  const isNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

  if (isNative) {
    try {
      return await getPlugin().openShopeePartner();
    } catch {
      return { opened: false, reason: "not_installed" };
    }
  }

  if (typeof window !== "undefined") {
    window.open(SHOPEE_PARTNER_PLAY_URL, "_blank", "noopener,noreferrer");
  }
  return { opened: false, reason: "web_play_store" };
}
