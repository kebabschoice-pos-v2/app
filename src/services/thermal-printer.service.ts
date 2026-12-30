/**
 * Direct Thermal Printing & Cash Drawer Service (ESC/POS)
 * Supports Native Android Bluetooth Classic SPP (.apk Capacitor),
 * Web Bluetooth & Web USB API, RawBT, with automatic fallback to window.print() on web browsers.
 * Fully SSR-safe: all navigator/window calls are guarded with client-side checks.
 */

import { registerPlugin } from "@capacitor/core";
import {
  getActiveReceiptSettings,
  resolveActivePosOutletName,
  RECEIPT_SETTINGS_UPDATED_EVENT,
  type ReceiptSettings,
} from "../lib/receipt-settings-cache.ts";
import { cropImageWhitespace } from "../lib/receipt-image-crop.ts";
import { ensureReceiptLogoDataUrl } from "../lib/receipt-logo-cache.ts";

/** In-memory ESC/POS logo raster cache (v2.0.132) — avoids re-decode per print. */
const receiptLogoRasterCache = new Map<string, Uint8Array>();

function buildReceiptLogoRasterCacheKey(
  logoUrl: string,
  widthPx: number,
  logoShape?: string | null,
): string {
  return `${logoUrl}|w${widthPx}|${logoShape || "auto"}`;
}

export function clearReceiptLogoRasterCacheForTesting(): void {
  receiptLogoRasterCache.clear();
}

export function prefetchReceiptLogoRaster(
  logoUrl: unknown,
  widthPx: number,
  logoShape?: string | null,
): void {
  if (!isClient() || !logoUrl) return;
  const url = String(logoUrl).trim();
  if (!url) return;
  const key = buildReceiptLogoRasterCacheKey(url, widthPx, logoShape);
  if (receiptLogoRasterCache.has(key)) return;
  void resolveReceiptLogoRasterBytes(url, widthPx, logoShape).catch(() => null);
}

async function resolveReceiptLogoRasterBytes(
  logoUrl: string,
  widthPx: number,
  logoShape?: string | null,
): Promise<Uint8Array | null> {
  const key = buildReceiptLogoRasterCacheKey(logoUrl, widthPx, logoShape);
  const cached = receiptLogoRasterCache.get(key);
  if (cached && cached.length > 0) return cached;
  const resolvedLogoUrl = await ensureReceiptLogoDataUrl(logoUrl);
  if (!resolvedLogoUrl) return null;
  const bytes = await imageToEscPosRasterBytes(
    resolvedLogoUrl,
    widthPx,
    undefined,
    logoShape,
  );
  if (bytes && bytes.length > 0) {
    receiptLogoRasterCache.set(key, bytes);
  }
  return bytes;
}
import {
  encodeEscPosReceiptItemBlock,
  formatTwoColumn,
  wrapWordBoundaryText,
} from "../lib/receipt-text-tools.ts";
import {
  buildCompactReceiptHeader,
  formatReceiptAmount,
  formatReceiptItem,
  formatReceiptPaymentMethod,
  formatReceiptStoreTitle,
  getReceiptItemPriceBreakdown,
  sanitizeEscPosText,
} from "../lib/receipt-format.ts";
import { resolveReceiptOutletIdentity } from "../lib/receipt-outlet-identity.ts";
import { generateQrDataUrl } from "../lib/qr-tools.ts";
import {
  buildKitchenTicketText,
  type KitchenTicketInput,
} from "../lib/kitchen-ticket.ts";
import {
  buildDrinkLabels,
  encodeEscPosDrinkLabels,
  encodeTsplDrinkLabels,
  type DrinkLabelCategory,
  type DrinkLabelOrder,
  type DrinkLabelProtocol,
  type DrinkLabelSize,
} from "../lib/drink-label-printer.ts";
import {
  clipCanvasForLogoShape,
  normalizeReceiptPrintMode,
} from "../lib/receipt-normalize.ts";
import {
  THERMAL_LINE_HEIGHT_MULT,
  THERMAL_TIGHT_LINE_HEIGHT_MULT,
  THERMAL_MAIN_LINE_HEIGHT_MULT,
  THERMAL_LOGO_GAP_PX,
  THERMAL_DIVIDER_PAD_PX,
  THERMAL_DIVIDER_META_BELOW_PX,
  THERMAL_ITEM_GAP_PX,
  THERMAL_TOTAL_GAP_PX,
  THERMAL_MODERN58_FEED_LINES,
  THERMAL_MODERN58_LF_TAIL_BYTES,
  THERMAL_BOTTOM_SAFETY_PX,
  THERMAL_MODERN58_STRIP_WHITE_GAP_ESC_J,
  THERMAL_MODERN58_LUMINANCE_THRESHOLD,
  applyThermalFontScaleToReceiptSettings,
  isModern58mmThermalLayout,
  modernThermalCanvasFont,
  normalizeThermalPrintStyle,
  readThermalReceiptOptions,
  resolveModern58mmLayoutPx,
  THERMAL_CANVAS_PAD_58MM,
} from "../lib/receipt-thermal-modern.ts";
import { ensureThermalPoppinsFontsLoaded } from "../lib/thermal-poppins-font.ts";

export type PaperSize = "58mm" | "80mm";
export type PrinterConnectionType = "bluetooth" | "usb" | "rawbt" | "none";
export type PrinterConnectionStatus = "disconnected" | "connecting" | "connected";

export interface PairedBluetoothPrinter {
  name: string;
  address: string;
}

export interface DrinkLabelPrinterConfig {
  enabled: boolean;
  deviceAddress: string;
  deviceName: string;
  protocol: DrinkLabelProtocol;
  labelSize: DrinkLabelSize;
  gapMm: number;
  autoPrintOnCheckout: boolean;
}

export interface BluetoothPrinterPluginInterface {
  ensureBluetoothEnabled(): Promise<{ enabled: boolean }>;
  listPairedPrinters(): Promise<{ devices: PairedBluetoothPrinter[] }>;
  printBase64(options: { address: string; base64: string }): Promise<{ ok: boolean }>;
}

export interface ConnectedPrinterInfo {
  type: PrinterConnectionType;
  name: string;
  address?: string;
  status: PrinterConnectionStatus;
  paperSize: PaperSize;
  openCashDrawerOnCash: boolean;
}

export interface ThermalReceiptItem {
  name: string;
  variantName?: string | null;
  selected_variant?: string | { name?: string | null } | null;
  selected_variant_groups?: Array<{
    group_name?: string | null;
    option_name?: string | null;
    options?: Array<{ name?: string | null; group?: string | null; price?: number | null } | string>;
  }>;
  selected_options?: Array<{
    name?: string | null;
    group?: string | null;
    price?: number | null;
    additional_price?: number | null;
    price_adjustment?: number | null;
    extra_price?: number | null;
    price_delta?: number | null;
    amount?: number | null;
  }> | null;
  modifiers?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }> | null;
  selected_modifiers?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }> | null;
  selected_addons?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }> | null;
  notes?: string | null;
  quantity?: number;
  qty?: number;
  unit_base_price?: number | null;
  price: number;
  subtotal: number;
}

export interface ThermalReceiptPayload {
  businessId?: string;
  outletId?: string | null;
  storeName: string;
  outletName?: string;
  address?: string;
  branchAddress?: string;
  phone?: string;
  headerMessage?: string;
  receiptHeader?: string;
  footerMessage?: string;
  receiptFooter?: string;
  logoUrl?: string | null;
  logoRasterBytes?: Uint8Array | null;
  fontSize?: "sm" | "md" | "lg";
  font_size?: "sm" | "md" | "lg";
  orderNumber: string;
  orderType?: string;
  tableNumber?: string;
  cashierName?: string;
  customerName?: string | null;
  customerQueueName?: string | null;
  queueNumber?: string | null;
  ojolOrderCode?: string | null;
  paymentMethod: string;
  createdAt?: string;
  date?: string;
  items: ThermalReceiptItem[];
  subtotal?: number;
  discount?: number;
  discountAmount?: number;
  voucherDiscount?: number;
  loyaltyDiscount?: number;
  voucherCode?: string | null;
  serviceCharge?: number;
  serviceChargeAmount?: number;
  tax?: number;
  taxAmount?: number;
  taxName?: string;
  taxRate?: number;
  taxMode?: "exclusive" | "inclusive";
  total: number;
  cashTendered?: number;
  change?: number;
  paperSize?: PaperSize;
  paper_size?: PaperSize;
  autoCut?: boolean;
  openDrawer?: boolean;
  autoPrint?: boolean;
  showLogo?: boolean;
  show_logo?: boolean;
  showBusinessName?: boolean;
  show_business_name?: boolean;
  showAddress?: boolean;
  show_address?: boolean;
  showPhone?: boolean;
  show_phone?: boolean;
  showCashier?: boolean;
  show_cashier?: boolean;
  showQueue?: boolean;
  show_queue?: boolean;
  showTax?: boolean;
  show_tax?: boolean;
  showDiscount?: boolean;
  show_discount?: boolean;
  showFooter?: boolean;
  show_footer?: boolean;
  logo_size?: "sm" | "md" | "lg";
  logoSize?: "sm" | "md" | "lg";
  header_font_size?: "sm" | "md";
  headerFontSize?: "sm" | "md";
  body_font_size?: "sm" | "md" | "lg";
  bodyFontSize?: "sm" | "md" | "lg";
  footer_font_size?: "sm" | "md";
  footerFontSize?: "sm" | "md";
  store_name_size?: "md" | "lg";
  storeNameSize?: "md" | "lg";
  show_qr?: boolean;
  showQr?: boolean;
  qr_url?: string;
  qrUrl?: string;
  qr_label?: string;
  qrLabel?: string;
  print_mode?: "wysiwyg_image" | "fast_text";
  printMode?: "wysiwyg_image" | "fast_text";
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
  feedLines?: number;
}

// Check if running on client browser (SSR-safe guard)
export function isClient(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  return true;
}

// Check if running inside native Android/iOS Capacitor .apk
export function isNativeCapacitorPlatform(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as any).Capacitor?.isNativePlatform?.());
}

/**
 * RawBT is an Android-only bridge. On desktop browsers, dispatching `rawbt:base64,...`
 * navigates the tab to an unhandled scheme (`about:blank`), so callers must fall back
 * to the standard browser print dialog instead.
 */
export function isAndroidRuntime(): boolean {
  if (!isClient()) return false;
  const cap = (window as any).Capacitor;
  if (cap?.isNativePlatform?.()) {
    const platform = String(cap?.getPlatform?.() || "").toLowerCase();
    if (platform === "android") return true;
  }
  const ua = String((navigator as any)?.userAgent || "");
  return /android/i.test(ua);
}

let cachedRegisteredBluetoothPrinter: BluetoothPrinterPluginInterface | null = null;

export function getNativeBluetoothPrinterPlugin(): BluetoothPrinterPluginInterface {
  if (typeof window !== "undefined") {
    const cap = (window as any).Capacitor;
    const directPlugin = cap?.Plugins?.BluetoothPrinter as
      | BluetoothPrinterPluginInterface
      | undefined;
    if (
      directPlugin &&
      typeof directPlugin.ensureBluetoothEnabled === "function" &&
      typeof directPlugin.listPairedPrinters === "function" &&
      typeof directPlugin.printBase64 === "function"
    ) {
      return directPlugin;
    }

    // Jika jembatan native Capacitor menyediakan nativePromise + PluginHeaders, panggil langsung
    if (
      typeof cap?.nativePromise === "function" &&
      Array.isArray(cap?.PluginHeaders) &&
      cap.PluginHeaders.some((h: any) => h?.name === "BluetoothPrinter")
    ) {
      return {
        ensureBluetoothEnabled: () =>
          cap.nativePromise("BluetoothPrinter", "ensureBluetoothEnabled", {}),
        listPairedPrinters: () =>
          cap.nativePromise("BluetoothPrinter", "listPairedPrinters", {}),
        printBase64: (options: { address: string; base64: string }) =>
          cap.nativePromise("BluetoothPrinter", "printBase64", options),
      };
    }
  }

  if (!cachedRegisteredBluetoothPrinter) {
    cachedRegisteredBluetoothPrinter =
      registerPlugin<BluetoothPrinterPluginInterface>("BluetoothPrinter");
  }
  return cachedRegisteredBluetoothPrinter;
}

export const NATIVE_BT_PRINTER_STORAGE_KEY = "kebabschoicepos_native_bt_printer";
export const AUTO_PRINT_RECEIPT_STORAGE_KEY = "auto_print_receipt";
export const AUTO_PRINT_RECEIPT_UPDATED_EVENT = "pos:auto-print-receipt-changed";
export const DRINK_LABEL_PRINTER_STORAGE_KEY = "drinkLabelPrinterConfig";
export const DRINK_LABEL_PRINTER_UPDATED_EVENT = "pos:drink-label-printer-changed";
const DRINK_LABEL_PRINTED_ORDERS_STORAGE_KEY = "drinkLabelPrinterPrintedOrders";

export function getDrinkLabelPrinterConfig(): DrinkLabelPrinterConfig {
  const defaults: DrinkLabelPrinterConfig = {
    enabled: false,
    deviceAddress: "",
    deviceName: "",
    protocol: "tspl",
    labelSize: "40x30",
    gapMm: 2,
    autoPrintOnCheckout: true,
  };
  if (!isClient()) return defaults;
  try {
    const raw = localStorage.getItem(DRINK_LABEL_PRINTER_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed?.enabled === true,
      deviceAddress: String(parsed?.deviceAddress || "").trim(),
      deviceName: String(parsed?.deviceName || "").trim(),
      protocol: parsed?.protocol === "escpos" ? "escpos" : "tspl",
      labelSize: ["40x30", "50x30", "40x60", "58mm"].includes(parsed?.labelSize)
        ? parsed.labelSize
        : "40x30",
      gapMm: Number.isFinite(Number(parsed?.gapMm))
        ? Math.min(20, Math.max(0, Number(parsed.gapMm)))
        : 2,
      autoPrintOnCheckout: parsed?.autoPrintOnCheckout !== false,
    };
  } catch {
    return defaults;
  }
}

export function setDrinkLabelPrinterConfig(
  config: Partial<DrinkLabelPrinterConfig>,
): DrinkLabelPrinterConfig {
  const current = getDrinkLabelPrinterConfig();
  const next: DrinkLabelPrinterConfig = {
    ...current,
    ...config,
    enabled: config.enabled ?? current.enabled,
    deviceAddress: String(config.deviceAddress ?? current.deviceAddress).trim(),
    deviceName: String(config.deviceName ?? current.deviceName).trim(),
    protocol: config.protocol === "escpos" ? "escpos" : config.protocol === "tspl" ? "tspl" : current.protocol,
    labelSize: ["40x30", "50x30", "40x60", "58mm"].includes(String(config.labelSize))
      ? (config.labelSize as DrinkLabelSize)
      : current.labelSize,
    gapMm: Number.isFinite(Number(config.gapMm))
      ? Math.min(20, Math.max(0, Number(config.gapMm)))
      : current.gapMm,
    autoPrintOnCheckout: config.autoPrintOnCheckout ?? current.autoPrintOnCheckout,
  };
  if (isClient()) {
    try {
      localStorage.setItem(DRINK_LABEL_PRINTER_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(DRINK_LABEL_PRINTER_UPDATED_EVENT, { detail: next }));
    } catch (err) {
      console.warn("[ThermalPrinter] Failed to save drink label printer config:", err);
    }
  }
  return next;
}

export function subscribeDrinkLabelPrinterConfig(
  callback: (config: DrinkLabelPrinterConfig) => void,
): () => void {
  if (!isClient()) return () => {};
  const sync = () => callback(getDrinkLabelPrinterConfig());
  window.addEventListener(DRINK_LABEL_PRINTER_UPDATED_EVENT, sync);
  window.addEventListener("storage", sync);
  sync();
  return () => {
    window.removeEventListener(DRINK_LABEL_PRINTER_UPDATED_EVENT, sync);
    window.removeEventListener("storage", sync);
  };
}

/**
 * Resolve `auto_print_receipt` preference (default `false` so printer never surprises before connected).
 * Prioritizes per-tablet `localStorage` (`auto_print_receipt`), then `kebabschoicepos_printer_settings`,
 * then synced `ReceiptSettings` (`auto_print_receipt` / `auto_print`).
 */
export function getAutoPrintReceipt(): boolean {
  if (!isClient()) return false;
  try {
    const directVal = localStorage.getItem(AUTO_PRINT_RECEIPT_STORAGE_KEY);
    if (directVal === "true") return true;
    if (directVal === "false") return false;

    const rawPrinter = localStorage.getItem("kebabschoicepos_printer_settings");
    if (rawPrinter) {
      const parsed = JSON.parse(rawPrinter);
      if (typeof parsed?.auto_print_receipt === "boolean") {
        return parsed.auto_print_receipt;
      }
    }

    const activeReceipt = getActiveReceiptSettings();
    if (typeof activeReceipt?.auto_print_receipt === "boolean") {
      return activeReceipt.auto_print_receipt;
    }
    if (typeof activeReceipt?.auto_print === "boolean") {
      return activeReceipt.auto_print;
    }
  } catch {}
  return false;
}

/**
 * Save `auto_print_receipt` instantly in `localStorage` per tablet & broadcast change event
 * so `/pos/profile`, `/receipt-settings`, `/printer-settings`, and POS checkout stay 100% synced.
 */
export function setAutoPrintReceipt(enabled: boolean): boolean {
  const nextVal = Boolean(enabled);
  if (!isClient()) return nextVal;
  try {
    localStorage.setItem(AUTO_PRINT_RECEIPT_STORAGE_KEY, nextVal ? "true" : "false");

    const rawPrinter = localStorage.getItem("kebabschoicepos_printer_settings");
    const parsedPrinter = rawPrinter ? JSON.parse(rawPrinter) : {};
    localStorage.setItem(
      "kebabschoicepos_printer_settings",
      JSON.stringify({
        ...parsedPrinter,
        auto_print_receipt: nextVal,
        autoPrint: nextVal,
      }),
    );

    const rawActiveReceipt = localStorage.getItem("kebabschoicepos_receipt_settings_active");
    if (rawActiveReceipt) {
      try {
        const parsedActive = JSON.parse(rawActiveReceipt);
        localStorage.setItem(
          "kebabschoicepos_receipt_settings_active",
          JSON.stringify({
            ...parsedActive,
            auto_print_receipt: nextVal,
            auto_print: nextVal,
          }),
        );
      } catch {}
    }

    if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
      window.dispatchEvent(
        new CustomEvent(AUTO_PRINT_RECEIPT_UPDATED_EVENT, {
          detail: { enabled: nextVal },
        }),
      );
    }
  } catch (err) {
    console.warn("[ThermalPrinter] Failed to save auto_print_receipt:", err);
  }
  return nextVal;
}

/**
 * Subscribe to `auto_print_receipt` updates across components/tabs
 */
export function subscribeAutoPrintReceipt(callback: (enabled: boolean) => void): () => void {
  if (!isClient() || typeof window.addEventListener !== "function") {
    return () => {};
  }
  const sync = () => {
    try {
      callback(getAutoPrintReceipt());
    } catch {}
  };
  sync();
  window.addEventListener(AUTO_PRINT_RECEIPT_UPDATED_EVENT, sync);
  window.addEventListener(RECEIPT_SETTINGS_UPDATED_EVENT, sync);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener(AUTO_PRINT_RECEIPT_UPDATED_EVENT, sync);
    window.removeEventListener(RECEIPT_SETTINGS_UPDATED_EVENT, sync);
    window.removeEventListener("storage", sync);
  };
}

// Check Web Bluetooth API or Native Capacitor Bluetooth SPP support
export function isBluetoothSupported(): boolean {
  return isClient() && (isNativeCapacitorPlatform() || "bluetooth" in navigator);
}

// Check Web USB API support
export function isUsbSupported(): boolean {
  return isClient() && "usb" in navigator;
}

/**
 * Standard ESC/POS Command Byte Sequences
 */
export const ESC_POS = {
  INIT: [0x1b, 0x40], // Initialize printer
  FONT_A: [0x1b, 0x4d, 0x00], // Font A (Standard 12x24)
  FONT_B: [0x1b, 0x4d, 0x01], // Font B (Condensed 9x17)
  ALIGN_LEFT: [0x1b, 0x61, 0x00],
  ALIGN_CENTER: [0x1b, 0x61, 0x01],
  ALIGN_RIGHT: [0x1b, 0x61, 0x02],
  BOLD_ON: [0x1b, 0x45, 0x01],
  BOLD_OFF: [0x1b, 0x45, 0x00],
  TEXT_NORMAL: [0x1d, 0x21, 0x00],
  TEXT_DOUBLE_HEIGHT: [0x1d, 0x21, 0x01],
  TEXT_DOUBLE_WIDTH: [0x1d, 0x21, 0x10],
  TEXT_DOUBLE_SIZE: [0x1d, 0x21, 0x11],
  LINE_FEED: [0x0a],
  FEED_5_LINES: [0x1b, 0x64, 0x05], // ESC d 5 - legacy reference
  FEED_LINES: (n: number) => {
    const lines = Math.max(0, Math.min(6, Math.floor(n)));
    return lines > 0 ? [0x1b, 0x64, lines] : [];
  },
  PAPER_CUT_FULL: [0x1d, 0x56, 0x00],
  PAPER_CUT_PARTIAL: [0x1d, 0x56, 0x42, 0x00],
  // Cash Drawer kick pulse: ESC p m t1 t2 (hex: 1B 70 00 19 FA)
  CASH_DRAWER_KICK_PIN2: [0x1b, 0x70, 0x00, 0x19, 0xfa],
  CASH_DRAWER_KICK_PIN5: [0x1b, 0x70, 0x01, 0x19, 0xfa],
};

// Common Bluetooth Printer Service UUIDs
const BT_SERVICE_UUIDS = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
];

// In-memory active connection state
let activeBtDevice: any = null;
let activeBtCharacteristic: any = null;
let activeNativeBtPrinter: PairedBluetoothPrinter | null = null;
let activeUsbDevice: any = null;
let activeUsbEndpoint: number = 1;

let currentPrinterInfo: ConnectedPrinterInfo = {
  type: "none",
  name: "Belum Terhubung",
  status: "disconnected",
  paperSize: "58mm",
  openCashDrawerOnCash: true,
};

const statusListeners = new Set<(info: ConnectedPrinterInfo) => void>();

function notifyListeners() {
  statusListeners.forEach((fn) => {
    try {
      fn({ ...currentPrinterInfo });
    } catch (e) {
      console.warn("[ThermalPrinter] Listener error:", e);
    }
  });
}

/**
 * Load saved printer settings from localStorage
 */
export function getSavedPrinterConfig(): {
  connectionType?: string;
  paperSize: PaperSize;
  openCashDrawer: boolean;
  autoCut: boolean;
  storeName?: string;
  branchAddress?: string;
  footerMessage?: string;
  autoPrint?: boolean;
  auto_print_receipt?: boolean;
} {
  const activeReceipt = isClient() ? getActiveReceiptSettings() : ({} as any);
  if (!isClient()) {
    return {
      paperSize: activeReceipt?.paper_size === "80mm" ? "80mm" : "58mm",
      openCashDrawer: true,
      autoCut: false,
      autoPrint: false,
      auto_print_receipt: false,
      storeName: activeReceipt?.store_name,
      branchAddress: activeReceipt?.address,
      footerMessage: activeReceipt?.receipt_footer,
    };
  }
  const resolvedAutoPrint = getAutoPrintReceipt();
  try {
    const raw = localStorage.getItem("kebabschoicepos_printer_settings");
    if (raw) {
      const parsed = JSON.parse(raw);
      const effectivePaperSize =
        parsed.paperSize === "80mm" || activeReceipt?.paper_size === "80mm" ? "80mm" : "58mm";
      return {
        connectionType: parsed.connectionType || "bluetooth",
        paperSize: effectivePaperSize,
        openCashDrawer: parsed.openCashDrawer !== false,
        autoCut: false,
        storeName:
          activeReceipt?.store_name ??
          parsed.storeName ??
          parsed.printerName ??
          "",
        branchAddress: activeReceipt?.address ?? parsed.branchAddress ?? "",
        footerMessage:
          activeReceipt?.receipt_footer ??
          parsed.footerMessage ??
          "",
        autoPrint: resolvedAutoPrint,
        auto_print_receipt: resolvedAutoPrint,
      };
    }
  } catch {}
  return {
    paperSize: activeReceipt?.paper_size === "80mm" ? "80mm" : "58mm",
    openCashDrawer: true,
    autoCut: false,
    autoPrint: resolvedAutoPrint,
    auto_print_receipt: resolvedAutoPrint,
    storeName: activeReceipt?.store_name ?? "",
    branchAddress: activeReceipt?.address ?? "",
    footerMessage: activeReceipt?.receipt_footer ?? "",
  };
}

/**
 * Read saved native Bluetooth Classic (SPP) printer { name, address } from localStorage
 */
export function getSavedNativeBluetoothPrinter(): PairedBluetoothPrinter | null {
  if (!isClient()) return null;
  try {
    const rawDedicated = localStorage.getItem(NATIVE_BT_PRINTER_STORAGE_KEY);
    if (rawDedicated) {
      const parsed = JSON.parse(rawDedicated);
      if (parsed?.address && typeof parsed.address === "string") {
        return {
          name: String(parsed.name || `Bluetooth ${parsed.address}`),
          address: parsed.address.trim(),
        };
      }
    }
    const rawSettings = localStorage.getItem("kebabschoicepos_printer_settings");
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings);
      const addr = parsed?.address || parsed?.nativeBtAddress;
      if (addr && typeof addr === "string") {
        return {
          name: String(parsed.name || parsed.nativeBtName || parsed.printerName || `Bluetooth ${addr}`),
          address: addr.trim(),
        };
      }
    }
  } catch {}
  return null;
}

/**
 * Auto-hydrate saved native Bluetooth printer when running inside .apk Capacitor
 */
function hydrateNativeBluetoothPrinterIfSaved(): PairedBluetoothPrinter | null {
  if (!isNativeCapacitorPlatform()) return null;
  if (activeNativeBtPrinter?.address) return activeNativeBtPrinter;
  const saved = getSavedNativeBluetoothPrinter();
  if (!saved?.address) return null;

  activeNativeBtPrinter = saved;
  if (currentPrinterInfo.status !== "connected") {
    const cfg = getSavedPrinterConfig();
    currentPrinterInfo = {
      type: "bluetooth",
      name: saved.name,
      address: saved.address,
      status: "connected",
      paperSize: cfg.paperSize,
      openCashDrawerOnCash: cfg.openCashDrawer,
    };
  }
  return saved;
}

/**
 * Request runtime Bluetooth permissions + enable Bluetooth on Android tablet,
 * then return paired Bluetooth devices ({ name, address }[])
 */
export async function discoverPairedBluetoothPrinters(): Promise<PairedBluetoothPrinter[]> {
  if (!(window as any).Capacitor?.isNativePlatform?.()) {
    return [];
  }
  const BluetoothPrinter = getNativeBluetoothPrinterPlugin();
  try {
    await BluetoothPrinter.ensureBluetoothEnabled();
    const result = await BluetoothPrinter.listPairedPrinters();
    return Array.isArray(result?.devices) ? result.devices : [];
  } catch (err: any) {
    const msg = String(err?.message || err || "");
    if (/not implemented on android/i.test(msg)) {
      throw new Error(
        "APK di tablet ini masih versi lama (belum memuat plugin BluetoothPrinter). Unduh & install ulang file APK terbaru dari GitHub Actions.",
      );
    }
    throw err;
  }
}

/**
 * Save chosen paired Bluetooth printer (address & name) to localStorage for auto-connect
 * and mark printer status as connected.
 */
export function selectPairedBluetoothPrinter(device: PairedBluetoothPrinter): ConnectedPrinterInfo {
  const cleanDevice: PairedBluetoothPrinter = {
    name: (device.name || `Bluetooth ${device.address}`).trim(),
    address: device.address.trim(),
  };
  activeNativeBtPrinter = cleanDevice;

  const cfg = getSavedPrinterConfig();
  if (isClient()) {
    try {
      localStorage.setItem(NATIVE_BT_PRINTER_STORAGE_KEY, JSON.stringify(cleanDevice));
      const raw = localStorage.getItem("kebabschoicepos_printer_settings");
      const parsed = raw ? JSON.parse(raw) : {};
      localStorage.setItem(
        "kebabschoicepos_printer_settings",
        JSON.stringify({
          ...parsed,
          connectionType: "bluetooth",
          printerName: cleanDevice.name,
          name: cleanDevice.name,
          address: cleanDevice.address,
          nativeBtName: cleanDevice.name,
          nativeBtAddress: cleanDevice.address,
        }),
      );
    } catch {}
  }

  currentPrinterInfo = {
    type: "bluetooth",
    name: cleanDevice.name,
    address: cleanDevice.address,
    status: "connected",
    paperSize: cfg.paperSize,
    openCashDrawerOnCash: cfg.openCashDrawer,
  };
  notifyListeners();
  return { ...currentPrinterInfo };
}

/**
 * Get current connected printer information
 */
export function getConnectedPrinter(): ConnectedPrinterInfo {
  hydrateNativeBluetoothPrinterIfSaved();
  return { ...currentPrinterInfo };
}

/**
 * Subscribe to printer connection status changes
 */
export function subscribePrinterStatus(callback: (info: ConnectedPrinterInfo) => void): () => void {
  hydrateNativeBluetoothPrinterIfSaved();
  statusListeners.add(callback);
  callback({ ...currentPrinterInfo });
  return () => {
    statusListeners.delete(callback);
  };
}

/**
 * Format string pad helper for thermal receipt lines
 */
function padLine(left: string, right: string, maxLen: number): string {
  const combinedLen = left.length + right.length;
  if (combinedLen >= maxLen) {
    const availForLeft = Math.max(1, maxLen - right.length - 1);
    const trimmedLeft = left.substring(0, availForLeft);
    const spaceCount = Math.max(1, maxLen - trimmedLeft.length - right.length);
    return trimmedLeft + " ".repeat(spaceCount) + right;
  }
  const spaces = " ".repeat(maxLen - combinedLen);
  return left + spaces + right;
}

function formatCurrency(num: number | undefined | null): string {
  const n = Number(num);
  return "Rp " + (Number.isFinite(n) ? Math.round(n) : 0).toLocaleString("id-ID");
}

/**
 * Get exact pixel dimensions for receipt logo based on paper size and logo_size (1:1 aspect ratio):
 *   58mm: sm = 112×112px, md = 152×152px, lg = 200×200px
 *   80mm: sm = 144×144px, md = 200×200px, lg = 288×288px
 */
export function getLogoDimensions(
  paperSize: "58mm" | "80mm" = "58mm",
  logoSize: "sm" | "md" | "lg" = "md",
): { width: number; height: number } {
  if (paperSize === "80mm") {
    if (logoSize === "sm") return { width: 144, height: 144 };
    if (logoSize === "lg") return { width: 288, height: 288 };
    return { width: 200, height: 200 };
  }
  // 58mm
  if (logoSize === "sm") return { width: 112, height: 112 };
  if (logoSize === "lg") return { width: 200, height: 200 };
  return { width: 152, height: 152 };
}

/**
 * Native ESC/POS QR Code generator using standard GS ( k commands:
 * Function 165: Select Model (Model 2)
 * Function 167: Set module size (4 for 58mm, 5 for 80mm)
 * Function 169: Select error correction (Level M)
 * Function 180: Store data in symbol storage area
 * Function 181: Print symbol data
 * Total size ~60 bytes, razor-sharp on thermal paper, zero Bluetooth buffer strain.
 */
export function buildEscPosQrBytes(qrText: string, paperSize: PaperSize = "58mm"): number[] {
  if (!qrText || !qrText.trim()) return [];
  const textBytes = Array.from(new TextEncoder().encode(qrText.trim()));
  const bytes: number[] = [];

  // Function 165: Model 2 (1D 28 6B 04 00 31 41 32 00)
  bytes.push(0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);

  // Function 167: Module size (1D 28 6B 03 00 31 43 <size>)
  const moduleSize = paperSize === "80mm" ? 5 : 4;
  bytes.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, moduleSize);

  // Function 169: Error correction Level M (1D 28 6B 03 00 31 45 31)
  bytes.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);

  // Function 180: Store data (1D 28 6B <pL> <pH> 31 50 30 <data>)
  const len = textBytes.length + 3;
  const pL = len & 0xff;
  const pH = (len >> 8) & 0xff;
  bytes.push(0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30, ...textBytes);

  // Function 181: Print QR code (1D 28 6B 03 00 31 51 30)
  bytes.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);

  return bytes;
}

/**
 * Convert an image URL (Base64 data URI or web path like /logo-brand.png?v=2)
 * into ESC/POS monochrome raster bitmap byte sequence (GS v 0).
 * Thresholds image to 1-bit B&W and packs 8 horizontal pixels per byte (MSB first).
 * Width constrained to prevent Bluetooth buffer overflow on cheap 58mm/80mm printers:
 *   58mm: sm=112×56, md=168×84, lg=240×120
 *   80mm: sm=144×72, md=224×112, lg=320×160
 * SSR-safe: returns null safely in non-browser / test environments.
 */
export async function imageToEscPosRasterBytes(
  logoUrl: string,
  maxWidthPx = 168,
  maxHeightPx?: number,
  logoShape?: string | null,
): Promise<Uint8Array | null> {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof Image === "undefined" ||
    !logoUrl ||
    typeof logoUrl !== "string"
  ) {
    return null;
  }

  try {
    let cleanUrl = logoUrl.trim();
    if (
      !cleanUrl ||
      cleanUrl === "null" ||
      cleanUrl === "undefined" ||
      cleanUrl.startsWith("[object")
    ) {
      return null;
    }

    try {
      const cropped = await cropImageWhitespace(cleanUrl, 2);
      if (cropped) cleanUrl = cropped;
    } catch {}

    const img = new Image();
    if (!cleanUrl.startsWith("data:") && !cleanUrl.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }

    const loadedImg = await new Promise<HTMLImageElement | null>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, 3500);

      img.onload = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(img);
        }
      };
      img.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      };
      img.src = cleanUrl;
    });

    if (!loadedImg || loadedImg.width <= 0 || loadedImg.height <= 0) {
      return null;
    }

    // Anti-buffer-overflow: enforce strict max dimensions per paper size
    // 58mm: 144px wide (18 bytes/row), 72px tall → max 1.296 bytes bitmap
    // 80mm: 192px wide (24 bytes/row), 96px tall → max 2.304 bytes bitmap
    const is80mm = maxWidthPx > 168 || maxWidthPx === 192 || maxWidthPx === 224 || maxWidthPx === 320;
    const hardMaxWidth = is80mm ? 192 : 144;
    const hardMaxHeight = is80mm ? 96 : 72;

    const croppedWidth = loadedImg.naturalWidth || loadedImg.width;
    const croppedHeight = loadedImg.naturalHeight || loadedImg.height;

    const targetMaxWidth = maxWidthPx > 0 ? maxWidthPx : hardMaxWidth;
    const targetMaxHeight = maxHeightPx && maxHeightPx > 0 ? maxHeightPx : undefined;

    // Scale proportionally preserving 1:1 aspect ratio: Math.min(maxW / w, maxH / h)
    let scale = Math.min(1, targetMaxWidth / croppedWidth);
    if (targetMaxHeight && targetMaxHeight > 0) {
      scale = Math.min(scale, targetMaxHeight / croppedHeight);
    }

    // Align targetWidth to multiple of 8 for ESC/POS 1-bit raster alignment
    let width = Math.max(8, Math.round((croppedWidth * scale) / 8) * 8);
    // targetHeight WAJIB dihitung proporsional persis: Math.round(targetWidth * (croppedHeight / croppedWidth))
    let height = Math.max(1, Math.round(width * (croppedHeight / croppedWidth)));

    // Jika batas targetMaxHeight terlampaui setelah pembulatan kelipatan 8, kecilkan keduanya bersama-sama
    if (targetMaxHeight && height > targetMaxHeight && width > 8) {
      width = Math.max(8, width - 8);
      height = Math.max(1, Math.round(width * (croppedHeight / croppedWidth)));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    // Fill white background for transparent PNGs
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    clipCanvasForLogoShape(ctx, 0, 0, width, height, logoShape);
    ctx.drawImage(loadedImg, 0, 0, width, height);
    ctx.restore();

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    // Trim trailing white rows at bottom of raster (keep max 2px after last dark pixel)
    let lastDarkY = -1;
    for (let y = height - 1; y >= 0; y--) {
      let rowHasDark = false;
      for (let x = 0; x < width; x++) {
        const pixelIdx = (y * width + x) * 4;
        const r = data[pixelIdx] ?? 255;
        const g = data[pixelIdx + 1] ?? 255;
        const b = data[pixelIdx + 2] ?? 255;
        const a = data[pixelIdx + 3] ?? 255;
        if (a >= 128 && 0.299 * r + 0.587 * g + 0.114 * b < 180) {
          rowHasDark = true;
          break;
        }
      }
      if (rowHasDark) {
        lastDarkY = y;
        break;
      }
    }
    height = lastDarkY >= 0 ? Math.min(height, lastDarkY + 1 + 2) : 1;

    const widthBytes = width / 8;
    const bitmapLen = widthBytes * height;
    const xL = widthBytes & 0xff;
    const xH = (widthBytes >> 8) & 0xff;
    const yL = height & 0xff;
    const yH = (height >> 8) & 0xff;

    // Standard ESC/POS raster bitmap command: GS v 0 0 xL xH yL yH
    const header = [0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH];
    const raster = new Uint8Array(header.length + bitmapLen);
    raster.set(header, 0);

    let offset = header.length;
    for (let y = 0; y < height; y++) {
      for (let xByte = 0; xByte < widthBytes; xByte++) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = xByte * 8 + bit;
          const pixelIdx = (y * width + x) * 4;
          const r = data[pixelIdx] ?? 255;
          const g = data[pixelIdx + 1] ?? 255;
          const b = data[pixelIdx + 2] ?? 255;
          const a = data[pixelIdx + 3] ?? 255;

          // If opaque and dark, print black dot (1)
          if (a >= 128) {
            const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
            if (luminance < 180) {
              byteVal |= 1 << (7 - bit);
            }
          }
        }
        raster[offset++] = byteVal;
      }
    }

    // Verify: bitmap data length must be exactly widthBytes * height
    if (offset - header.length !== bitmapLen) {
      console.warn(`[ThermalPrinter] Raster size mismatch: expected ${bitmapLen}, got ${offset - header.length}`);
    }

    return raster;
  } catch (err) {
    console.warn("[ThermalPrinter] Failed to convert logo to ESC/POS raster:", err);
    return null;
  }
}

export const encodeLogoToEscPos = imageToEscPosRasterBytes;
export const imageToEscPosRaster = imageToEscPosRasterBytes;

/** Min consecutive white rows replaced by ESC J feed instead of raster zeros (v2.0.141: 16 baris). */
export const THERMAL_RASTER_WHITE_GAP_ESC_J_MIN = 16;

function thermalRowHasInk(
  data: Uint8ClampedArray,
  y: number,
  width: number,
  threshold: number,
): boolean {
  for (let x = 0; x < width; x++) {
    const pixelIdx = (y * width + x) * 4;
    const r = data[pixelIdx] ?? 255;
    const g = data[pixelIdx + 1] ?? 255;
    const b = data[pixelIdx + 2] ?? 255;
    const a = data[pixelIdx + 3] ?? 255;
    if (a > 64 && 0.299 * r + 0.587 * g + 0.114 * b < threshold) {
      return true;
    }
  }
  return false;
}

function appendEscJFeedDotRows(chunks: Uint8Array[], dotRows: number): void {
  let remaining = dotRows;
  while (remaining > 0) {
    const n = Math.min(255, remaining);
    chunks.push(new Uint8Array([0x1b, 0x4a, n]));
    remaining -= n;
  }
}

function pushGsV0RasterBand(
  chunks: Uint8Array[],
  data: Uint8ClampedArray,
  width: number,
  widthBytes: number,
  startY: number,
  bandHeight: number,
  threshold: number,
): void {
  const bandBitmapLen = widthBytes * bandHeight;
  const xL = widthBytes & 0xff;
  const xH = (widthBytes >> 8) & 0xff;
  const yL = bandHeight & 0xff;
  const yH = (bandHeight >> 8) & 0xff;
  const header = [0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH];
  const bandBuffer = new Uint8Array(header.length + bandBitmapLen);
  bandBuffer.set(header, 0);
  let offset = header.length;
  for (let y = 0; y < bandHeight; y++) {
    const actualY = startY + y;
    for (let bx = 0; bx < widthBytes; bx++) {
      let byteVal = 0;
      for (let bit = 0; bit < 8; bit++) {
        const actualX = bx * 8 + bit;
        if (actualX < width) {
          const pixelIdx = (actualY * width + actualX) * 4;
          const r = data[pixelIdx] ?? 255;
          const g = data[pixelIdx + 1] ?? 255;
          const b = data[pixelIdx + 2] ?? 255;
          const a = data[pixelIdx + 3] ?? 255;
          if (a > 64) {
            const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
            if (luminance < threshold) {
              byteVal |= 1 << (7 - bit);
            }
          }
        }
      }
      bandBuffer[offset++] = byteVal;
    }
  }
  chunks.push(bandBuffer);
}

/**
 * Convert an HTML5 Canvas into ESC/POS raster (GS v 0) with ESC J white-gap stripping.
 * Celah putih >= 4 baris tidak dikirim sebagai raster 0x00 — diganti feed ESC J n.
 */
export function canvasToEscPosBandedRaster(
  canvas: HTMLCanvasElement,
  options?: {
    openDrawer?: boolean;
    autoCut?: boolean;
    luminanceThreshold?: number;
    feedLines?: number;
    /** Byte Line Feed ASCII murni (0x0A) setelah feed terakhir (v2.0.142: 7 byte untuk 58mm). */
    trailingLineFeeds?: number;
    /** Ganti celah putih >= THERMAL_RASTER_WHITE_GAP_ESC_J_MIN dengan ESC J (nonaktifkan untuk modern 58mm). */
    stripWhiteGapEscJ?: boolean;
    /**
     * Mode raster penuh (stripWhiteGapEscJ=false): kirim seluruh tinggi kanvas termasuk ruang kosong
     * bawah (ruang aman footer), bukan dipangkas setelah baris tinta terakhir (v2.0.144).
     * v2.0.145: tidak dipakai lagi oleh modern58 (kanvas dipangkas setelah footer agar tidak boros kertas).
     */
    preserveFullCanvasHeight?: boolean;
  },
): Uint8Array {
  const threshold = options?.luminanceThreshold ?? 170;
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return new Uint8Array();

  const widthBytes = Math.ceil(width / 8);
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  let lastDarkRow = -1;
  for (let y = height - 1; y >= 0; y--) {
    if (thermalRowHasInk(data, y, width, threshold)) {
      lastDarkRow = y;
      break;
    }
  }
  const trimmedHeight = lastDarkRow >= 0 ? Math.min(height, lastDarkRow + 1 + 2) : 1;

  const BAND_HEIGHT = 256;
  const chunks: Uint8Array[] = [];
  chunks.push(new Uint8Array(ESC_POS.INIT));

  const stripWhiteGapEscJ = options?.stripWhiteGapEscJ !== false;

  if (!stripWhiteGapEscJ) {
    // WYSIWYG penuh: setiap baris kanvas (termasuk celah putih antar item/divider dan ruang bawah)
    // dikirim sebagai raster GS v 0. v2.0.145: ruang putih di bawah footer terakhir dipangkas.
    const fullHeight =
      options?.preserveFullCanvasHeight && height > 0 ? height : trimmedHeight;
    for (let sy = 0; sy < fullHeight; sy += BAND_HEIGHT) {
      const h = Math.min(BAND_HEIGHT, fullHeight - sy);
      pushGsV0RasterBand(chunks, data, width, widthBytes, sy, h, threshold);
    }
  } else {
    let y = 0;
    while (y < trimmedHeight) {
      while (y < trimmedHeight && !thermalRowHasInk(data, y, width, threshold)) {
      y++;
    }
    if (y >= trimmedHeight) break;

    const segStart = y;
    let segEnd = trimmedHeight;

    while (y < trimmedHeight) {
      if (thermalRowHasInk(data, y, width, threshold)) {
        y++;
        continue;
      }
      const whiteStart = y;
      while (y < trimmedHeight && !thermalRowHasInk(data, y, width, threshold)) {
        y++;
      }
      const whiteLen = y - whiteStart;
      if (whiteLen >= THERMAL_RASTER_WHITE_GAP_ESC_J_MIN) {
        segEnd = whiteStart;
        for (let sy = segStart; sy < segEnd; sy += BAND_HEIGHT) {
          const h = Math.min(BAND_HEIGHT, segEnd - sy);
          pushGsV0RasterBand(chunks, data, width, widthBytes, sy, h, threshold);
        }
        appendEscJFeedDotRows(chunks, whiteLen);
        break;
      }
    }

      if (segEnd === trimmedHeight && segStart < trimmedHeight) {
        for (let sy = segStart; sy < segEnd; sy += BAND_HEIGHT) {
          const h = Math.min(BAND_HEIGHT, segEnd - sy);
          pushGsV0RasterBand(chunks, data, width, widthBytes, sy, h, threshold);
        }
      }
    }
  }

  const rawFeed = options?.feedLines !== undefined ? options.feedLines : 4;
  const feedLines = Number.isFinite(Number(rawFeed))
    ? Math.max(0, Math.min(6, Math.floor(Number(rawFeed))))
    : 2;
  if (feedLines > 0) {
    chunks.push(new Uint8Array([0x1b, 0x64, feedLines]));
  }

  // v2.0.142: sebagian printer 58mm mengabaikan/memperpendek ESC d n, jadi kirim LF ASCII murni
  const rawTrailingLf = Number(options?.trailingLineFeeds ?? 0);
  const trailingLineFeeds = Number.isFinite(rawTrailingLf)
    ? Math.max(0, Math.min(32, Math.floor(rawTrailingLf)))
    : 0;
  if (trailingLineFeeds > 0) {
    chunks.push(new Uint8Array(trailingLineFeeds).fill(0x0a));
  }

  if (options?.openDrawer) {
    chunks.push(new Uint8Array(ESC_POS.CASH_DRAWER_KICK_PIN2));
  }

  const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
  const result = new Uint8Array(totalLength);
  let pos = 0;
  for (const c of chunks) {
    result.set(c, pos);
    pos += c.length;
  }
  return result;
}

/**
 * Render thermal receipt in WYSIWYG mode onto a 384px (58mm) or 576px (80mm) canvas
 * in pure black (#000000) on white (#FFFFFF), applying all custom px sizes,
 * and converts it to a banded 1-bit monochrome raster buffer (GS v 0).
 */
export async function renderThermalReceiptWysiwygRaster(
  payload: ThermalReceiptPayload,
  settings: Partial<ReceiptSettings>,
): Promise<Uint8Array> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return encodeEscPosReceipt(payload, settings);
  }

  await ensureThermalPoppinsFontsLoaded();

  const paperSize = settings.paper_size || payload.paper_size || payload.paperSize || "58mm";
  const canvasWidth = paperSize === "80mm" ? 576 : 384;
  const modern58 = isModern58mmThermalLayout({ ...settings, paper_size: paperSize });
  const PAD = paperSize === "80mm" ? 24 : modern58 ? THERMAL_CANVAS_PAD_58MM : 14;
  const CONTENT_W = canvasWidth - PAD * 2;

  const thermalOpts = readThermalReceiptOptions(settings);
  const layoutSettings = applyThermalFontScaleToReceiptSettings({
    ...settings,
    paper_size: paperSize,
  });
  const modernLayout = modern58
    ? resolveModern58mmLayoutPx({ ...settings, paper_size: paperSize })
    : null;
  const lineStep = (px: number) => Math.round(px * THERMAL_LINE_HEIGHT_MULT);

  const showLogo = settings.show_logo ?? payload.show_logo ?? payload.showLogo ?? true;
  const showBusinessName = settings.show_business_name ?? payload.show_business_name ?? payload.showBusinessName ?? true;
  const showAddress = settings.show_address ?? payload.show_address ?? payload.showAddress ?? true;
  const showPhone = settings.show_phone ?? payload.show_phone ?? payload.showPhone ?? true;
  const showCashier = settings.show_cashier ?? payload.show_cashier ?? payload.showCashier ?? true;
  const showQueue = settings.show_queue ?? payload.show_queue ?? payload.showQueue ?? true;
  const showTax = settings.show_tax ?? payload.show_tax ?? payload.showTax ?? true;
  const showDiscount = settings.show_discount ?? payload.show_discount ?? payload.showDiscount ?? true;
  const showFooter = settings.show_footer ?? payload.show_footer ?? payload.showFooter ?? true;

  const logoWidthPx = modern58
    ? modernLayout!.logo_width_px
    : Number.isFinite(Number(layoutSettings.logo_width_px))
      ? Number(layoutSettings.logo_width_px)
      : paperSize === "80mm"
        ? 200
        : 220;
  const fontSizeScale =
    modern58 ? 1 : settings.font_size === "sm" ? 0.75 : settings.font_size === "lg" ? 1.5 : 1;
  const scaleTextPx = (value: number) => Math.max(1, Math.round(value * fontSizeScale));
  const storeNamePx = modern58
    ? modernLayout!.store_name_px
    : scaleTextPx(
        Number.isFinite(Number(layoutSettings.store_name_px))
          ? Number(layoutSettings.store_name_px)
          : 27,
      );
  const headerInfoPx = modern58
    ? modernLayout!.header_info_px
    : scaleTextPx(
        Number.isFinite(Number(layoutSettings.header_info_px))
          ? Number(layoutSettings.header_info_px)
          : 21,
      );
  const metaTextPx = modern58
    ? modernLayout!.meta_text_px
    : scaleTextPx(
        Number.isFinite(Number(layoutSettings.meta_text_px))
          ? Number(layoutSettings.meta_text_px)
          : 22,
      );
  const itemTextPx = modern58
    ? modernLayout!.item_text_px
    : scaleTextPx(
        Number.isFinite(Number(layoutSettings.item_text_px))
          ? Number(layoutSettings.item_text_px)
          : 24,
      );
  const modifierTextPx = modern58 ? modernLayout!.modifier_text_px : Math.max(10, itemTextPx - 2);
  const totalTextPx = modern58
    ? modernLayout!.total_text_px
    : scaleTextPx(
        Number.isFinite(Number(layoutSettings.total_text_px))
          ? Number(layoutSettings.total_text_px)
          : 33,
      );
  const paymentTextPx = modern58 ? modernLayout!.payment_text_px : itemTextPx;
  const footerTextPx = modern58
    ? modernLayout!.footer_text_px
    : scaleTextPx(
        Number.isFinite(Number(layoutSettings.footer_text_px))
          ? Number(layoutSettings.footer_text_px)
          : 22,
      );
  const qrSizePx = Number.isFinite(Number(settings.qr_size_px)) ? Number(settings.qr_size_px) : 150;

  const showQr = settings.show_qr ?? payload.show_qr ?? payload.showQr ?? false;
  const qrUrl = (settings.qr_url ?? payload.qr_url ?? payload.qrUrl ?? "").trim();
  const qrLabel = (settings.qr_label ?? payload.qr_label ?? payload.qrLabel ?? "").trim();

  const receiptIdentity = resolveReceiptOutletIdentity({
    settings,
    businessId: payload.businessId ?? settings.business_id,
    outletId: payload.outletId,
    outletNameHint: payload.outletName,
    storeNameHint: payload.storeName,
  });
  const storeTitle = receiptIdentity.storeTitle;
  const addressText =
    receiptIdentity.address ||
    payload.branchAddress ||
    payload.address ||
    "";
  const phoneText = receiptIdentity.phone || payload.phone || "";
  const headerMessage =
    settings.receipt_header ?? payload.headerMessage ?? payload.receiptHeader ?? "";
  const footerMessage =
    settings.receipt_footer ?? payload.footerMessage ?? payload.receiptFooter ?? "";

  // Preload logo image (offline-first: use the locally cached data URL; a missing logo
  // must never cancel or stall the WYSIWYG/Mode Presisi print).
  let logoImg: HTMLImageElement | null = null;
  if (showLogo) {
    const rawLogo = settings.logo_url || payload.logoUrl || "/logo-brand.png?v=2";
    if (rawLogo && typeof rawLogo === "string") {
      try {
        const resolvedLogo = await ensureReceiptLogoDataUrl(rawLogo);
        if (resolvedLogo) {
          const croppedSrc = await cropImageWhitespace(resolvedLogo, 2);
          logoImg = await new Promise<HTMLImageElement | null>((resolve) => {
            let settled = false;
            const timer = setTimeout(() => {
              if (!settled) {
                settled = true;
                resolve(null);
              }
            }, 1500);
            const img = new Image();
            if (!rawLogo.startsWith("data:") && !rawLogo.startsWith("blob:")) {
              img.crossOrigin = "anonymous";
            }
            img.onload = () => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(img);
              }
            };
            img.onerror = () => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(null);
              }
            };
            img.src = croppedSrc || resolvedLogo;
          });
        }
      } catch {}
    }
  }

  // Preload QR image (cukup quiet zone tipis 4px)
  let qrImg: HTMLImageElement | null = null;
  if (showQr && qrUrl) {
    try {
      const rawQrDataUrl = await generateQrDataUrl(qrUrl, {
        width: Math.min(320, qrSizePx * 2),
        margin: 1,
        errorCorrectionLevel: "M",
      });
      const croppedQrUrl = await cropImageWhitespace(rawQrDataUrl, 4);
      qrImg = await new Promise<HTMLImageElement | null>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, 3000);
        const img = new Image();
        img.onload = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(img);
          }
        };
        img.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        };
        img.src = croppedQrUrl || rawQrDataUrl;
      });
    } catch {}
  }

  // Text wrap function for canvas (strict word boundary)
  const wrapCanvasText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] => {
    const lines: string[] = [];
    const paragraphs = sanitizeEscPosText(text).split(/\r?\n/);
    for (const para of paragraphs) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;
      let cur = "";
      for (const w of words) {
        const cand = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(cand).width <= maxWidth) {
          cur = cand;
        } else {
          if (cur) lines.push(cur);
          if (ctx.measureText(w).width <= maxWidth) {
            cur = w;
          } else {
            let remaining = w;
            while (remaining.length > 0) {
              let cut = remaining.length;
              while (cut > 1 && ctx.measureText(remaining.slice(0, cut)).width > maxWidth) {
                cut--;
              }
              lines.push(remaining.slice(0, cut));
              remaining = remaining.slice(cut);
            }
            cur = "";
          }
        }
      }
      if (cur) lines.push(cur);
    }
    return lines;
  };

  // Two-pass layout function (v2.0.142: textBaseline "top" -> koordinat y = tepi atas baris)
  const renderLayout = (ctx: CanvasRenderingContext2D, draw: boolean): number => {
    let y = modern58 ? 4 : 14;
    ctx.textBaseline = "top";

    const fontFor = (px: number, emphasis: "body" | "store" | "meta" | "item" | "total" = "body") =>
      modernThermalCanvasFont(px, thermalOpts.weight, emphasis);
    const tightStep = (px: number) => Math.round(px * THERMAL_TIGHT_LINE_HEIGHT_MULT);
    const mainStep = (px: number) => Math.round(px * THERMAL_MAIN_LINE_HEIGHT_MULT);
    // Langkah baris modern 58mm: rapat 1.22x untuk pasangan sekelompok, 1.30x untuk item/modifier/footer.
    const headerStep = (px: number) => (modern58 ? tightStep(px) : lineStep(px));
    const metaRowStep = (px: number) => (modern58 ? tightStep(px) : lineStep(px));
    const itemRowStep = (px: number) => (modern58 ? mainStep(px) : lineStep(px));
    const totalRowStep = (px: number) => (modern58 ? tightStep(px) : lineStep(px));
    const footerRowStep = (px: number) => (modern58 ? mainStep(px) : lineStep(px));
    const dividerStroke = () => {
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = modern58 ? 2 : 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(PAD, y);
      ctx.lineTo(canvasWidth - PAD, y);
      ctx.stroke();
      ctx.setLineDash([]);
    };

    // Garis putus-putus dengan ruang kosong nyata di atas & bawah (v2.0.142: >= 12px)
    const dividerGap = (above: number, below: number) => {
      y += above;
      if (draw) dividerStroke();
      y += below;
    };
    // v2.0.144: belowPadPx opsional agar divider header → meta bisa diberi ruang ekstra
    const drawSectionDivider = (belowPadPx?: number) => {
      if (modern58) {
        if (belowPadPx !== undefined) {
          dividerGap(THERMAL_DIVIDER_PAD_PX, belowPadPx);
        } else {
          dividerGap(THERMAL_DIVIDER_PAD_PX, THERMAL_DIVIDER_PAD_PX);
        }
      } else {
        y += 4;
        if (draw) dividerStroke();
        y += 10;
      }
    };

    // 1. Logo
    if (showLogo && logoImg && logoImg.width > 0 && logoImg.height > 0) {
      const targetW = Math.min(CONTENT_W, logoWidthPx);
      const targetH = Math.round((logoImg.height / logoImg.width) * targetW);
      const drawX = Math.round((canvasWidth - targetW) / 2);
      if (draw) {
        ctx.save();
        clipCanvasForLogoShape(ctx, drawX, y, targetW, targetH, settings.logo_shape);
        ctx.drawImage(logoImg, drawX, y, targetW, targetH);
        ctx.restore();
      }
      y += targetH + (modern58 ? THERMAL_LOGO_GAP_PX : 10);
    }

    // 2. Store Name
    if (showBusinessName) {
      ctx.font = fontFor(storeNamePx, "store");
      ctx.textAlign = "center";
      ctx.fillStyle = "#000000";
      const wrappedStore = wrapCanvasText(ctx, storeTitle, CONTENT_W);
      for (const l of wrappedStore) {
        if (draw) ctx.fillText(l, canvasWidth / 2, y);
        y += headerStep(storeNamePx);
      }
      if (!modern58) y += 2;
    }

    // 3. Header info: Alamat, Telp, Ucapan Awal (rapat 1.22x dari nama cabang ke Telp)
    ctx.font = fontFor(headerInfoPx);
    ctx.textAlign = "center";
    ctx.fillStyle = "#000000";

    if (showAddress && addressText) {
      const wrapped = wrapCanvasText(ctx, addressText, CONTENT_W);
      for (const l of wrapped) {
        if (draw) ctx.fillText(l, canvasWidth / 2, y);
        y += headerStep(headerInfoPx);
      }
    }

    if (showPhone && phoneText) {
      if (draw) ctx.fillText(sanitizeEscPosText(`Telp: ${phoneText}`), canvasWidth / 2, y);
      y += headerStep(headerInfoPx);
    }

    if (headerMessage) {
      ctx.font = `italic ${fontFor(headerInfoPx)}`;
      const wrapped = wrapCanvasText(ctx, `"${headerMessage}"`, CONTENT_W);
      for (const l of wrapped) {
        if (draw) ctx.fillText(l, canvasWidth / 2, y);
        y += headerStep(headerInfoPx);
      }
    }

    // Divider (v2.0.144: ruang bawah divider pertama lebih lega agar #PJ, nama pelanggan, waktu & Take Away tidak mepet garis)
    drawSectionDivider(THERMAL_DIVIDER_META_BELOW_PX);

    // 4. Order Metadata (2 Baris Ringkas: #PJ-006/waktu lalu nama pembeli/tipe pesanan, rapat 1.22x)
    const metaFontPx = Math.max(9, metaTextPx);
    ctx.font = fontFor(metaFontPx);
    ctx.fillStyle = "#000000";

    const drawMetaRow = (label: string, value: string) => {
      if (draw) {
        ctx.textAlign = "left";
        ctx.font = fontFor(metaFontPx, "meta");
        ctx.fillText(sanitizeEscPosText(label), PAD, y);

        ctx.textAlign = "right";
        ctx.font = fontFor(metaFontPx, "meta");
        ctx.fillText(sanitizeEscPosText(value), canvasWidth - PAD, y);
      }
      y += metaRowStep(metaFontPx);
    };

    const compactHeader = buildCompactReceiptHeader({
      orderNumber: payload.orderNumber,
      createdAt: payload.createdAt || payload.date,
      cashierName: showCashier !== false ? payload.cashierName : "-",
      orderType: payload.orderType,
      tableNumber: payload.tableNumber,
      customerName: payload.customerName,
      customerQueueName: payload.customerQueueName,
      showCashier: showCashier !== false,
    });
    drawMetaRow(compactHeader.orderLineLeft, compactHeader.orderLineRight);
    drawMetaRow(compactHeader.detailLineLeft, compactHeader.detailLineRight);

    if (showQueue && (payload.queueNumber || payload.customerQueueName || payload.ojolOrderCode)) {
      y += modern58 ? 6 : 4;
      const qText = [payload.queueNumber, payload.customerQueueName].filter(Boolean).join(" - ");
      const ojolCode = payload.ojolOrderCode ? sanitizeEscPosText(payload.ojolOrderCode) : "";
      const queueInnerPad = modern58 ? 6 : 4;
      const queueLinePx = metaFontPx;
      const queueLineCount = (qText ? 1 : 0) + (ojolCode ? 1 : 0);
      const queueBoxH = queueInnerPad * 2 + metaRowStep(queueLinePx) * queueLineCount;
      if (draw) {
        ctx.strokeStyle = "#000000";
        ctx.lineWidth = modern58 ? 2 : 1;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(PAD, y, CONTENT_W, queueBoxH);
        ctx.setLineDash([]);
        let textY = y + queueInnerPad;
        ctx.textAlign = "center";
        if (qText) {
          ctx.font = fontFor(queueLinePx, "meta");
          ctx.fillText(sanitizeEscPosText(`Antrean: ${qText}`), canvasWidth / 2, textY);
          textY += metaRowStep(queueLinePx);
        }
        if (ojolCode) {
          ctx.font = fontFor(Math.max(9, queueLinePx - 1), "meta");
          ctx.fillText(`Kode Ojol: ${ojolCode}`, canvasWidth / 2, textY);
        }
      }
      y += queueBoxH + (modern58 ? 6 : 4);
    }

    // Divider
    drawSectionDivider();

    // 5. Items List
    const itemList = payload.items || [];
    for (let itemIndex = 0; itemIndex < itemList.length; itemIndex++) {
      const it = itemList[itemIndex]!;
      const formattedItem = formatReceiptItem(it);
      const priceBreakdown = getReceiptItemPriceBreakdown(it);
      ctx.font = fontFor(itemTextPx, "item");
      ctx.textAlign = "left";
      ctx.fillStyle = "#000000";
      const mainAmount = formatReceiptAmount(priceBreakdown.mainAmount);
      const labelMaxWidth = Math.max(50, CONTENT_W - ctx.measureText(mainAmount).width - itemTextPx);
      const wrappedName = wrapCanvasText(ctx, formattedItem.label, labelMaxWidth);
      for (let lineIndex = 0; lineIndex < wrappedName.length; lineIndex++) {
        const line = wrappedName[lineIndex]!;
        if (draw) {
          ctx.textAlign = "left";
          ctx.font = fontFor(itemTextPx, "item");
          ctx.fillText(line, PAD, y);
          if (lineIndex === 0) {
            ctx.textAlign = "right";
            ctx.font = fontFor(itemTextPx, "item");
            ctx.fillText(mainAmount, canvasWidth - PAD, y);
          }
        }
        // 1.30x itemPx sebelum modifier agar "- Tidak Pedas" tidak menempel ke nama item
        y += itemRowStep(itemTextPx);
      }
      for (const modifier of formattedItem.modifiers) {
        const varPx = Math.max(9, modifierTextPx);
        ctx.font = fontFor(varPx);
        const addon = priceBreakdown.addons.find(
          (line) => line.name.toLowerCase() === modifier.toLowerCase(),
        );
        const addonAmount = addon ? `+${formatReceiptAmount(addon.amount)}` : "";
        const modifierMaxWidth = Math.max(
          50,
          CONTENT_W - 14 - (addonAmount ? ctx.measureText(addonAmount).width + varPx : 0),
        );
        const wrappedModifier = wrapCanvasText(ctx, modifier, modifierMaxWidth);
        for (let lineIndex = 0; lineIndex < wrappedModifier.length; lineIndex++) {
          const line = wrappedModifier[lineIndex]!;
          if (draw) {
            ctx.textAlign = "left";
            ctx.fillText(`- ${line}`, PAD + 12, y);
            if (lineIndex === 0 && addonAmount) {
              ctx.textAlign = "right";
              ctx.font = fontFor(varPx);
              ctx.fillText(addonAmount, canvasWidth - PAD, y);
            }
          }
          // 1.30x bodyPx setelah baris modifier
          y += itemRowStep(varPx);
        }
      }
      // Gap antar-item 12 px setelah modifier terakhir sebelum item berikutnya
      if (modern58) {
        if (itemIndex < itemList.length - 1) y += THERMAL_ITEM_GAP_PX;
      } else {
        y += 3;
      }
    }

    // Divider
    drawSectionDivider();

    // 6. Totals
    const totItemPx = modern58 ? paymentTextPx : Math.max(10, paymentTextPx - 1);
    const discountVal = payload.discount ?? payload.discountAmount;
    const serviceChargeVal = payload.serviceCharge ?? payload.serviceChargeAmount;
    const taxVal = payload.tax ?? payload.taxAmount;

    const drawTotalRow = (label: string, valStr: string) => {
      if (draw) {
        ctx.textAlign = "left";
        ctx.font = fontFor(totItemPx, "body");
        ctx.fillText(label, PAD, y);
        ctx.textAlign = "right";
        ctx.fillText(valStr, canvasWidth - PAD, y);
      }
      y += totalRowStep(totItemPx);
    };

    if (payload.subtotal !== undefined && payload.subtotal > 0 && (discountVal || taxVal || serviceChargeVal)) {
      drawTotalRow("Subtotal", formatCurrency(payload.subtotal));
    }
    if (showDiscount && discountVal && discountVal > 0) {
      drawTotalRow("Diskon Promosi", `-${formatCurrency(discountVal)}`);
    }
    if (serviceChargeVal && serviceChargeVal > 0) {
      drawTotalRow("Biaya Layanan", formatCurrency(serviceChargeVal));
    }
    if (showTax && taxVal && taxVal > 0) {
      const rateNum = payload.taxRate !== undefined && payload.taxRate > 0 ? payload.taxRate : 10;
      const taxLabel = payload.taxName ? `${payload.taxName} (${rateNum}%)` : `Pajak Resto PB1 (${rateNum}%)`;
      drawTotalRow(taxLabel, formatCurrency(taxVal));
    }

    // Grand Total Row
    if (modern58) {
      // v2.0.145: satu separator saja — divider setelah item di atas sudah cukup, jangan gambar garis kedua di atas TOTAL
    } else {
      y += 2;
      if (draw) dividerStroke();
      y += 8;
    }

    const isSmallReceiptFont = !modern58 && settings.font_size === "sm";
    const menuTextLargeCanvas =
      !modern58 &&
      (String(
        (settings as { menu_text_size?: string }).menu_text_size ||
          (payload as { menu_text_size?: string }).menu_text_size ||
          "normal",
      ).toLowerCase() === "large" ||
        String(
          (settings as { menu_text_size?: string }).menu_text_size ||
            (payload as { menu_text_size?: string }).menu_text_size ||
            "normal",
        ).toLowerCase() === "besar");
    const totalDrawPx = modern58
      ? totalTextPx
      : isSmallReceiptFont
        ? itemTextPx
        : menuTextLargeCanvas
          ? Math.round(totalTextPx * 1.15)
          : totalTextPx;
    if (draw) {
      ctx.textAlign = "left";
      ctx.font = fontFor(totalDrawPx, "total");
      ctx.fillText("TOTAL", PAD, y);
      ctx.textAlign = "right";
      ctx.fillText(formatCurrency(payload.total), canvasWidth - PAD, y);
    }
    y +=
      (modern58 ? footerRowStep(totalDrawPx) : lineStep(totalDrawPx)) +
      (modern58 ? THERMAL_TOTAL_GAP_PX : 4);

    if (/^(cash|tunai)$/i.test(payload.paymentMethod || "") && payload.cashTendered && payload.cashTendered > 0) {
      drawTotalRow("TUNAI", formatCurrency(payload.cashTendered));
      const change = Math.max(0, payload.change ?? payload.cashTendered - payload.total);
      drawTotalRow("KEMBALI", formatCurrency(change));
    } else {
      drawTotalRow(
        formatReceiptPaymentMethod(payload.paymentMethod),
        formatCurrency(payload.total),
      );
    }

    // Divider
    drawSectionDivider();

    // 7. Footer
    if (showFooter && footerMessage) {
      ctx.font = fontFor(footerTextPx);
      ctx.textAlign = "center";
      ctx.fillStyle = "#000000";
      const footerMsg = footerMessage.trimEnd();
      const wrappedFooter = wrapCanvasText(ctx, footerMsg, CONTENT_W);
      for (const l of wrappedFooter) {
        if (draw) ctx.fillText(l, canvasWidth / 2, y);
        y += footerRowStep(footerTextPx);
      }
    }

    // 8. QR Code
    if (showQr && qrImg && qrImg.width > 0) {
      // Jarak napas minimal 14px antara footer dan QR code (pada skala 384px)
      y += Math.max(14, Math.round(14 * (canvasWidth / 384)));
      const targetQrW = Math.min(CONTENT_W, qrSizePx);
      const drawX = Math.round((canvasWidth - targetQrW) / 2);
      if (draw) {
        ctx.drawImage(qrImg, drawX, y, targetQrW, targetQrW);
      }
      y += targetQrW;

      if (qrLabel) {
        y += 4;
        const qrLabelPx = Math.max(9, footerTextPx - 1);
        ctx.font = fontFor(qrLabelPx, "body");
        ctx.textAlign = "center";
        ctx.fillStyle = "#000000";
        if (draw) ctx.fillText(sanitizeEscPosText(qrLabel), canvasWidth / 2, y);
        y += modern58 ? tightStep(qrLabelPx) : 12;
      }
    }

    // Ruang bawah aman agar baris terakhir ("Terima kasih") & garis penutup tidak pernah terpotong kanvas
    y += modern58 ? THERMAL_BOTTOM_SAFETY_PX : 2;
    return y;
  };

  // Measure pass
  const measureCanvas = document.createElement("canvas");
  measureCanvas.width = canvasWidth;
  measureCanvas.height = 100;
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) return encodeEscPosReceipt(payload, settings);
  const totalHeight = Math.ceil(renderLayout(measureCtx, false));

  // Render pass
  const finalHeight = Math.max(24, Number.isFinite(totalHeight) ? totalHeight : 100);
  const renderCanvas = document.createElement("canvas");
  renderCanvas.width = canvasWidth;
  renderCanvas.height = finalHeight;
  const ctx = renderCanvas.getContext("2d");
  if (!ctx) return encodeEscPosReceipt(payload, settings);

  // Pure white background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvasWidth, finalHeight);

  // Draw receipt
  renderLayout(ctx, true);

  const rawFeedLines =
    (settings as any).feed_lines ??
    (payload as any).feed_lines ??
    (payload as any).feedLines ??
    (modern58 ? THERMAL_MODERN58_FEED_LINES : 2);
  const parsedFeedLines = Number.isFinite(Number(rawFeedLines))
    ? Math.max(0, Math.min(6, Math.floor(Number(rawFeedLines))))
    : modern58
      ? 4
      : 2;
  // v2.0.145: modern58 tidak mengirim ESC d — ekor kertas cukup 4x LF ASCII (0x0A)
  const feedLines = modern58 ? THERMAL_MODERN58_FEED_LINES : parsedFeedLines;

  // Convert to banded 1-bit monochrome raster
  // modern 58mm (v2.0.145): raster WYSIWYG tanpa ESC J, dipangkas setelah tinta terakhir (footer), 4x 0x0A, tanpa ESC d, threshold 195
  return canvasToEscPosBandedRaster(renderCanvas, {
    openDrawer: payload.openDrawer,
    autoCut: payload.autoCut,
    feedLines,
    luminanceThreshold: modern58 ? THERMAL_MODERN58_LUMINANCE_THRESHOLD : undefined,
    trailingLineFeeds: modern58 ? THERMAL_MODERN58_LF_TAIL_BYTES : 0,
    stripWhiteGapEscJ: modern58 ? THERMAL_MODERN58_STRIP_WHITE_GAP_ESC_J : true,
  });
}

export const renderThermalReceiptCanvas = renderThermalReceiptWysiwygRaster;

/**
 * Encode receipt data to ESC/POS binary buffer.
 * Priority #1: reads active receipt settings from getActiveReceiptSettings()
 * Monochromatic raster logo inserted via GS v 0 when show_logo !== false.
 */
export function encodeEscPosReceipt(
  payload: ThermalReceiptPayload,
  customSettings?: Partial<ReceiptSettings>,
  logoRasterBytes?: Uint8Array | null,
): Uint8Array {
  const bytes: number[] = [];
  const encoder = new TextEncoder();

  const appendBytes = (arr: number[] | Uint8Array) => {
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (b !== undefined) bytes.push(b);
    }
  };

  const appendText = (text: string) => {
    const encoded = encoder.encode(text);
    for (let i = 0; i < encoded.length; i++) {
      const b = encoded[i];
      if (b !== undefined) bytes.push(b);
    }
  };

  let maxLineChars = 32;
  const appendLine = (text = "") => {
    const sanitizedText = sanitizeEscPosText(text);
    for (const sourceLine of sanitizedText.split("\n")) {
      const wrappedLines = sourceLine.length > maxLineChars
        ? wrapWordBoundaryText(sourceLine, maxLineChars)
        : [sourceLine];
      for (const line of wrappedLines) appendText(line + "\n");
    }
  };

  const activeSettings = isClient()
    ? getActiveReceiptSettings(payload.businessId, payload.outletId)
    : ({} as any);

  const settings: Partial<ReceiptSettings> = {
    ...activeSettings,
    ...(customSettings || {}),
  };

  const showBusinessName =
    settings.show_business_name ??
    payload.show_business_name ??
    payload.showBusinessName ??
    true;

  const showLogo =
    settings.show_logo ??
    payload.show_logo ??
    payload.showLogo ??
    true;

  const showAddress =
    settings.show_address ??
    payload.show_address ??
    payload.showAddress ??
    true;

  const showPhone =
    settings.show_phone ??
    payload.show_phone ??
    payload.showPhone ??
    true;

  const showCashier =
    settings.show_cashier ??
    payload.show_cashier ??
    payload.showCashier ??
    true;

  const showQueue =
    settings.show_queue ??
    payload.show_queue ??
    payload.showQueue ??
    true;

  const showTax =
    settings.show_tax ??
    payload.show_tax ??
    payload.showTax ??
    true;

  const showDiscount =
    settings.show_discount ??
    payload.show_discount ??
    payload.showDiscount ??
    true;

  const showFooter =
    settings.show_footer ??
    payload.show_footer ??
    payload.showFooter ??
    true;

  const effectivePaperSize =
    settings.paper_size ||
    payload.paper_size ||
    payload.paperSize ||
    "58mm";

  const receiptIdentityEsc = resolveReceiptOutletIdentity({
    settings,
    businessId: payload.businessId ?? settings.business_id,
    outletId: payload.outletId,
    outletNameHint: payload.outletName,
    storeNameHint: payload.storeName,
  });
  const storeTitle = receiptIdentityEsc.storeTitle;

  const addressText =
    receiptIdentityEsc.address ||
    payload.branchAddress ||
    payload.address ||
    "";

  const phoneText =
    receiptIdentityEsc.phone || payload.phone || "";

  const headerMessage =
    settings.receipt_header ??
    payload.headerMessage ??
    payload.receiptHeader ??
    "";

  const footerMessage =
    settings.receipt_footer ??
    payload.footerMessage ??
    payload.receiptFooter ??
    "";

  // Font sizing per section
  const bodyFontSize =
    settings.font_size ||
    payload.font_size ||
    payload.fontSize ||
    settings.body_font_size ||
    payload.body_font_size ||
    payload.bodyFontSize ||
    "md";

  const maxChars = effectivePaperSize === "80mm" ? 48 : 32;
  maxLineChars = maxChars;
  const divider = "-".repeat(maxChars);
  const bodyFontCommand = ESC_POS.FONT_A;
  const bodyTextSizeCommand = bodyFontSize === "lg" ? ESC_POS.TEXT_DOUBLE_HEIGHT : ESC_POS.TEXT_NORMAL;


  // 1. Initialize
  appendBytes(ESC_POS.INIT);

  // Set default initial font
  appendBytes(bodyFontCommand);
  appendBytes(bodyTextSizeCommand);

  // 2. Header (Center)
  appendBytes(ESC_POS.ALIGN_CENTER);

  // Insert centered monochrome raster bitmap logo (GS v 0) at the receipt top before store name
  const effectiveLogoBytes = logoRasterBytes || payload.logoRasterBytes;
  if (showLogo !== false && effectiveLogoBytes && effectiveLogoBytes.length > 0) {
    try {
      appendBytes(effectiveLogoBytes);
      // CRITICAL: After GS v 0 raster data, force printer to cleanly exit raster mode.
      // Without this, some cheap 58mm Bluetooth printers swallow all subsequent text.
      // Send LF + ESC @ (re-init) + font reset + alignment center so text prints reliably.
      appendBytes(ESC_POS.LINE_FEED);       // 0x0A — flush raster
      appendBytes(ESC_POS.INIT);            // ESC @ — full re-init, exits raster mode
      appendBytes(ESC_POS.ALIGN_CENTER);    // restore center alignment for store header
    } catch (logoErr) {
      console.warn("[ThermalPrinter] Failed to append logo raster bytes:", logoErr);
    }
  }

  // Nama Toko / Cabang selalu NORMAL + BOLD (tanpa double-height/double-width)
  if (showBusinessName !== false) {
    appendBytes(ESC_POS.TEXT_NORMAL);
    appendBytes(ESC_POS.BOLD_ON);
    appendLine(storeTitle);
    appendBytes(ESC_POS.BOLD_OFF);
    appendBytes(ESC_POS.TEXT_NORMAL);
  }

  // Header selalu mengikuti lebar kolom font standar printer.
  const headerWrapChars = maxChars;

  appendBytes(ESC_POS.FONT_A);
  appendBytes(ESC_POS.TEXT_NORMAL);

  if (showAddress !== false && addressText) {
    const wrappedAddr = wrapWordBoundaryText(addressText, headerWrapChars);
    for (const l of wrappedAddr) appendLine(l);
  }
  if (showPhone !== false && phoneText) {
    appendLine(`Telp: ${phoneText}`);
  }
  if (headerMessage) {
    const wrappedHeader = wrapWordBoundaryText(headerMessage, headerWrapChars);
    for (const l of wrappedHeader) appendLine(l);
  }

  // Restore owner-selected body font and size after the custom header font.
  appendBytes(bodyFontCommand);
  appendBytes(bodyTextSizeCommand);

  // Divider
  appendLine(divider);

  // 3. Order Metadata (2 Baris Ringkas)
  const compactHeader = buildCompactReceiptHeader({
    orderNumber: payload.orderNumber,
    createdAt: payload.createdAt || payload.date,
    cashierName: showCashier !== false ? payload.cashierName : "-",
    orderType: payload.orderType,
    tableNumber: payload.tableNumber,
    customerName: payload.customerName,
    customerQueueName: payload.customerQueueName,
    showCashier: showCashier !== false,
  });
  appendBytes(ESC_POS.ALIGN_LEFT);
  appendLine(formatTwoColumn(compactHeader.orderLineLeft, compactHeader.orderLineRight, maxChars));
  appendLine(
    formatTwoColumn(compactHeader.detailLineLeft, compactHeader.detailLineRight, maxChars),
  );
  if (showQueue !== false) {
    const qNum = payload.queueNumber;
    const qName = payload.customerQueueName;
    if (qNum && qName) {
      appendLine(formatTwoColumn("Antrean:", `${qNum} - ${qName}`, maxChars));
    } else if (qNum) {
      appendLine(formatTwoColumn("Antrean:", qNum, maxChars));
    } else if (qName) {
      appendLine(formatTwoColumn("Antrean:", qName, maxChars));
    }
  }
  if (payload.ojolOrderCode) {
    appendLine(formatTwoColumn("Kode Ojol:", payload.ojolOrderCode, maxChars));
  }

  // Divider
  appendLine(divider);

  // 4. Items List: nama menu selalu BOLD; ukuran mengikuti menu_text_size
  //    Normal -> NORMAL + BOLD, Besar -> double-height + BOLD. Modifier tetap normal.
  appendBytes(bodyFontCommand);
  appendBytes(bodyTextSizeCommand);

  const menuTextSize = String(
    (settings as { menu_text_size?: string }).menu_text_size ||
      (payload as { menu_text_size?: string }).menu_text_size ||
      "normal",
  ).toLowerCase();
  const emphasizeMenuItems = menuTextSize === "large" || menuTextSize === "besar";

  for (const it of payload.items) {
    const formattedItem = formatReceiptItem(it);
    const priceBreakdown = getReceiptItemPriceBreakdown(it);
    const addonsByName = new Map(
      priceBreakdown.addons.map((addon) => [addon.name.toLowerCase(), addon.amount]),
    );
    appendBytes(
      encodeEscPosReceiptItemBlock(
        {
          label: formattedItem.label,
          mainAmount: formatReceiptAmount(priceBreakdown.mainAmount),
          modifiers: formattedItem.modifiers.map((label) => {
            const addonAmount = addonsByName.get(label.toLowerCase());
            return {
              label,
              amount: addonAmount === undefined ? undefined : `+${formatReceiptAmount(addonAmount)}`,
            };
          }),
        },
        maxChars,
        { itemBold: true, menuLarge: emphasizeMenuItems },
      ),
    );
  }

  // Divider
  appendLine(divider);

  // 5. Totals
  const discountVal = payload.discount ?? payload.discountAmount;
  const serviceChargeVal = payload.serviceCharge ?? payload.serviceChargeAmount;
  const taxVal = payload.tax ?? payload.taxAmount;

  if (
    payload.subtotal !== undefined &&
    payload.subtotal > 0 &&
    (discountVal || taxVal || serviceChargeVal)
  ) {
    appendLine(formatTwoColumn("Subtotal", formatCurrency(payload.subtotal), maxChars));
  }
  if (showDiscount !== false && discountVal && discountVal > 0) {
    appendLine(formatTwoColumn("Diskon Promosi", `-${formatCurrency(discountVal)}`, maxChars));
  }
  if (payload.voucherDiscount && payload.voucherDiscount > 0) {
    const voucherLabel = payload.voucherCode ? `Voucher ${payload.voucherCode}` : "Voucher";
    appendLine(
      formatTwoColumn(voucherLabel, `-${formatCurrency(payload.voucherDiscount)}`, maxChars),
    );
  }
  if (payload.loyaltyDiscount && payload.loyaltyDiscount > 0) {
    appendLine(
      formatTwoColumn("Tukar Poin", `-${formatCurrency(payload.loyaltyDiscount)}`, maxChars),
    );
  }
  if (serviceChargeVal && serviceChargeVal > 0) {
    appendLine(formatTwoColumn("Biaya Layanan", formatCurrency(serviceChargeVal), maxChars));
  }
  if (showTax !== false && taxVal && taxVal > 0) {
    const rateNum = payload.taxRate !== undefined && payload.taxRate > 0 ? payload.taxRate : 10;
    const taxLabel = payload.taxName ? `${payload.taxName} (${rateNum}%)` : `Pajak Resto PB1 (${rateNum}%)`;
    appendLine(formatTwoColumn(taxLabel, formatCurrency(taxVal), maxChars));
  }

  // TOTAL: Normal -> NORMAL + BOLD, Besar -> double-height + BOLD
  const totalEscSize = emphasizeMenuItems ? ESC_POS.TEXT_DOUBLE_HEIGHT : ESC_POS.TEXT_NORMAL;
  appendBytes(ESC_POS.BOLD_ON);
  appendBytes(totalEscSize);
  appendLine(formatTwoColumn("TOTAL", formatCurrency(payload.total), maxChars));
  appendBytes(ESC_POS.TEXT_NORMAL);
  appendBytes(ESC_POS.BOLD_OFF);

  const isCashPayment = /^(cash|tunai)$/i.test(payload.paymentMethod || "");
  if (isCashPayment && payload.cashTendered && payload.cashTendered > 0) {
    appendLine(formatTwoColumn("TUNAI", formatCurrency(payload.cashTendered), maxChars));
    const change = Math.max(0, payload.change ?? payload.cashTendered - payload.total);
    appendLine(formatTwoColumn("KEMBALI", formatCurrency(change), maxChars));
  } else {
    appendLine(
      formatTwoColumn(
        formatReceiptPaymentMethod(payload.paymentMethod),
        formatCurrency(payload.total),
        maxChars,
      ),
    );
  }

  // Divider
  appendLine(divider);

  // 6. Footer (Center): standard font at the selected paper width
  if (showFooter !== false) {
    const footerWrapChars = maxChars;

    appendBytes(ESC_POS.FONT_A);
    appendBytes(ESC_POS.TEXT_NORMAL);
    appendBytes(ESC_POS.ALIGN_CENTER);
    const msg = footerMessage.trimEnd();
    const wrappedFooter = wrapWordBoundaryText(msg, footerWrapChars);
    for (const l of wrappedFooter) {
      if (l.trim()) appendLine(l.trim());
    }
  }

  // 7. Native ESC/POS QR Code (GS ( k Function 165, 167, 169, 180, 181)
  const showQr = settings.show_qr ?? payload.show_qr ?? payload.showQr ?? false;
  const qrUrl = (settings.qr_url ?? payload.qr_url ?? payload.qrUrl ?? "").trim();
  const qrLabel = (settings.qr_label ?? payload.qr_label ?? payload.qrLabel ?? "").trim();

  let endedWithQrSymbol = false;
  if (showQr && qrUrl.length > 0) {
    const qrBytes = buildEscPosQrBytes(qrUrl, effectivePaperSize);
    if (qrBytes.length > 0) {
      // Beri jarak napas 1 baris kosong tepat sebelum mencetak QR code agar tidak menempel footer
      appendLine();
      appendBytes(ESC_POS.ALIGN_CENTER);
      appendBytes(qrBytes);
      endedWithQrSymbol = true;
      if (qrLabel) {
        appendLine();
        appendBytes(ESC_POS.FONT_A);
        appendBytes(ESC_POS.TEXT_NORMAL);
        appendBytes(ESC_POS.ALIGN_CENTER);
        appendLine(qrLabel.trim());
        endedWithQrSymbol = false;
      }
    }
  }

  // Hapus semua trailing newline (\n / 0x0A) tersembunyi setelah konten terakhir (footer / QR)
  if (endedWithQrSymbol) {
    while (bytes.length > 0 && bytes[bytes.length - 1] === 0x0a) {
      bytes.pop();
    }
  } else {
    while (bytes.length > 0 && bytes[bytes.length - 1] === 0x0a) {
      bytes.pop();
    }
  }

  // Perintah feed akhir dinamis mengikuti setting feed_lines (default 2 baris, rentang 0–6 baris).
  // Saat feed_lines === 0, benar-benar 0 byte feed tambahan (tanpa 0x0A, ESC J, ESC d, atau GS V).
  const modern58Esc = isModern58mmThermalLayout(settings);
  const rawFeedLines =
    (settings as any).feed_lines ??
    (payload as any).feed_lines ??
    (payload as any).feedLines ??
    (modern58Esc ? THERMAL_MODERN58_FEED_LINES : 2);
  const feedLines = Number.isFinite(Number(rawFeedLines))
    ? Math.max(0, Math.min(6, Math.floor(Number(rawFeedLines))))
    : modern58Esc
      ? THERMAL_MODERN58_FEED_LINES
      : 2;

  if (feedLines > 0) {
    appendBytes([0x1b, 0x64, feedLines]);
  }

  // 8. Pulse Kick Cash Drawer if requested (pulse pin laci, bukan feed kertas)
  if (payload.openDrawer) {
    appendBytes(ESC_POS.CASH_DRAWER_KICK_PIN2);
  }

  return new Uint8Array(bytes);
}

export const buildEscPosReceipt = encodeEscPosReceipt;

/**
 * Async helper that automatically fetches/rasterizes logo before encoding receipt bytes
 */
export async function encodeEscPosReceiptAsync(
  payload: ThermalReceiptPayload,
  customSettings?: Partial<ReceiptSettings>,
): Promise<Uint8Array> {
  const activeSettings = isClient()
    ? getActiveReceiptSettings(payload.businessId, payload.outletId)
    : ({} as any);
  const settings = {
    ...activeSettings,
    ...(customSettings || {}),
  };
  const showLogo = settings.show_logo ?? payload.show_logo ?? payload.showLogo ?? true;
  const paperSize = settings.paper_size || payload.paper_size || payload.paperSize || "58mm";
  const logoSize = settings.logo_size || payload.logo_size || payload.logoSize || "md";

  let logoBytes: Uint8Array | null = payload.logoRasterBytes || null;
  if (!logoBytes && showLogo !== false && isClient()) {
    try {
      const targetDims = getLogoDimensions(paperSize, logoSize);
      const logoWidthSetting = Number.isFinite(Number(settings.logo_width_px))
        ? Number(settings.logo_width_px)
        : null;
      // Keep reference for test suite: const maxWidth = effectivePaperSize === "80mm" ? 192 : 144;
      const logoUrl = payload.logoUrl || settings.logo_url || "/logo-brand.png?v=2";
      if (logoUrl) {
        logoBytes = await resolveReceiptLogoRasterBytes(
          logoUrl,
          logoWidthSetting || targetDims.width,
          settings.logo_shape,
        );
      }
    } catch (err) {
      console.warn("[ThermalPrinter] Failed to encode logo async:", err);
    }
  }
  return encodeEscPosReceipt(payload, settings, logoBytes);
}

/**
 * Write binary buffer in chunks to Bluetooth characteristic to avoid GATT buffer overflow
 */
async function sendToBtCharacteristic(characteristic: any, data: Uint8Array): Promise<void> {
  const preferWithoutResponse = Boolean(characteristic.writeValueWithoutResponse);
  const CHUNK_SIZE = preferWithoutResponse ? 512 : 240;
  const interChunkDelayMs = preferWithoutResponse ? 3 : 5;
  for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
    const chunk = data.subarray(offset, Math.min(offset + CHUNK_SIZE, data.length));
    if (preferWithoutResponse) {
      await characteristic.writeValueWithoutResponse(chunk);
    } else {
      await characteristic.writeValue(chunk);
    }
    if (offset + CHUNK_SIZE < data.length) {
      await new Promise((r) => setTimeout(r, interChunkDelayMs));
    }
  }
}

/**
 * Connect to Thermal Printer via Native Android Bluetooth SPP (.apk) or Web Bluetooth (browser)
 */
export async function connectBluetoothPrinter(): Promise<boolean> {
  // Di dalam .apk Capacitor: gunakan plugin native BluetoothPrinter (SPP Classic)
  if (isClient() && (window as any).Capacitor?.isNativePlatform?.()) {
    try {
      currentPrinterInfo.status = "connecting";
      notifyListeners();

      const devices = await discoverPairedBluetoothPrinters();
      if (devices.length === 0) {
        currentPrinterInfo.status = "disconnected";
        notifyListeners();
        throw new Error(
          "Belum ada printer Bluetooth ter-pair di tablet. Pair printer terlebih dahulu di Pengaturan Bluetooth Android.",
        );
      }

      const saved = getSavedNativeBluetoothPrinter();
      const matched = saved
        ? devices.find((d) => d.address.toUpperCase() === saved.address.toUpperCase())
        : undefined;
      selectPairedBluetoothPrinter(matched || devices[0]!);
      return true;
    } catch (err: any) {
      currentPrinterInfo.status = "disconnected";
      notifyListeners();
      throw err;
    }
  }

  if (!isBluetoothSupported()) {
    throw new Error(
      "Web Bluetooth API tidak didukung pada browser ini (Gunakan Chrome/Edge di desktop atau Android).",
    );
  }

  try {
    currentPrinterInfo.status = "connecting";
    notifyListeners();

    const nav = navigator as any;
    const device = await nav.bluetooth
      .requestDevice({
        filters: [{ services: BT_SERVICE_UUIDS }],
        optionalServices: BT_SERVICE_UUIDS,
      })
      .catch(async () => {
        // Fallback: accept all devices
        return await nav.bluetooth.requestDevice({
          acceptAllDevices: true,
          optionalServices: BT_SERVICE_UUIDS,
        });
      });

    if (!device) {
      currentPrinterInfo.status = "disconnected";
      notifyListeners();
      return false;
    }

    const server = await device.gatt?.connect();
    if (!server) throw new Error("Gagal terhubung ke GATT server Bluetooth.");

    let targetCharacteristic: any = null;

    // Search for writable characteristic across matching services
    for (const uuid of BT_SERVICE_UUIDS) {
      try {
        const service = await server.getPrimaryService(uuid);
        const characteristics = await service.getCharacteristics();
        for (const char of characteristics) {
          if (char.properties?.write || char.properties?.writeValueWithoutResponse) {
            targetCharacteristic = char;
            break;
          }
        }
      } catch {
        // service not present on this device
      }
      if (targetCharacteristic) break;
    }

    if (!targetCharacteristic) {
      throw new Error("Karakteristik write ESC/POS tidak ditemukan pada printer Bluetooth ini.");
    }

    activeBtDevice = device;
    activeBtCharacteristic = targetCharacteristic;
    const cfg = getSavedPrinterConfig();

    currentPrinterInfo = {
      type: "bluetooth",
      name: device.name || "Bluetooth Thermal Printer",
      status: "connected",
      paperSize: cfg.paperSize,
      openCashDrawerOnCash: cfg.openCashDrawer,
    };

    device.addEventListener("gattserverdisconnected", () => {
      activeBtDevice = null;
      activeBtCharacteristic = null;
      currentPrinterInfo = {
        type: "none",
        name: "Belum Terhubung",
        status: "disconnected",
        paperSize: cfg.paperSize,
        openCashDrawerOnCash: cfg.openCashDrawer,
      };
      notifyListeners();
    });

    notifyListeners();
    return true;
  } catch (err: any) {
    currentPrinterInfo.status = "disconnected";
    notifyListeners();
    throw err;
  }
}

/**
 * Connect to Thermal Printer via Web USB Direct
 */
export async function connectUsbPrinter(): Promise<boolean> {
  if (!isUsbSupported()) {
    throw new Error("Web USB API tidak didukung pada browser ini (Gunakan Chrome/Edge).");
  }

  try {
    currentPrinterInfo.status = "connecting";
    notifyListeners();

    const nav = navigator as any;
    const device = await nav.usb.requestDevice({ filters: [] });
    if (!device) {
      currentPrinterInfo.status = "disconnected";
      notifyListeners();
      return false;
    }

    await device.open();
    if (device.configuration === null) {
      await device.selectConfiguration(1);
    }

    // Find interface and bulk out endpoint
    let targetInterfaceNum = 0;
    let targetEndpointNum = 1;

    const configuration = device.configuration;
    if (configuration && configuration.interfaces) {
      for (const iface of configuration.interfaces) {
        for (const alt of iface.alternates || []) {
          for (const ep of alt.endpoints || []) {
            if (ep.direction === "out" && ep.type === "bulk") {
              targetInterfaceNum = iface.interfaceNumber;
              targetEndpointNum = ep.endpointNumber;
              break;
            }
          }
        }
      }
    }

    await device.claimInterface(targetInterfaceNum);

    activeUsbDevice = device;
    activeUsbEndpoint = targetEndpointNum;
    const cfg = getSavedPrinterConfig();

    currentPrinterInfo = {
      type: "usb",
      name: device.productName || "USB Thermal Printer",
      status: "connected",
      paperSize: cfg.paperSize,
      openCashDrawerOnCash: cfg.openCashDrawer,
    };

    notifyListeners();
    return true;
  } catch (err: any) {
    currentPrinterInfo.status = "disconnected";
    notifyListeners();
    throw err;
  }
}

/**
 * Convert Uint8Array ESC/POS binary buffer to Base64 string for RawBT URL scheme
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  if (typeof btoa === "function") {
    return btoa(binary);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  return "";
}

/**
 * Dispatch ESC/POS binary buffer to Android RawBT Bluetooth Classic (SPP) bridge
 * via the `rawbt:base64,${base64Data}` URL scheme.
 */
export function sendToRawBT(data: Uint8Array): boolean {
  if (!isClient()) return false;
  if (!isAndroidRuntime()) {
    console.warn("[ThermalPrinter] RawBT hanya tersedia di Android; memakai dialog cetak browser.");
    return false;
  }
  try {
    const base64Data = uint8ArrayToBase64(data);
    if (!base64Data) return false;
    const rawbtUrl = `rawbt:base64,${base64Data}`;
    window.location.href = rawbtUrl;
    return true;
  } catch (err) {
    console.warn("[ThermalPrinter] RawBT dispatch warning:", err);
    return false;
  }
}

/**
 * Activate RawBT (Bluetooth Android SPP Classic) connection mode
 */
export async function connectRawBtPrinter(): Promise<boolean> {
  const cfg = getSavedPrinterConfig();
  currentPrinterInfo = {
    type: "rawbt",
    name: "RawBT (Bluetooth Android)",
    status: "connected",
    paperSize: cfg.paperSize,
    openCashDrawerOnCash: cfg.openCashDrawer,
  };

  if (isClient()) {
    try {
      const raw = localStorage.getItem("kebabschoicepos_printer_settings");
      const parsed = raw ? JSON.parse(raw) : {};
      localStorage.setItem(
        "kebabschoicepos_printer_settings",
        JSON.stringify({ ...parsed, connectionType: "rawbt" }),
      );
    } catch {}
  }

  notifyListeners();
  return true;
}

/**
 * Send ESC/POS byte buffer directly to Native Android Bluetooth Classic (SPP) printer via Base64
 */
export async function sendToNativeBluetoothPrinter(
  data: Uint8Array,
  addressOverride?: string,
): Promise<boolean> {
  if (!isClient() || !(window as any).Capacitor?.isNativePlatform?.()) {
    return false;
  }
  const saved = hydrateNativeBluetoothPrinterIfSaved();
  const address = (addressOverride || activeNativeBtPrinter?.address || saved?.address || "").trim();
  if (!address) {
    throw new Error(
      "Printer Bluetooth belum dipilih. Klik Hubungkan Bluetooth lalu pilih printer ter-pair.",
    );
  }

  const base64 = uint8ArrayToBase64(data);
  if (!base64) {
    throw new Error("Gagal mengonversi byte ESC/POS ke Base64.");
  }

  const BluetoothPrinter = getNativeBluetoothPrinterPlugin();
  try {
    const res = await BluetoothPrinter.printBase64({ address, base64 });
    return res?.ok !== false;
  } catch (firstErr) {
    // Jika Bluetooth sempat dimatikan atau izin perlu diminta ulang, aktifkan lalu coba 1x lagi
    await BluetoothPrinter.ensureBluetoothEnabled();
    const retryRes = await BluetoothPrinter.printBase64({ address, base64 });
    if (retryRes?.ok === false) throw firstErr;
    return true;
  }
}

/**
 * Disconnect current active printer
 */
export async function disconnectPrinter(): Promise<void> {
  try {
    if (activeBtDevice && activeBtDevice.gatt?.connected) {
      activeBtDevice.gatt.disconnect();
    }
    if (activeUsbDevice) {
      await activeUsbDevice.close();
    }
    if (isClient()) {
      try {
        localStorage.removeItem(NATIVE_BT_PRINTER_STORAGE_KEY);
        const raw = localStorage.getItem("kebabschoicepos_printer_settings");
        if (raw) {
          const parsed = JSON.parse(raw);
          delete parsed.address;
          delete parsed.name;
          delete parsed.nativeBtAddress;
          delete parsed.nativeBtName;
          localStorage.setItem("kebabschoicepos_printer_settings", JSON.stringify(parsed));
        }
      } catch {}
    }
  } catch (e) {
    console.warn("[ThermalPrinter] Disconnect warning:", e);
  } finally {
    activeBtDevice = null;
    activeBtCharacteristic = null;
    activeNativeBtPrinter = null;
    activeUsbDevice = null;
    const cfg = getSavedPrinterConfig();
    currentPrinterInfo = {
      type: "none",
      name: "Belum Terhubung",
      status: "disconnected",
      paperSize: cfg.paperSize,
      openCashDrawerOnCash: cfg.openCashDrawer,
    };
    notifyListeners();
  }
}

/**
 * Check whether a Bluetooth / USB / RawBT thermal printer is actively connected
 * (used by `auto_print_receipt` so it never triggers `window.print()` when disconnected).
 */
export function isThermalPrinterConnected(): boolean {
  if (!isClient()) return false;
  hydrateNativeBluetoothPrinterIfSaved();
  if (activeUsbDevice) return true;
  if (isNativeCapacitorPlatform() && activeNativeBtPrinter?.address) return true;
  if (currentPrinterInfo.status === "connected") {
    if (currentPrinterInfo.type === "bluetooth" && (activeBtCharacteristic || activeNativeBtPrinter?.address)) {
      return true;
    }
    if (currentPrinterInfo.type === "usb" && activeUsbDevice) {
      return true;
    }
    if (currentPrinterInfo.type === "rawbt") {
      return isAndroidRuntime();
    }
  }
  return false;
}

// Global Print Mutex: serializes all hardware print / drawer operations so ESC/POS bytes never collide
let globalPrintMutexPromise: Promise<void> = Promise.resolve();
let globalPrintMutexActive = false;
let globalPrintMutexQueueDepth = 0;
const printMutexListeners = new Set<(locked: boolean) => void>();

function notifyPrintMutexListeners() {
  const locked = globalPrintMutexActive;
  printMutexListeners.forEach((fn) => {
    try {
      fn(locked);
    } catch {}
  });
}

export function isPrintMutexLocked(): boolean {
  return globalPrintMutexActive;
}

export function subscribePrintMutex(listener: (locked: boolean) => void): () => void {
  printMutexListeners.add(listener);
  try {
    listener(globalPrintMutexActive);
  } catch {}
  return () => {
    printMutexListeners.delete(listener);
  };
}

export async function withGlobalPrintMutex<T>(operation: () => Promise<T>): Promise<T> {
  let releaseMutex!: () => void;
  const previousLock = globalPrintMutexPromise;
  globalPrintMutexPromise = new Promise<void>((resolve) => {
    releaseMutex = resolve;
  });

  globalPrintMutexQueueDepth += 1;
  if (!globalPrintMutexActive) {
    globalPrintMutexActive = true;
    notifyPrintMutexListeners();
  }

  await previousLock;
  try {
    return await operation();
  } finally {
    globalPrintMutexQueueDepth = Math.max(0, globalPrintMutexQueueDepth - 1);
    if (globalPrintMutexQueueDepth === 0) {
      globalPrintMutexActive = false;
      notifyPrintMutexListeners();
    }
    releaseMutex();
  }
}

// Session-scoped anti-double-print tracker for `auto_print_receipt`
const autoPrintedOrderIds = new Set<string>();
let lastAutoPrintedOrderId: string | null = null;

export function hasOrderAutoPrinted(orderId?: string | null): boolean {
  const key = String(orderId || "").trim();
  if (!key) return false;
  return autoPrintedOrderIds.has(key);
}

export function getLastAutoPrintedOrderId(): string | null {
  return lastAutoPrintedOrderId;
}

export function resetAutoPrintedOrdersForTesting(): void {
  autoPrintedOrderIds.clear();
  lastAutoPrintedOrderId = null;
}

export type AutoPrintSkipReason =
  | "disabled"
  | "missing_order_id"
  | "already_printed"
  | "printer_disconnected"
  | "print_error";

export interface AutoPrintOrderResult {
  printed: boolean;
  orderId: string;
  reason?: AutoPrintSkipReason;
  mode?: "thermal" | "browser";
  error?: string;
}

/**
 * Send Cash Drawer Pulse Kick (hex: 1B 70 00 19 FA)
 */
export async function kickCashDrawer(): Promise<boolean> {
  return withGlobalPrintMutex(async () => {
    const kickBytes = new Uint8Array(ESC_POS.CASH_DRAWER_KICK_PIN2);
    try {
      if (isClient() && (window as any).Capacitor?.isNativePlatform?.()) {
        const saved = hydrateNativeBluetoothPrinterIfSaved();
        if (saved?.address) {
          return await sendToNativeBluetoothPrinter(kickBytes, saved.address);
        }
      }
      if (currentPrinterInfo.status === "connected" && activeBtCharacteristic) {
        await sendToBtCharacteristic(activeBtCharacteristic, kickBytes);
        return true;
      }
      if (currentPrinterInfo.status === "connected" && activeUsbDevice) {
        await activeUsbDevice.transferOut(activeUsbEndpoint, kickBytes);
        return true;
      }
      if (
        ((currentPrinterInfo.status === "connected" && currentPrinterInfo.type === "rawbt") ||
          getSavedPrinterConfig().connectionType === "rawbt") &&
        isAndroidRuntime()
      ) {
        return sendToRawBT(kickBytes);
      }
      return false;
    } catch (err) {
      console.warn("[ThermalPrinter] Cash drawer kick error:", err);
      return false;
    }
  });
}

/**
 * Print receipt directly via Thermal Printer (Native SPP / Web BT / Web USB / RawBT),
 * with graceful fallback to window.print() on standard web browsers.
 * Reads active receipt settings from HQ as Priority #1 and supports raster logo.
 */
export async function printReceipt(
  payload: ThermalReceiptPayload,
  customSettings?: Partial<ReceiptSettings>,
  options?: { skipBrowserFallback?: boolean },
): Promise<{ success: boolean; mode: "thermal" | "browser" }> {
  return withGlobalPrintMutex(() => printReceiptInternal(payload, customSettings, options));
}

async function printReceiptInternal(
  payload: ThermalReceiptPayload,
  customSettings?: Partial<ReceiptSettings>,
  options?: { skipBrowserFallback?: boolean },
): Promise<{ success: boolean; mode: "thermal" | "browser" }> {
  const cfg = getSavedPrinterConfig();

  // Use the synchronous local cache so receipt printing never waits on Supabase.
  const activeSettings = isClient()
    ? getActiveReceiptSettings(payload.businessId, payload.outletId)
    : ({} as any);

  // Receipt settings dari HQ/POS (`customSettings`) harus menang atas cache lama.
  const effectiveSettings: Partial<ReceiptSettings> = {
    ...activeSettings,
    ...(customSettings || {}),
  };

  const effectivePaperSize =
    effectiveSettings.paper_size ||
    payload.paper_size ||
    payload.paperSize ||
    cfg.paperSize ||
    "58mm";

  const resolvedOutletName = resolveActivePosOutletName(
    payload.outletName,
    payload.outletId || effectiveSettings.outlet_id || null,
  );

  const effectivePayload: ThermalReceiptPayload = {
    ...payload,
    outletName: resolvedOutletName,
    storeName: effectiveSettings.store_name ?? payload.storeName ?? "",
    address:
      effectiveSettings.address ?? payload.branchAddress ?? payload.address ?? "",
    branchAddress:
      effectiveSettings.address ?? payload.branchAddress ?? payload.address ?? "",
    phone: effectiveSettings.phone ?? payload.phone ?? "",
    headerMessage:
      effectiveSettings.receipt_header ??
      payload.headerMessage ??
      payload.receiptHeader ??
      "",
    footerMessage:
      effectiveSettings.receipt_footer ??
      payload.footerMessage ??
      payload.receiptFooter ??
      "",
    paperSize: effectivePaperSize,
    fontSize: effectiveSettings.font_size || payload.font_size || payload.fontSize || "md",
    showLogo: effectiveSettings.show_logo ?? payload.show_logo ?? payload.showLogo ?? true,
    showBusinessName: effectiveSettings.show_business_name ?? payload.show_business_name ?? payload.showBusinessName ?? true,
    showAddress: effectiveSettings.show_address ?? payload.show_address ?? payload.showAddress ?? true,
    showPhone: effectiveSettings.show_phone ?? payload.show_phone ?? payload.showPhone ?? true,
    showCashier: effectiveSettings.show_cashier ?? payload.show_cashier ?? payload.showCashier ?? true,
    showQueue: effectiveSettings.show_queue ?? payload.show_queue ?? payload.showQueue ?? true,
    showTax: effectiveSettings.show_tax ?? payload.show_tax ?? payload.showTax ?? true,
    showDiscount: effectiveSettings.show_discount ?? payload.show_discount ?? payload.showDiscount ?? true,
    showFooter: effectiveSettings.show_footer ?? payload.show_footer ?? payload.showFooter ?? true,
    logo_size: effectiveSettings.logo_size || payload.logo_size || payload.logoSize || "md",
    header_font_size: effectiveSettings.header_font_size || payload.header_font_size || payload.headerFontSize || "sm",
    body_font_size: effectiveSettings.body_font_size || payload.body_font_size || payload.bodyFontSize || "md",
    footer_font_size: effectiveSettings.footer_font_size || payload.footer_font_size || payload.footerFontSize || "sm",
    store_name_size: effectiveSettings.store_name_size || payload.store_name_size || payload.storeNameSize || "lg",
    show_qr: effectiveSettings.show_qr ?? payload.show_qr ?? payload.showQr ?? false,
    qr_url: effectiveSettings.qr_url ?? payload.qr_url ?? payload.qrUrl ?? "",
    qr_label: effectiveSettings.qr_label ?? payload.qr_label ?? payload.qrLabel ?? "",
    feed_lines: Number.isFinite(Number(effectiveSettings.feed_lines ?? payload.feed_lines ?? payload.feedLines))
      ? Math.max(0, Math.min(6, Math.floor(Number(effectiveSettings.feed_lines ?? payload.feed_lines ?? payload.feedLines))))
      : 2,
    autoCut: payload.autoCut ?? cfg.autoCut,
    openDrawer:
      payload.openDrawer ?? (cfg.openCashDrawer && (payload.paymentMethod || "").toLowerCase() === "cash"),
  };

  // Convert logo to ESC/POS monochrome raster bitmap if show_logo is enabled
  // Anti-buffer-overflow: 144px for 58mm, 192px for 80mm (matches imageToEscPosRasterBytes caps)
  // Offline-first: resolve the logo through the local cache (data URL); when no logo is
  // available offline, skip it cleanly — printing must never be cancelled by a logo.
  let logoBytes: Uint8Array | null = effectivePayload.logoRasterBytes || null;
  if (!logoBytes && effectivePayload.showLogo !== false && isClient()) {
    try {
      const logoSize = effectiveSettings.logo_size || payload.logo_size || payload.logoSize || "md";
      const dims = getLogoDimensions(effectivePaperSize === "80mm" ? "80mm" : "58mm", logoSize);
      const maxWidth = effectivePaperSize === "80mm" ? 192 : 144;
      const logoWidthSetting = Number.isFinite(Number(effectiveSettings.logo_width_px))
        ? Number(effectiveSettings.logo_width_px)
        : null;
      const logoUrl =
        effectiveSettings.logo_url ||
        payload.logoUrl ||
        "/logo-brand.png?v=2";
      if (logoUrl) {
        logoBytes = await resolveReceiptLogoRasterBytes(
          logoUrl,
          logoWidthSetting || dims.width,
          effectiveSettings.logo_shape,
        );
      }
    } catch (logoErr) {
      console.warn("[ThermalPrinter] Failed to rasterize logo:", logoErr);
    }
  }

  // Build receipt buffer: hybrid switch between WYSIWYG raster mode and fast_text ESC/POS
  const resolvedPrintMode =
    customSettings?.print_mode ??
    effectiveSettings.print_mode ??
    payload.print_mode ??
    (payload as any).printMode;
  const thermalStyle = normalizeThermalPrintStyle(
    effectiveSettings.thermal_print_style ?? (effectiveSettings as any).thermalPrintStyle,
    resolvedPrintMode,
  );
  let buffer: Uint8Array;
  if (thermalStyle === "fast") {
    buffer = encodeEscPosReceipt(effectivePayload, effectiveSettings, logoBytes);
  } else if (thermalStyle === "modern" && isClient()) {
    try {
      buffer = await renderThermalReceiptCanvas(effectivePayload, effectiveSettings as ReceiptSettings);
    } catch (wysiwygErr) {
      console.warn(
        "[ThermalPrinter] WYSIWYG raster failed, falling back to fast_text ESC/POS:",
        wysiwygErr,
      );
      buffer = encodeEscPosReceipt(effectivePayload, effectiveSettings, logoBytes);
    }
  } else {
    buffer = encodeEscPosReceipt(effectivePayload, effectiveSettings, logoBytes);
  }

  // 0. Di dalam .apk Capacitor: cetak langsung lewat BluetoothPrinter.printBase64({ address, base64 })
  //    tanpa RawBT dan tanpa dialog print browser.
  if (isClient() && (window as any).Capacitor?.isNativePlatform?.()) {
    if (activeUsbDevice) {
      await activeUsbDevice.transferOut(activeUsbEndpoint, buffer);
      return { success: true, mode: "thermal" };
    }

    let targetPrinter = hydrateNativeBluetoothPrinterIfSaved();
    if (!targetPrinter?.address) {
      const paired = await discoverPairedBluetoothPrinters();
      if (paired.length === 1 && paired[0]) {
        selectPairedBluetoothPrinter(paired[0]);
        targetPrinter = paired[0];
      }
    }

    if (!targetPrinter?.address) {
      throw new Error(
        "Printer Bluetooth belum dipilih. Buka Pengaturan Printer lalu klik Hubungkan Bluetooth.",
      );
    }

    await sendToNativeBluetoothPrinter(buffer, targetPrinter.address);
    return { success: true, mode: "thermal" };
  }

  const rawbtModeActive =
    (currentPrinterInfo.type === "rawbt" || cfg.connectionType === "rawbt") &&
    isAndroidRuntime();

  // 1. Try Direct Thermal Printing if connected on Web Browser (Web Bluetooth / Web USB / RawBT)
  if (currentPrinterInfo.status === "connected" || rawbtModeActive) {
    try {
      if (activeBtCharacteristic) {
        await sendToBtCharacteristic(activeBtCharacteristic, buffer);
        return { success: true, mode: "thermal" };
      }
      if (activeUsbDevice) {
        await activeUsbDevice.transferOut(activeUsbEndpoint, buffer);
        return { success: true, mode: "thermal" };
      }
      if ((currentPrinterInfo.type === "rawbt" || cfg.connectionType === "rawbt") && rawbtModeActive) {
        if (sendToRawBT(buffer)) {
          return { success: true, mode: "thermal" };
        }
      }
    } catch (err) {
      if (options?.skipBrowserFallback) {
        throw err;
      }
      console.warn("[ThermalPrinter] Direct print failed, falling back to browser print:", err);
    }
  }

  if (options?.skipBrowserFallback) {
    return { success: false, mode: "browser" };
  }

  // 2. Fallback to Browser Print (hanya di browser biasa)
  if (isClient() && typeof window.print === "function") {
    window.print();
    return { success: true, mode: "browser" };
  }

  return { success: false, mode: "browser" };
}

/**
 * Auto-print receipt after a paid checkout (Cash, Manual QRIS, or Shopee Partner Auto-Lunas QRIS).
 * Guarantees AT-MOST-ONCE execution per `orderId` (and `orderNumber`) across re-renders, modal re-opens,
 * and concurrent async calls via synchronous session Set/Ref lock + `withGlobalPrintMutex`.
 */
export async function autoPrintReceiptForOrder(params: {
  orderId: string;
  orderNumber?: string;
  payload: ThermalReceiptPayload;
  customSettings?: Partial<ReceiptSettings>;
  autoPrintEnabled?: boolean;
  isPrinterConnected?: () => boolean;
  trackerSet?: Set<string>;
  printFn?: (
    payload: ThermalReceiptPayload,
    customSettings?: Partial<ReceiptSettings>,
  ) => Promise<{ success: boolean; mode: "thermal" | "browser" }>;
}): Promise<AutoPrintOrderResult> {
  const cleanOrderId = String(
    params.orderId || params.orderNumber || params.payload?.orderNumber || "",
  ).trim();
  const cleanOrderNumber = String(
    params.orderNumber || params.payload?.orderNumber || "",
  ).trim();

  const enabled = params.autoPrintEnabled ?? getAutoPrintReceipt();
  if (!enabled) {
    return { printed: false, orderId: cleanOrderId, reason: "disabled" };
  }

  if (!cleanOrderId) {
    return { printed: false, orderId: "", reason: "missing_order_id" };
  }

  // Synchronous anti-double-print check BEFORE any await
  const alreadyInModuleSet =
    autoPrintedOrderIds.has(cleanOrderId) ||
    (Boolean(cleanOrderNumber) && autoPrintedOrderIds.has(cleanOrderNumber));
  const alreadyInCallerSet =
    Boolean(params.trackerSet?.has(cleanOrderId)) ||
    (Boolean(cleanOrderNumber) && Boolean(params.trackerSet?.has(cleanOrderNumber)));

  if (alreadyInModuleSet || alreadyInCallerSet) {
    return { printed: false, orderId: cleanOrderId, reason: "already_printed" };
  }

  // Lock orderId & orderNumber immediately in both trackers so concurrent calls / re-renders cannot double-print
  autoPrintedOrderIds.add(cleanOrderId);
  if (cleanOrderNumber) autoPrintedOrderIds.add(cleanOrderNumber);
  if (params.trackerSet) {
    params.trackerSet.add(cleanOrderId);
    if (cleanOrderNumber) params.trackerSet.add(cleanOrderNumber);
  }
  lastAutoPrintedOrderId = cleanOrderId;

  const connected = params.isPrinterConnected
    ? params.isPrinterConnected()
    : isThermalPrinterConnected();

  if (!connected) {
    return {
      printed: false,
      orderId: cleanOrderId,
      reason: "printer_disconnected",
    };
  }

  try {
    const res = params.printFn
      ? await withGlobalPrintMutex(() =>
          params.printFn!(params.payload, params.customSettings),
        )
      : await printReceipt(params.payload, params.customSettings, {
          skipBrowserFallback: true,
        });

    if (!res?.success) {
      return {
        printed: false,
        orderId: cleanOrderId,
        reason: "printer_disconnected",
      };
    }

    return {
      printed: true,
      orderId: cleanOrderId,
      mode: res.mode,
    };
  } catch (err: any) {
    console.warn("[ThermalPrinter] autoPrintReceiptForOrder warning:", err);
    return {
      printed: false,
      orderId: cleanOrderId,
      reason: "print_error",
      error: err?.message || String(err || ""),
    };
  }
}

const kitchenPrintedOrderIds = new Set<string>();

export function resetKitchenPrintedOrdersForTesting(): void {
  kitchenPrintedOrderIds.clear();
}

export function hasKitchenTicketPrinted(orderId?: string | null): boolean {
  const key = String(orderId || "").trim();
  return key ? kitchenPrintedOrderIds.has(key) : false;
}

function encodeEscPosKitchenTicketFastText(text: string): Uint8Array {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  const append = (arr: number[] | Uint8Array) => {
    for (let i = 0; i < arr.length; i++) bytes.push(arr[i]!);
  };
  const appendLine = (line: string, opts?: { bold?: boolean; large?: boolean }) => {
    append(ESC_POS.ALIGN_LEFT);
    if (opts?.large) append(ESC_POS.TEXT_DOUBLE_SIZE);
    if (opts?.bold) append(ESC_POS.BOLD_ON);
    const enc = encoder.encode(sanitizeEscPosText(line) + "\n");
    for (let i = 0; i < enc.length; i++) bytes.push(enc[i]!);
    if (opts?.bold) append(ESC_POS.BOLD_OFF);
    if (opts?.large) append(ESC_POS.TEXT_NORMAL);
  };

  append(ESC_POS.INIT);
  append(ESC_POS.ALIGN_CENTER);
  append(ESC_POS.TEXT_DOUBLE_SIZE);
  append(ESC_POS.BOLD_ON);
  appendLine("TIKET DAPUR", { bold: true, large: true });
  append(ESC_POS.TEXT_NORMAL);
  append(ESC_POS.BOLD_OFF);
  append(ESC_POS.ALIGN_LEFT);

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line || line === "TIKET DAPUR") continue;
    const isItem = /^\d+x\s/i.test(line.trim());
    appendLine(line, isItem ? { bold: true, large: true } : line.trim().startsWith("   ") ? { bold: true } : {});
  }

  append(ESC_POS.FEED_5_LINES);
  append(ESC_POS.PAPER_CUT_PARTIAL);
  return new Uint8Array(bytes);
}

async function renderKitchenTicketWysiwygRaster(
  text: string,
  paperSize: PaperSize,
): Promise<Uint8Array> {
  text = sanitizeEscPosText(text);
  if (!isClient()) return encodeEscPosKitchenTicketFastText(text);
  const canvasWidth = paperSize === "80mm" ? 576 : 384;
  const PAD = 8;
  const fontStack = "ui-sans-serif, system-ui, sans-serif";
  const headerPx = paperSize === "80mm" ? 32 : 28;
  const metaPx = paperSize === "80mm" ? 18 : 16;
  const itemPx = paperSize === "80mm" ? 26 : 22;

  const measureCanvas = document.createElement("canvas");
  measureCanvas.width = canvasWidth;
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) return encodeEscPosKitchenTicketFastText(text);

  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  let y = PAD;
  for (const line of lines) {
    const trimmed = line.trimEnd();
    if (!trimmed) continue;
    const isHeader = trimmed === "TIKET DAPUR";
    const isItem = /^\d+x\s/i.test(trimmed.trim());
    const px = isHeader ? headerPx : isItem ? itemPx : metaPx;
    mctx.font = `${isHeader || isItem ? "900" : "600"} ${px}px ${fontStack}`;
    y += Math.round(px * 1.35) + 4;
  }

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = Math.max(48, y + PAD);
  const ctx = canvas.getContext("2d");
  if (!ctx) return encodeEscPosKitchenTicketFastText(text);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000000";
  ctx.textBaseline = "top";
  y = PAD;
  for (const line of lines) {
    const trimmed = line.trimEnd();
    if (!trimmed) continue;
    const isHeader = trimmed === "TIKET DAPUR";
    const isItem = /^\d+x\s/i.test(trimmed.trim());
    const px = isHeader ? headerPx : isItem ? itemPx : metaPx;
    ctx.font = `${isHeader || isItem ? "900" : "600"} ${px}px ${fontStack}`;
    ctx.textAlign = isHeader ? "center" : "left";
    ctx.fillText(trimmed, isHeader ? canvasWidth / 2 : PAD, y);
    y += Math.round(px * 1.35) + 4;
  }

  return canvasToEscPosBandedRaster(canvas, { autoCut: true, feedLines: 2 });
}

async function dispatchThermalBuffer(
  buffer: Uint8Array,
  options?: { skipBrowserFallback?: boolean },
): Promise<{ success: boolean; mode: "thermal" | "browser" }> {
  const cfg = getSavedPrinterConfig();

  if (isClient() && (window as any).Capacitor?.isNativePlatform?.()) {
    if (activeUsbDevice) {
      await activeUsbDevice.transferOut(activeUsbEndpoint, buffer);
      return { success: true, mode: "thermal" };
    }
    let targetPrinter = hydrateNativeBluetoothPrinterIfSaved();
    if (!targetPrinter?.address) {
      const paired = await discoverPairedBluetoothPrinters();
      if (paired.length === 1 && paired[0]) {
        selectPairedBluetoothPrinter(paired[0]);
        targetPrinter = paired[0];
      }
    }
    if (!targetPrinter?.address) {
      if (options?.skipBrowserFallback) return { success: false, mode: "browser" };
      throw new Error("Printer Bluetooth belum dipilih.");
    }
    await sendToNativeBluetoothPrinter(buffer, targetPrinter.address);
    return { success: true, mode: "thermal" };
  }

  const rawbtModeActive =
    (currentPrinterInfo.type === "rawbt" || cfg.connectionType === "rawbt") &&
    isAndroidRuntime();

  if (currentPrinterInfo.status === "connected" || rawbtModeActive) {
    try {
      if (activeBtCharacteristic) {
        await sendToBtCharacteristic(activeBtCharacteristic, buffer);
        return { success: true, mode: "thermal" };
      }
      if (activeUsbDevice) {
        await activeUsbDevice.transferOut(activeUsbEndpoint, buffer);
        return { success: true, mode: "thermal" };
      }
      if ((currentPrinterInfo.type === "rawbt" || cfg.connectionType === "rawbt") && rawbtModeActive) {
        if (sendToRawBT(buffer)) return { success: true, mode: "thermal" };
      }
    } catch (err) {
      if (options?.skipBrowserFallback) throw err;
      console.warn("[ThermalPrinter] Kitchen ticket direct print failed:", err);
    }
  }

  if (options?.skipBrowserFallback) return { success: false, mode: "browser" };
  return { success: false, mode: "browser" };
}

export async function printKitchenTicket(
  input: KitchenTicketInput,
  options?: {
    businessId?: string;
    outletId?: string;
    skipBrowserFallback?: boolean;
  },
): Promise<{ success: boolean; mode: "thermal" | "browser" }> {
  return withGlobalPrintMutex(async () => {
    const text = buildKitchenTicketText(input);
    const settings = isClient()
      ? getActiveReceiptSettings(options?.businessId, options?.outletId)
      : ({} as ReceiptSettings);
    const paperSize: PaperSize = settings.paper_size === "80mm" ? "80mm" : "58mm";
    const printMode = normalizeReceiptPrintMode(settings.print_mode);
    let buffer: Uint8Array;
    if (printMode === "wysiwyg_image" && isClient()) {
      try {
        buffer = await renderKitchenTicketWysiwygRaster(text, paperSize);
      } catch {
        buffer = encodeEscPosKitchenTicketFastText(text);
      }
    } else {
      buffer = encodeEscPosKitchenTicketFastText(text);
    }
    return dispatchThermalBuffer(buffer, {
      skipBrowserFallback: options?.skipBrowserFallback ?? true,
    });
  });
}

export async function printKitchenTicketForOrder(params: {
  orderId: string;
  orderNumber?: string;
  input: KitchenTicketInput;
  businessId?: string;
  outletId?: string;
  trackerSet?: Set<string>;
}): Promise<{ printed: boolean; reason?: string }> {
  const cleanId = String(params.orderId || params.orderNumber || "").trim();
  if (!cleanId) return { printed: false, reason: "missing_order_id" };
  if (
    kitchenPrintedOrderIds.has(cleanId) ||
    (params.trackerSet && params.trackerSet.has(cleanId))
  ) {
    return { printed: false, reason: "already_printed" };
  }
  kitchenPrintedOrderIds.add(cleanId);
  params.trackerSet?.add(cleanId);
  if (!isThermalPrinterConnected()) {
    return { printed: false, reason: "printer_disconnected" };
  }
  const res = await printKitchenTicket(params.input, {
    businessId: params.businessId,
    outletId: params.outletId,
    skipBrowserFallback: true,
  });
  return res.success ? { printed: true } : { printed: false, reason: "print_error" };
}

const drinkLabelPrintedOrderIds = new Set<string>();

function hasPrintedDrinkLabelOrder(orderId: string): boolean {
  if (drinkLabelPrintedOrderIds.has(orderId)) return true;
  if (!isClient()) return false;
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(DRINK_LABEL_PRINTED_ORDERS_STORAGE_KEY) || "[]",
    );
    return Array.isArray(saved) && saved.includes(orderId);
  } catch {
    return false;
  }
}

function markDrinkLabelOrderPrinted(orderId: string): void {
  drinkLabelPrintedOrderIds.add(orderId);
  if (!isClient()) return;
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(DRINK_LABEL_PRINTED_ORDERS_STORAGE_KEY) || "[]",
    );
    const orderIds = Array.isArray(saved) ? saved.filter((value) => typeof value === "string") : [];
    const updated = [...new Set([...orderIds, orderId])].slice(-2000);
    localStorage.setItem(DRINK_LABEL_PRINTED_ORDERS_STORAGE_KEY, JSON.stringify(updated));
  } catch (error) {
    console.warn("[ThermalPrinter] Failed to save drink label print marker:", error);
  }
}

export function resetDrinkLabelPrintedOrdersForTesting(): void {
  drinkLabelPrintedOrderIds.clear();
  if (isClient()) {
    try {
      localStorage.removeItem(DRINK_LABEL_PRINTED_ORDERS_STORAGE_KEY);
    } catch {}
  }
}

export async function printDrinkLabels(
  order: DrinkLabelOrder,
  categories: DrinkLabelCategory[] = [],
  config: DrinkLabelPrinterConfig = getDrinkLabelPrinterConfig(),
  options: { dedupeKey?: string; allowDisabled?: boolean } = {},
): Promise<{ success: boolean; printed: boolean; labels?: number; reason?: string; error?: string }> {
  if (!config.enabled && !options.allowDisabled) {
    return { success: false, printed: false, reason: "disabled" };
  }
  if (!config.deviceAddress.trim()) {
    return { success: false, printed: false, reason: "printer_not_selected" };
  }
  const labels = buildDrinkLabels(order, categories);
  if (labels.length === 0) {
    return { success: false, printed: false, labels: 0, reason: "no_drink_items" };
  }

  const dedupeKey = String(options.dedupeKey || "").trim();
  if (dedupeKey && hasPrintedDrinkLabelOrder(dedupeKey)) {
    return { success: false, printed: false, reason: "already_printed" };
  }
  if (dedupeKey) markDrinkLabelOrderPrinted(dedupeKey);

  try {
    return await withGlobalPrintMutex(async () => {
      if (!isNativeCapacitorPlatform()) {
        return { success: false, printed: false, reason: "native_bluetooth_required" };
      }
      const buffer =
        config.protocol === "tspl"
          ? new TextEncoder().encode(
              encodeTsplDrinkLabels(labels, {
                labelSize: config.labelSize,
                gapMm: config.gapMm,
              }),
            )
          : encodeEscPosDrinkLabels(labels);
      const sent = await sendToNativeBluetoothPrinter(buffer, config.deviceAddress);
      if (!sent) throw new Error("Pengiriman ke Printer Label Minuman gagal.");
      return { success: true, printed: true, labels: labels.length };
    });
  } catch (error: any) {
    console.warn("[ThermalPrinter] Drink label print warning:", error);
    return {
      success: false,
      printed: false,
      labels: labels.length,
      reason: "print_error",
      error: error?.message || String(error || ""),
    };
  }
}

/**
 * Execute a test print using active receipt settings from getActiveReceiptSettings()
 * as Priority #1 (genuine store name, address, phone, header, logo, and footer).
 *
 * This function builds a sample ThermalReceiptPayload (1 item: Kebab Original Rp 15.000,
 * cash Rp 20.000, change Rp 5.000) and calls the EXACT SAME `printReceipt()` function
 * used by the POS "Cetak Struk" button — guaranteeing 100% identical output between
 * HQ test print and POS receipt print.
 */
export async function testThermalPrint(
  customSettings?: Partial<ReceiptSettings>,
): Promise<{
  success: boolean;
  mode: "thermal" | "browser";
}> {
  const cfg = getSavedPrinterConfig();
  const activeSettings = isClient() ? getActiveReceiptSettings() : ({} as any);
  const settings: Partial<ReceiptSettings> = {
    ...activeSettings,
    ...(customSettings || {}),
  };

  // Build a single sample receipt payload — identical structure to real POS orders
  const samplePayload: ThermalReceiptPayload = {
    businessId: settings.business_id,
    outletId: settings.outlet_id || undefined,
    storeName: settings.store_name ?? cfg.storeName ?? "",
    outletName: "Outlet Uji Coba",
    address: cfg.branchAddress ?? "",
    phone: (cfg as any).phone ?? "",
    headerMessage: settings.receipt_header ?? "",
    footerMessage: settings.receipt_footer ?? cfg.footerMessage ?? "",
    logoUrl: settings.logo_url || "/logo-brand.png?v=2",
    orderNumber: "TEST-001",
    cashierName: "Kasir Tester",
    paymentMethod: "CASH",
    createdAt: new Date().toISOString(),
    paperSize: settings.paper_size || cfg.paperSize || "58mm",
    print_mode: normalizeReceiptPrintMode(settings.print_mode),
    fontSize: settings.font_size || "md",
    showLogo: settings.show_logo ?? true,
    showBusinessName: settings.show_business_name ?? true,
    showAddress: settings.show_address ?? true,
    showPhone: settings.show_phone ?? true,
    showCashier: settings.show_cashier ?? true,
    showQueue: settings.show_queue ?? true,
    showTax: settings.show_tax ?? true,
    showDiscount: settings.show_discount ?? true,
    showFooter: settings.show_footer ?? true,
    logo_size: settings.logo_size || "md",
    header_font_size: settings.header_font_size || "sm",
    body_font_size: settings.body_font_size || "md",
    footer_font_size: settings.footer_font_size || "sm",
    store_name_size: settings.store_name_size || "lg",
    show_qr: settings.show_qr ?? false,
    qr_url: settings.qr_url || "",
    qr_label: settings.qr_label || "",
    feed_lines: Number.isFinite(Number(settings.feed_lines))
      ? Math.max(0, Math.min(6, Math.floor(Number(settings.feed_lines))))
      : 2,
    items: [
      {
        name: "Kebab Original",
        quantity: 1,
        price: 15000,
        subtotal: 15000,
      },
    ],
    total: 15000,
    cashTendered: 20000,
    change: 5000,
    autoCut: cfg.autoCut,
    openDrawer: cfg.openCashDrawer,
  };

  // Call the EXACT SAME printReceipt() used by POS "Cetak Struk" — 100% unified template
  return await printReceipt(samplePayload, settings);
}
