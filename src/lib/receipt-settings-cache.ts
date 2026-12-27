export type ReceiptFontSize = "sm" | "md" | "lg";
export type LogoSize = "sm" | "md" | "lg";
export type HeaderFontSize = "sm" | "md";
export type BodyFontSize = "sm" | "md" | "lg";
export type FooterFontSize = "sm" | "md";
export type StoreNameSize = "md" | "lg";
export type ReceiptPrintMode = "wysiwyg_image" | "fast_text";
export type LogoShape = "square" | "circle" | "rounded";
export type MenuTextSize = "normal" | "large";

function normalizeReceiptPrintMode(mode?: string | null): ReceiptPrintMode {
  const normalized = String(mode || "").trim().toLowerCase();
  if (normalized === "fast_text" || normalized === "fast") return "fast_text";
  return "wysiwyg_image";
}

function normalizeLogoShape(shape?: string | null): LogoShape {
  if (shape === "circle" || shape === "rounded") return shape;
  return "square";
}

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
  logo_size?: LogoSize;
  header_font_size?: HeaderFontSize;
  body_font_size?: BodyFontSize;
  footer_font_size?: FooterFontSize;
  store_name_size?: StoreNameSize;
  show_qr?: boolean;
  qr_url?: string;
  qr_label?: string;
  print_mode?: ReceiptPrintMode;
  thermal_print_style?: "modern" | "fast";
  thermal_font_weight?: "bold" | "normal";
  thermal_font_scale?: number;
  /** Mode Cepat: ukuran teks baris item menu (default normal). */
  menu_text_size?: MenuTextSize;
  logo_shape?: "square" | "circle" | "rounded";
  logo_width_px?: number;
  store_name_px?: number;
  header_info_px?: number;
  meta_text_px?: number;
  item_text_px?: number;
  total_text_px?: number;
  footer_text_px?: number;
  qr_size_px?: number;
  feed_lines?: number;
  auto_print_receipt?: boolean;
  auto_print?: boolean;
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
  logo_size?: LogoSize;
  header_font_size?: HeaderFontSize;
  body_font_size?: BodyFontSize;
  footer_font_size?: FooterFontSize;
  store_name_size?: StoreNameSize;
  show_qr?: boolean;
  qr_url?: string;
  qr_label?: string;
  print_mode?: ReceiptPrintMode;
  thermal_print_style?: "modern" | "fast";
  thermal_font_weight?: "bold" | "normal";
  thermal_font_scale?: number;
  /** Mode Cepat: ukuran teks baris item menu (default normal). */
  menu_text_size?: MenuTextSize;
  logo_shape?: "square" | "circle" | "rounded";
  logo_width_px?: number;
  store_name_px?: number;
  header_info_px?: number;
  meta_text_px?: number;
  item_text_px?: number;
  total_text_px?: number;
  footer_text_px?: number;
  qr_size_px?: number;
  feed_lines?: number;
  auto_print_receipt?: boolean;
  auto_print?: boolean;
  address?: string;
  phone?: string;
}

export const RECEIPT_SETTINGS_CACHE_PREFIX = "kebabschoicepos_receipt_settings_";
export const RECEIPT_SETTINGS_UPDATED_EVENT = "receipt-settings:updated";

const LEGACY_FLAGSHIP_FALLBACK_NAMES = new Set([
  "flagship",
  "kebabschoice flagship",
  "kebabschoicepos flagship",
  "kebabschoicepos flagship cafe",
]);

export function isLegacyFlagshipFallback(name?: string | null): boolean {
  if (!name || typeof name !== "string") return false;
  return LEGACY_FLAGSHIP_FALLBACK_NAMES.has(name.trim().toLowerCase());
}

/**
 * Resolves the active logged-in POS outlet name without EVER falling back to
 * "Flagship" / "KebabsChoice Flagship" or an unrelated `outlets[0]`.
 */
export function resolveActivePosOutletName(
  explicitOutletName?: string | null,
  explicitOutletId?: string | null,
): string | undefined {
  const cleanedExplicit =
    typeof explicitOutletName === "string" ? explicitOutletName.trim() : "";
  const hasUsableExplicit =
    Boolean(cleanedExplicit) &&
    !isLegacyFlagshipFallback(cleanedExplicit) &&
    cleanedExplicit.toLowerCase() !== "outlet utama";

  if (hasUsableExplicit) {
    return cleanedExplicit;
  }

  if (typeof window !== "undefined") {
    try {
      const targetOutletId =
        (explicitOutletId &&
        explicitOutletId !== "all" &&
        explicitOutletId !== "default"
          ? String(explicitOutletId).trim()
          : "") ||
        localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
        localStorage.getItem("kebabschoicepos_active_outlet_id") ||
        "";

      // 1. Direct active outlet object saved at POS login / branch switch
      const rawActiveOutlet = localStorage.getItem("kebabschoicepos_active_outlet");
      if (rawActiveOutlet) {
        const parsedOutlet = JSON.parse(rawActiveOutlet);
        const candName = String(
          parsedOutlet?.name || parsedOutlet?.outlet_name || "",
        ).trim();
        if (
          candName &&
          !isLegacyFlagshipFallback(candName) &&
          (!targetOutletId || !parsedOutlet?.id || parsedOutlet.id === targetOutletId)
        ) {
          return candName;
        }
      }

      // 2. SWR snapshot matched strictly by targetOutletId or assignedOutletId (never outlets[0]!)
      const rawSwr = localStorage.getItem("kebabschoicepos_swr_snapshot_v1");
      if (rawSwr) {
        const parsedSwr = JSON.parse(rawSwr);
        const snap = parsedSwr?.snapshot;
        const outlets: any[] = Array.isArray(snap?.outlets) ? snap.outlets : [];
        const matchId = targetOutletId || snap?.assignedOutletId || "";
        if (matchId && matchId !== "all" && matchId !== "default") {
          const matched = outlets.find((o) => o && o.id === matchId);
          const matchedName = String(matched?.name || matched?.outlet_name || "").trim();
          if (matchedName && !isLegacyFlagshipFallback(matchedName)) {
            return matchedName;
          }
        }
      }

      // 3. Active shift outletName for this branch
      const shiftKeys = [
        targetOutletId ? `kebabschoicepos_active_shift_${targetOutletId}` : "",
        "kebabschoicepos_active_shift",
      ].filter(Boolean);
      for (const sk of shiftKeys) {
        const rawShift = localStorage.getItem(sk);
        if (!rawShift) continue;
        const parsedShift = JSON.parse(rawShift);
        const shiftOutName = String(parsedShift?.outletName || "").trim();
        if (
          shiftOutName &&
          !isLegacyFlagshipFallback(shiftOutName) &&
          shiftOutName.toLowerCase() !== "outlet utama" &&
          (!targetOutletId || !parsedShift?.outletId || parsedShift.outletId === targetOutletId)
        ) {
          return shiftOutName;
        }
      }
    } catch {
      // ignore storage read errors
    }
  }

  if (cleanedExplicit && !isLegacyFlagshipFallback(cleanedExplicit)) {
    return cleanedExplicit;
  }

  return undefined;
}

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
    logo_size: "md",
    header_font_size: "sm",
    body_font_size: "md",
    footer_font_size: "sm",
    store_name_size: "lg",
    show_qr: false,
    qr_url: "",
    qr_label: "",
    print_mode: normalizeReceiptPrintMode("wysiwyg_image"),
    thermal_print_style: "modern",
    thermal_font_weight: "bold",
    thermal_font_scale: 100,
    menu_text_size: "normal",
    logo_shape: "square",
    logo_width_px: 150,
    store_name_px: 20,
    header_info_px: 12,
    meta_text_px: 11,
    item_text_px: 13,
    total_text_px: 16,
    footer_text_px: 11,
    qr_size_px: 150,
    feed_lines: 2,
    auto_print_receipt: false,
    auto_print: false,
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
 * Overwrites active cache, business cache, and printer settings simultaneously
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
      show_cashier: (maybeSettings?.show_cashier ?? base.show_cashier) !== false,
      business_id: bizId,
      outlet_id: outId,
      updated_at: new Date().toISOString(),
    };
  } else {
    finalSettings = {
      ...settingsOrBizId,
      show_cashier: settingsOrBizId.show_cashier !== false,
    };
  }

  if (typeof window === "undefined") return finalSettings;
  try {
    const jsonStr = JSON.stringify(finalSettings);
    const key = getReceiptSettingsCacheKey(finalSettings.business_id, finalSettings.outlet_id);
    localStorage.setItem(key, jsonStr);
    localStorage.setItem("kebabschoicepos_receipt_settings_active", jsonStr);

    // If saving HQ / default settings (no specific outlet), overwrite all cached receipt keys for this business
    if (!finalSettings.outlet_id) {
      localStorage.setItem(getReceiptSettingsCacheKey(finalSettings.business_id, null), jsonStr);
      localStorage.setItem(getReceiptSettingsCacheKey(finalSettings.business_id, "default"), jsonStr);
      
      // Update any existing cached receipt keys in localStorage
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(RECEIPT_SETTINGS_CACHE_PREFIX)) {
          try {
            const parsed = JSON.parse(localStorage.getItem(k) || "{}");
            if (!parsed.business_id || parsed.business_id === finalSettings.business_id || parsed.business_id === "default") {
              localStorage.setItem(k, jsonStr);
            }
          } catch {}
        }
      }
    }

    // Overwrite printer settings in localStorage so storeName and footer match immediately
    // Preserve per-tablet auto_print_receipt local override if explicitly set on this device
    try {
      const rawPrinter = localStorage.getItem("kebabschoicepos_printer_settings");
      const existingPrinter = rawPrinter ? JSON.parse(rawPrinter) : {};
      const localTabletAutoPrint = localStorage.getItem("auto_print_receipt");
      const resolvedAutoPrint =
        localTabletAutoPrint === "true"
          ? true
          : localTabletAutoPrint === "false"
            ? false
            : typeof existingPrinter.auto_print_receipt === "boolean"
              ? existingPrinter.auto_print_receipt
              : Boolean(finalSettings.auto_print_receipt ?? finalSettings.auto_print ?? false);
      const updatedPrinter = {
        ...existingPrinter,
        storeName: finalSettings.store_name,
        branchAddress: finalSettings.address || "",
        footerMessage: finalSettings.receipt_footer,
        paperSize: finalSettings.paper_size === "80mm" ? "80mm" : "58mm",
        auto_print_receipt: resolvedAutoPrint,
        autoPrint: resolvedAutoPrint,
      };
      localStorage.setItem("kebabschoicepos_printer_settings", JSON.stringify(updatedPrinter));
    } catch (printErr) {
      console.warn("[receipt-settings-cache] Failed to sync printer settings:", printErr);
    }

    window.dispatchEvent(
      new CustomEvent(RECEIPT_SETTINGS_UPDATED_EVENT, {
        detail: finalSettings,
      }),
    );
    window.dispatchEvent(new Event("settings:updated"));
  } catch (err) {
    console.warn("[receipt-settings-cache] Failed to cache receipt settings locally:", err);
  }
  return finalSettings;
}

/** True when a persisted outlet/HQ receipt_settings row exists in localStorage (not defaults only). */
export function hasPersistedReceiptSettingsCache(
  businessId?: string | null,
  outletId?: string | null,
): boolean {
  if (typeof window === "undefined") return false;
  try {
    const effectiveBizId =
      businessId || localStorage.getItem("kebabschoicepos_active_business_id") || "";
    const effectiveOutletId =
      outletId || localStorage.getItem("kebabschoicepos_active_outlet_id") || null;

    let raw: string | null = null;
    if (effectiveOutletId && effectiveBizId) {
      raw =
        localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, effectiveOutletId)) ||
        localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, null)) ||
        localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, "default"));
    } else if (effectiveBizId && effectiveBizId !== "default") {
      raw =
        localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, null)) ||
        localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, "default"));
    }
    if (!raw) {
      const candidateActive = localStorage.getItem("kebabschoicepos_receipt_settings_active");
      if (candidateActive) {
        try {
          const parsedActive = JSON.parse(candidateActive);
          if (
            !effectiveBizId ||
            effectiveBizId === "default" ||
            !parsedActive?.business_id ||
            parsedActive.business_id === effectiveBizId
          ) {
            raw = candidateActive;
          }
        } catch {}
      }
    }
    return Boolean(raw);
  } catch {
    return false;
  }
}

/**
 * Synchronous getter: resolves currently active receipt settings from localStorage cache
 * Prioritizes the active receipt settings saved from /receipt-settings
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

    // 1. If a specific outlet is requested, check the exact (businessId, outletId) key first,
    //    and compare updated_at with HQ default key (businessId, null) so newer HQ saves always win
    let raw: string | null = null;
    if (effectiveOutletId) {
      const branchRaw = localStorage.getItem(
        getReceiptSettingsCacheKey(effectiveBizId, effectiveOutletId),
      );
      const hqRaw =
        effectiveBizId && effectiveBizId !== "default"
          ? localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, null)) ||
            localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, "default"))
          : null;
      if (branchRaw && hqRaw) {
        try {
          const bTs = new Date(JSON.parse(branchRaw)?.updated_at || 0).getTime() || 0;
          const hTs = new Date(JSON.parse(hqRaw)?.updated_at || 0).getTime() || 0;
          raw = hTs > bTs ? hqRaw : branchRaw;
        } catch {
          raw = branchRaw;
        }
      } else {
        raw = branchRaw || hqRaw;
      }
    }

    // 2. Fallback to HQ default for this parent business_id
    if (!raw && effectiveBizId && effectiveBizId !== "default") {
      raw =
        localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, null)) ||
        localStorage.getItem(getReceiptSettingsCacheKey(effectiveBizId, "default"));
    }

    // 3. Check active cache saved from /receipt-settings or POS sync (matching business_id)
    if (!raw) {
      const candidateActive = localStorage.getItem("kebabschoicepos_receipt_settings_active");
      if (candidateActive) {
        try {
          const parsedActive = JSON.parse(candidateActive);
          if (
            effectiveBizId === "default" ||
            !parsedActive?.business_id ||
            parsedActive.business_id === effectiveBizId
          ) {
            raw = candidateActive;
          }
        } catch {}
      }
    }

    // 4. Scan any cached key matching effectiveBizId (or any cached key if effectiveBizId is "default")
    if (!raw) {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(RECEIPT_SETTINGS_CACHE_PREFIX) && k !== "kebabschoicepos_receipt_settings_active") {
          const candidate = localStorage.getItem(k);
          if (!candidate) continue;
          try {
            const parsedCand = JSON.parse(candidate);
            if (effectiveBizId === "default" || parsedCand?.business_id === effectiveBizId) {
              raw = candidate;
              break;
            }
          } catch {}
        }
      }
    }

    // 5. Explicit fallback to active settings before falling back to DEFAULT_RECEIPT_SETTINGS
    if (!raw) {
      raw = localStorage.getItem("kebabschoicepos_receipt_settings_active");
    }

    if (raw) {
      const parsed = JSON.parse(raw);

      // If the found item has the default header but active cache has a custom header, prefer active cache
      const activeRaw = localStorage.getItem("kebabschoicepos_receipt_settings_active");
      if (activeRaw) {
        try {
          const activeParsed = JSON.parse(activeRaw);
          if (
            activeParsed?.receipt_header &&
            parsed.receipt_header === "Selamat datang di Kebab's Choice! Nikmati sajian kebab autentik kami."
          ) {
            Object.assign(parsed, activeParsed);
          }
        } catch {}
      }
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
        logo_size: (["sm", "md", "lg"].includes(parsed.logo_size) ? parsed.logo_size : "md") as LogoSize,
        header_font_size: (["sm", "md"].includes(parsed.header_font_size) ? parsed.header_font_size : "sm") as HeaderFontSize,
        body_font_size: (["sm", "md", "lg"].includes(parsed.body_font_size) ? parsed.body_font_size : "md") as BodyFontSize,
        footer_font_size: (["sm", "md"].includes(parsed.footer_font_size) ? parsed.footer_font_size : "sm") as FooterFontSize,
        store_name_size: (["md", "lg"].includes(parsed.store_name_size) ? parsed.store_name_size : "lg") as StoreNameSize,
        show_qr: Boolean(parsed.show_qr),
        qr_url: typeof parsed.qr_url === "string" ? parsed.qr_url : "",
        qr_label: typeof parsed.qr_label === "string" ? parsed.qr_label : "",
        print_mode: normalizeReceiptPrintMode(parsed.print_mode),
        thermal_print_style: (parsed.thermal_print_style === "fast" ? "fast" : "modern") as "modern" | "fast",
        thermal_font_weight: parsed.thermal_font_weight === "normal" ? "normal" : "bold",
        thermal_font_scale: Number.isFinite(Number(parsed.thermal_font_scale)) ? Math.max(85, Math.min(125, Math.round(Number(parsed.thermal_font_scale) / 5) * 5)) : 100,
        logo_shape: normalizeLogoShape(parsed.logo_shape),
        logo_width_px: Number.isFinite(Number(parsed.logo_width_px)) ? Number(parsed.logo_width_px) : (parsed.paper_size === "80mm" ? 200 : 150),
        store_name_px: Number.isFinite(Number(parsed.store_name_px)) ? Number(parsed.store_name_px) : 20,
        header_info_px: Number.isFinite(Number(parsed.header_info_px)) ? Number(parsed.header_info_px) : 12,
        meta_text_px: Number.isFinite(Number(parsed.meta_text_px)) ? Number(parsed.meta_text_px) : 11,
        item_text_px: Number.isFinite(Number(parsed.item_text_px)) ? Number(parsed.item_text_px) : 13,
        total_text_px: Number.isFinite(Number(parsed.total_text_px)) ? Number(parsed.total_text_px) : 16,
        footer_text_px: Number.isFinite(Number(parsed.footer_text_px)) ? Number(parsed.footer_text_px) : 11,
        qr_size_px: Number.isFinite(Number(parsed.qr_size_px)) ? Number(parsed.qr_size_px) : 150,
        feed_lines: Number.isFinite(Number(parsed.feed_lines))
          ? Math.max(0, Math.min(6, Math.floor(Number(parsed.feed_lines))))
          : 2,
        auto_print_receipt: Boolean(parsed.auto_print_receipt ?? parsed.auto_print ?? false),
        auto_print: Boolean(parsed.auto_print_receipt ?? parsed.auto_print ?? false),
      };
    }
  } catch (err) {
    console.warn("[receipt-settings-cache] getActiveReceiptSettings parse error:", err);
  }

  return fallback;
}
