export type ReceiptFontSize = "sm" | "md" | "lg";

export interface ReceiptSettings {
  id?: string;
  business_id: string;
  outlet_id?: string | null;
  store_name: string;
  business_name?: string;
  receipt_header: string;
  receipt_footer: string;
  logo_url?: string | null;
  show_business_name: boolean;
  show_logo: boolean;
  show_address: boolean;
  show_phone: boolean;
  show_cashier: boolean;
  show_queue: boolean;
  show_tax: boolean;
  show_discount: boolean;
  show_footer: boolean;
  paper_size?: "58mm" | "80mm";
  font_size?: ReceiptFontSize;
  address?: string;
  phone?: string;
  updated_at?: string;
}

export interface ReceiptSettingsInput {
  business_id?: string;
  outlet_id?: string | null;
  store_name: string;
  receipt_header: string;
  receipt_footer: string;
  logo_url?: string | null;
  show_business_name?: boolean;
  show_logo?: boolean;
  show_address?: boolean;
  show_phone?: boolean;
  show_cashier?: boolean;
  show_queue?: boolean;
  show_tax?: boolean;
  show_discount?: boolean;
  show_footer?: boolean;
  paper_size?: "58mm" | "80mm";
  font_size?: ReceiptFontSize;
  address?: string;
  phone?: string;
}

export const RECEIPT_SETTINGS_CACHE_PREFIX = "kebabschoicepos_receipt_settings_";
export const RECEIPT_SETTINGS_UPDATED_EVENT = "receipt-settings:updated";

export function getReceiptSettingsCacheKey(
  businessId?: string | null,
  outletId?: string | null,
): string {
  const bId = businessId || "default";
  const oId = outletId || "default";
  return `${RECEIPT_SETTINGS_CACHE_PREFIX}${bId}_${oId}`;
}

export function getDefaultReceiptSettings(
  businessId = "default",
  outletId: string | null = null,
): ReceiptSettings {
  return {
    business_id: businessId,
    outlet_id: outletId || null,
    store_name: "Kebab's Choice",
    business_name: "Kebab's Choice",
    receipt_header: "Selamat datang di Kebab's Choice! Nikmati sajian kebab autentik kami.",
    receipt_footer: "Terima kasih atas kunjungan Anda. Kritik & Saran: wa.me/0859106660608",
    logo_url: null,
    show_business_name: true,
    show_logo: true,
    show_address: true,
    show_phone: true,
    show_cashier: true,
    show_queue: true,
    show_tax: true,
    show_discount: true,
    show_footer: true,
    paper_size: "58mm",
    font_size: "md",
    address: "Jl. Kebabs Raya No. 1, Jakarta",
    phone: "0859-1066-60608",
    updated_at: new Date().toISOString(),
  };
}

/**
 * Synchronize paper_size from Receipt Settings into printer settings
 */
export function syncPaperSizeToPrinterSettings(paperSize?: "58mm" | "80mm"): void {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem("kebabschoicepos_printer_settings");
    const existing = raw ? JSON.parse(raw) : {};
    const updated = {
      ...existing,
      paperSize: paperSize === "80mm" ? "80mm" : "58mm",
    };
    localStorage.setItem("kebabschoicepos_printer_settings", JSON.stringify(updated));
  } catch (err) {
    console.warn("[receipt-settings-cache] Failed to sync paper_size to printer settings:", err);
  }
}

/**
 * Persist Receipt Settings in localStorage and broadcast update event to all windows/components
 */
export function cacheReceiptSettingsLocally(
  settingsOrBizId: ReceiptSettings | string,
  maybeOutletId?: string | null,
  maybeSettings?: Partial<ReceiptSettings>,
): ReceiptSettings {
  let finalSettings: ReceiptSettings;
  if (typeof settingsOrBizId === "string") {
    const bizId = settingsOrBizId;
    const outId = maybeOutletId ?? null;
    const base = getDefaultReceiptSettings(bizId, outId);
    finalSettings = {
      ...base,
      ...(maybeSettings || {}),
      business_id: bizId,
      outlet_id: outId,
      updated_at: new Date().toISOString(),
    };
  } else {
    finalSettings = settingsOrBizId;
  }

  if (typeof window === "undefined") return finalSettings;
  try {
    const key = getReceiptSettingsCacheKey(finalSettings.business_id, finalSettings.outlet_id);
    localStorage.setItem(key, JSON.stringify(finalSettings));
    localStorage.setItem("kebabschoicepos_receipt_settings_active", JSON.stringify(finalSettings));
    syncPaperSizeToPrinterSettings(finalSettings.paper_size);

    window.dispatchEvent(
      new CustomEvent(RECEIPT_SETTINGS_UPDATED_EVENT, {
        detail: finalSettings,
      }),
    );
  } catch (err) {
    console.warn("[receipt-settings-cache] Failed to cache receipt settings locally:", err);
  }
  return finalSettings;
}

/**
 * Synchronous getter: resolves currently active receipt settings from localStorage cache
 */
export function getActiveReceiptSettings(
  businessId?: string | null,
  outletId?: string | null,
): ReceiptSettings {
  const fallback = getDefaultReceiptSettings(businessId || "default", outletId || null);
  if (typeof window === "undefined") return fallback;

  try {
    const effectiveBizId =
      businessId || localStorage.getItem("kebabschoicepos_active_business_id") || "default";
    const effectiveOutletId =
      outletId || localStorage.getItem("kebabschoicepos_active_outlet_id") || null;

    // 1. Check exact key
    let raw = localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, effectiveOutletId));

    // 2. Fallback to HQ default for this business
    if (!raw && effectiveOutletId) {
      raw = localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, null));
    }

    // 3. Fallback to active cache
    if (!raw) {
      raw = localStorage.getItem("kebabschoicepos_receipt_settings_active");
    }

    // 4. Fallback: scan any cached key
    if (!raw) {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(RECEIPT_SETTINGS_CACHE_PREFIX)) {
          raw = localStorage.getItem(k);
          if (raw) break;
        }
      }
    }

    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...fallback,
        ...parsed,
        show_business_name: parsed.show_business_name !== false,
        show_logo: parsed.show_logo !== false,
        show_address: parsed.show_address !== false,
        show_phone: parsed.show_phone !== false,
        show_cashier: parsed.show_cashier !== false,
        show_queue: parsed.show_queue !== false,
        show_tax: parsed.show_tax !== false,
        show_discount: parsed.show_discount !== false,
        show_footer: parsed.show_footer !== false,
        paper_size: parsed.paper_size === "80mm" ? "80mm" : "58mm",
      };
    }
  } catch (err) {
    console.warn("[receipt-settings-cache] getActiveReceiptSettings parse error:", err);
  }

  return fallback;
}
