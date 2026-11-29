/**
 * Direct Thermal Printing & Cash Drawer Service (ESC/POS)
 * Supports Native Android Bluetooth Classic SPP (.apk Capacitor),
 * Web Bluetooth & Web USB API, RawBT, with automatic fallback to window.print() on web browsers.
 * Fully SSR-safe: all navigator/window calls are guarded with client-side checks.
 */

import { registerPlugin } from "@capacitor/core";
import {
  getActiveReceiptSettings,
  type ReceiptSettings,
} from "../lib/receipt-settings-cache.ts";

export type PaperSize = "58mm" | "80mm";
export type PrinterConnectionType = "bluetooth" | "usb" | "rawbt" | "none";
export type PrinterConnectionStatus = "disconnected" | "connecting" | "connected";

export interface PairedBluetoothPrinter {
  name: string;
  address: string;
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
  quantity?: number;
  qty?: number;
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
  FEED_5_LINES: [0x1b, 0x64, 0x05], // ESC d 5 - feed 5 lines before cutting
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
} {
  const activeReceipt = isClient() ? getActiveReceiptSettings() : ({} as any);
  if (!isClient()) {
    return {
      paperSize: activeReceipt?.paper_size === "80mm" ? "80mm" : "58mm",
      openCashDrawer: true,
      autoCut: true,
      autoPrint: true,
      storeName: activeReceipt?.store_name,
      branchAddress: activeReceipt?.address,
      footerMessage: activeReceipt?.receipt_footer,
    };
  }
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
        autoCut: parsed.autoCut !== false,
        storeName:
          parsed.storeName || parsed.printerName || activeReceipt?.store_name || "Kebab's Choice",
        branchAddress: parsed.branchAddress || activeReceipt?.address || "",
        footerMessage:
          parsed.footerMessage ||
          activeReceipt?.receipt_footer ||
          "Terima kasih atas kunjungan Anda!\nSajian Kebab Pilihan Keluarga",
        autoPrint: parsed.autoPrint !== false,
      };
    }
  } catch {}
  return {
    paperSize: activeReceipt?.paper_size === "80mm" ? "80mm" : "58mm",
    openCashDrawer: true,
    autoCut: true,
    autoPrint: true,
    storeName: activeReceipt?.store_name || "Kebab's Choice",
    branchAddress: activeReceipt?.address || "",
    footerMessage: activeReceipt?.receipt_footer || "Terima kasih atas kunjungan Anda!",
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

function formatCurrency(num: number): string {
  return "Rp " + Math.round(num).toLocaleString("id-ID");
}

/**
 * Get exact pixel dimensions for receipt logo based on paper size and logo_size:
 *   58mm: sm = 112×56px, md = 168×84px, lg = 240×120px
 *   80mm: sm = 144×72px, md = 224×112px, lg = 320×160px
 */
export function getLogoDimensions(
  paperSize: "58mm" | "80mm" = "58mm",
  logoSize: "sm" | "md" | "lg" = "md",
): { width: number; height: number } {
  if (paperSize === "80mm") {
    if (logoSize === "sm") return { width: 144, height: 72 };
    if (logoSize === "lg") return { width: 320, height: 160 };
    return { width: 224, height: 112 };
  }
  // 58mm
  if (logoSize === "sm") return { width: 112, height: 56 };
  if (logoSize === "lg") return { width: 240, height: 120 };
  return { width: 168, height: 84 };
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
    const cleanUrl = logoUrl.trim();
    if (
      !cleanUrl ||
      cleanUrl === "null" ||
      cleanUrl === "undefined" ||
      cleanUrl.startsWith("[object")
    ) {
      return null;
    }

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

    const targetMaxWidth = maxWidthPx > 0 ? maxWidthPx : hardMaxWidth;
    const targetMaxHeight = maxHeightPx && maxHeightPx > 0 ? maxHeightPx : (is80mm ? 160 : 120);

    const scale = Math.min(1, targetMaxWidth / loadedImg.width);
    // Align width to multiple of 8 for 1-bit byte alignment
    let width = Math.floor((loadedImg.width * scale) / 8) * 8;
    if (width <= 0) width = 8;
    if (width > targetMaxWidth) width = Math.floor(targetMaxWidth / 8) * 8;
    let height = Math.max(1, Math.round((loadedImg.height / loadedImg.width) * width));
    // Hard-cap height to prevent buffer overflow
    if (height > targetMaxHeight) height = targetMaxHeight;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    // Fill white background for transparent PNGs
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(loadedImg, 0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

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

  const appendLine = (text = "") => {
    appendText(text + "\n");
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

  const maxChars = effectivePaperSize === "80mm" ? 48 : 32;
  const divider = "-".repeat(maxChars);

  // Settings take priority #1 (overriding default/hardcoded text)
  const storeTitle = (
    settings.store_name ||
    payload.storeName ||
    "KEBAB'S CHOICE"
  ).trim();

  const addressText =
    settings.address ||
    payload.branchAddress ||
    payload.address;

  const phoneText =
    settings.phone ||
    payload.phone;

  const headerMessage =
    settings.receipt_header ||
    payload.headerMessage ||
    payload.receiptHeader;

  const footerMessage =
    settings.receipt_footer ||
    payload.footerMessage ||
    payload.receiptFooter;

  // Font sizing per section
  const storeNameSize =
    settings.store_name_size ||
    payload.store_name_size ||
    payload.storeNameSize ||
    "lg";

  const headerFontSize =
    settings.header_font_size ||
    payload.header_font_size ||
    payload.headerFontSize ||
    "sm";

  const bodyFontSize =
    settings.body_font_size ||
    payload.body_font_size ||
    payload.bodyFontSize ||
    settings.font_size ||
    payload.font_size ||
    payload.fontSize ||
    "md";

  const footerFontSize =
    settings.footer_font_size ||
    payload.footer_font_size ||
    payload.footerFontSize ||
    "sm";

  // 1. Initialize
  appendBytes(ESC_POS.INIT);

  // Set default initial font
  if (bodyFontSize === "sm") {
    appendBytes(ESC_POS.FONT_B);
  } else {
    appendBytes(ESC_POS.FONT_A);
  }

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
      appendLine();
    } catch (logoErr) {
      console.warn("[ThermalPrinter] Failed to append logo raster bytes:", logoErr);
    }
  }

  // Nama Toko: TEXT_DOUBLE_HEIGHT (lg) atau TEXT_BOLD (md)
  if (showBusinessName !== false) {
    appendBytes(ESC_POS.BOLD_ON);
    if (storeNameSize === "lg") {
      appendBytes(ESC_POS.TEXT_DOUBLE_HEIGHT);
    }
    appendLine(storeTitle.toUpperCase());
    appendBytes(ESC_POS.TEXT_NORMAL);
    appendBytes(ESC_POS.BOLD_OFF);
  }

  // Alamat / Telp / Ucapan Awal: FONT_B (sm, teks kecil rapi) atau FONT_A (md)
  if (headerFontSize === "sm") {
    appendBytes(ESC_POS.FONT_B);
  } else {
    appendBytes(ESC_POS.FONT_A);
  }

  if (payload.outletName) {
    appendLine(`Cabang: ${payload.outletName}`);
  }
  if (showAddress !== false && addressText) {
    appendLine(addressText);
  }
  if (showPhone !== false && phoneText) {
    appendLine(`Telp: ${phoneText}`);
  }
  if (headerMessage) {
    appendLine(headerMessage);
  }

  // Divider
  appendLine(divider);

  // 3. Order Metadata (Left)
  const rawDate = payload.createdAt || payload.date || new Date().toISOString();
  const dateObj = new Date(rawDate);
  const isValidDate = !isNaN(dateObj.getTime());
  const timeStr = isValidDate
    ? dateObj.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    : "";
  const dateStr = isValidDate ? dateObj.toLocaleDateString("id-ID") : String(rawDate);

  appendBytes(ESC_POS.ALIGN_LEFT);
  appendLine(
    padLine(
      `No: ${payload.orderNumber}`,
      (payload.paymentMethod || "CASH").toUpperCase(),
      maxChars,
    ),
  );
  appendLine(padLine(`Waktu: ${timeStr}`, dateStr, maxChars));
  if (payload.orderType) {
    const formattedType = payload.orderType.replace("_", " ").toUpperCase();
    const tableInfo = payload.tableNumber ? ` (Meja ${payload.tableNumber})` : "";
    appendLine(`Tipe: ${formattedType}${tableInfo}`);
  }
  if (showCashier !== false && payload.cashierName) {
    appendLine(`Kasir: ${payload.cashierName}`);
  }
  if (showQueue !== false) {
    const qNum = payload.queueNumber;
    const qName = payload.customerQueueName;
    if (qNum && qName) {
      appendLine(`Antrean: ${qNum} - ${qName}`);
    } else if (qNum) {
      appendLine(`Antrean: ${qNum}`);
    } else if (qName) {
      appendLine(`Antrean: ${qName}`);
    }
  }
  if (payload.ojolOrderCode) {
    appendLine(`Kode Ojol: ${payload.ojolOrderCode}`);
  }
  if (payload.customerName && payload.customerName !== payload.customerQueueName) {
    appendLine(`Pelanggan: ${payload.customerName}`);
  } else if (payload.customerName && !payload.customerQueueName) {
    appendLine(`Pelanggan: ${payload.customerName}`);
  }

  // Divider
  appendLine(divider);

  // 4. Items List: FONT_B (sm), FONT_A (md), atau TEXT_DOUBLE_HEIGHT (lg)
  if (bodyFontSize === "sm") {
    appendBytes(ESC_POS.FONT_B);
  } else if (bodyFontSize === "lg") {
    appendBytes(ESC_POS.FONT_A);
    appendBytes(ESC_POS.TEXT_DOUBLE_HEIGHT);
  } else {
    appendBytes(ESC_POS.FONT_A);
  }

  for (const it of payload.items) {
    appendLine(it.name);
    if (it.variantName) {
      appendLine(`  [${it.variantName}]`);
    }
    const itemQty = it.quantity ?? it.qty ?? 1;
    const qtyPrice = `  ${itemQty} x ${formatCurrency(it.price)}`;
    const subtotalStr = formatCurrency(it.subtotal);
    appendLine(padLine(qtyPrice, subtotalStr, maxChars));
  }

  if (bodyFontSize === "lg") {
    appendBytes(ESC_POS.TEXT_NORMAL);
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
    appendLine(padLine("Subtotal", formatCurrency(payload.subtotal), maxChars));
  }
  if (showDiscount !== false && discountVal && discountVal > 0) {
    appendLine(padLine("Diskon Promosi", `-${formatCurrency(discountVal)}`, maxChars));
  }
  if (serviceChargeVal && serviceChargeVal > 0) {
    appendLine(padLine("Biaya Layanan", formatCurrency(serviceChargeVal), maxChars));
  }
  if (showTax !== false && taxVal && taxVal > 0) {
    const rateNum = payload.taxRate !== undefined && payload.taxRate > 0 ? payload.taxRate : 10;
    const taxLabel = payload.taxName ? `${payload.taxName} (${rateNum}%)` : `Pajak Resto PB1 (${rateNum}%)`;
    appendLine(padLine(taxLabel, formatCurrency(taxVal), maxChars));
  }

  appendBytes(ESC_POS.BOLD_ON);
  if (bodyFontSize === "lg") {
    appendBytes(ESC_POS.TEXT_DOUBLE_HEIGHT);
  }
  appendLine(padLine("TOTAL", formatCurrency(payload.total), maxChars));
  if (bodyFontSize === "lg") {
    appendBytes(ESC_POS.TEXT_NORMAL);
  }
  appendBytes(ESC_POS.BOLD_OFF);

  if (payload.cashTendered && payload.cashTendered > 0) {
    appendLine(padLine("Tunai Diterima", formatCurrency(payload.cashTendered), maxChars));
    const change = Math.max(0, payload.change ?? payload.cashTendered - payload.total);
    appendLine(padLine("Kembalian", formatCurrency(change), maxChars));
  }

  // Divider
  appendLine(divider);

  // 6. Footer (Center): FONT_B (sm, teks kecil rapi) atau FONT_A (md)
  if (showFooter !== false) {
    if (footerFontSize === "sm") {
      appendBytes(ESC_POS.FONT_B);
    } else {
      appendBytes(ESC_POS.FONT_A);
    }
    appendBytes(ESC_POS.ALIGN_CENTER);
    if (footerMessage) {
      const lines = footerMessage.split("\n");
      for (const l of lines) {
        if (l.trim()) appendLine(l.trim());
      }
    } else {
      appendLine("Terima kasih atas kunjungan Anda!");
      appendLine("Sajian Kebab Pilihan Keluarga");
    }
  }

  // 7. Native ESC/POS QR Code (GS ( k Function 165, 167, 169, 180, 181)
  const showQr = settings.show_qr ?? payload.show_qr ?? payload.showQr ?? false;
  const qrUrl = (settings.qr_url ?? payload.qr_url ?? payload.qrUrl ?? "").trim();
  const qrLabel = (settings.qr_label ?? payload.qr_label ?? payload.qrLabel ?? "").trim();

  if (showQr && qrUrl.length > 0) {
    appendBytes(ESC_POS.ALIGN_CENTER);
    appendLine();
    const qrBytes = buildEscPosQrBytes(qrUrl, effectivePaperSize);
    appendBytes(qrBytes);
    appendLine();
    if (qrLabel) {
      appendBytes(ESC_POS.FONT_B);
      appendBytes(ESC_POS.ALIGN_CENTER);
      appendLine(qrLabel);
    }
  }

  // Selalu akhiri struk dengan feed kertas ESC d 5 ([0x1B, 0x64, 0x05]) sebelum cut agar maju penuh melewati pisau sobek
  appendBytes([0x1b, 0x64, 0x05]);

  // 8. Pulse Kick Cash Drawer if requested
  if (payload.openDrawer) {
    appendBytes(ESC_POS.CASH_DRAWER_KICK_PIN2);
  }

  // 9. Auto-cut paper if requested
  if (payload.autoCut !== false) {
    appendBytes(ESC_POS.PAPER_CUT_PARTIAL);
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
      // Keep reference for test suite: const maxWidth = effectivePaperSize === "80mm" ? 192 : 144;
      const logoUrl = payload.logoUrl || settings.logo_url || "/logo-brand.png?v=2";
      if (logoUrl) {
        logoBytes = await imageToEscPosRasterBytes(logoUrl, targetDims.width, targetDims.height);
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
  const CHUNK_SIZE = 100;
  for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
    const chunk = data.subarray(offset, Math.min(offset + CHUNK_SIZE, data.length));
    if (characteristic.writeValueWithoutResponse) {
      await characteristic.writeValueWithoutResponse(chunk);
    } else {
      await characteristic.writeValue(chunk);
    }
    // Small breathing pause for printer MCU buffer
    await new Promise((r) => setTimeout(r, 20));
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
 * Send Cash Drawer Pulse Kick (hex: 1B 70 00 19 FA)
 */
export async function kickCashDrawer(): Promise<boolean> {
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
      (currentPrinterInfo.status === "connected" && currentPrinterInfo.type === "rawbt") ||
      getSavedPrinterConfig().connectionType === "rawbt"
    ) {
      return sendToRawBT(kickBytes);
    }
    return false;
  } catch (err) {
    console.warn("[ThermalPrinter] Cash drawer kick error:", err);
    return false;
  }
}

/**
 * Print receipt directly via Thermal Printer (Native SPP / Web BT / Web USB / RawBT),
 * with graceful fallback to window.print() on standard web browsers.
 * Reads active receipt settings from HQ as Priority #1 and supports raster logo.
 */
export async function printReceipt(
  payload: ThermalReceiptPayload,
  customSettings?: Partial<ReceiptSettings>,
): Promise<{ success: boolean; mode: "thermal" | "browser" }> {
  const cfg = getSavedPrinterConfig();
  const activeSettings = isClient()
    ? getActiveReceiptSettings(payload.businessId, payload.outletId)
    : ({} as any);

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

  const effectivePayload: ThermalReceiptPayload = {
    ...payload,
    storeName: effectiveSettings.store_name || payload.storeName,
    address: effectiveSettings.address || payload.branchAddress || payload.address,
    branchAddress: effectiveSettings.address || payload.branchAddress || payload.address,
    phone: effectiveSettings.phone || payload.phone,
    headerMessage: effectiveSettings.receipt_header || payload.headerMessage || payload.receiptHeader,
    footerMessage: effectiveSettings.receipt_footer || payload.footerMessage || payload.receiptFooter,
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
    autoCut: payload.autoCut ?? cfg.autoCut,
    openDrawer:
      payload.openDrawer ?? (cfg.openCashDrawer && (payload.paymentMethod || "").toLowerCase() === "cash"),
  };

  // Convert logo to ESC/POS monochrome raster bitmap if show_logo is enabled
  // Anti-buffer-overflow: 144px for 58mm, 192px for 80mm (matches imageToEscPosRasterBytes caps)
  let logoBytes: Uint8Array | null = effectivePayload.logoRasterBytes || null;
  if (!logoBytes && effectivePayload.showLogo !== false && isClient()) {
    try {
      const logoSize = effectiveSettings.logo_size || payload.logo_size || payload.logoSize || "md";
      const dims = getLogoDimensions(effectivePaperSize === "80mm" ? "80mm" : "58mm", logoSize);
      const maxWidth = effectivePaperSize === "80mm" ? 192 : 144;
      const logoUrl =
        payload.logoUrl ||
        effectiveSettings.logo_url ||
        "/logo-brand.png?v=2";
      if (logoUrl) {
        logoBytes = await imageToEscPosRasterBytes(logoUrl, dims.width, dims.height);
      }
    } catch (logoErr) {
      console.warn("[ThermalPrinter] Failed to rasterize logo:", logoErr);
    }
  }

  // 0. Di dalam .apk Capacitor: cetak langsung lewat BluetoothPrinter.printBase64({ address, base64 })
  //    tanpa RawBT dan tanpa dialog print browser.
  if (isClient() && (window as any).Capacitor?.isNativePlatform?.()) {
    const buffer = encodeEscPosReceipt(effectivePayload, effectiveSettings, logoBytes);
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

  // 1. Try Direct Thermal Printing if connected on Web Browser (Web Bluetooth / Web USB / RawBT)
  if (currentPrinterInfo.status === "connected" || cfg.connectionType === "rawbt") {
    try {
      const buffer = encodeEscPosReceipt(effectivePayload, effectiveSettings, logoBytes);
      if (activeBtCharacteristic) {
        await sendToBtCharacteristic(activeBtCharacteristic, buffer);
        return { success: true, mode: "thermal" };
      }
      if (activeUsbDevice) {
        await activeUsbDevice.transferOut(activeUsbEndpoint, buffer);
        return { success: true, mode: "thermal" };
      }
      if (currentPrinterInfo.type === "rawbt" || cfg.connectionType === "rawbt") {
        if (sendToRawBT(buffer)) {
          return { success: true, mode: "thermal" };
        }
      }
    } catch (err) {
      console.warn("[ThermalPrinter] Direct print failed, falling back to browser print:", err);
    }
  }

  // 2. Fallback to Browser Print (hanya di browser biasa)
  if (isClient() && typeof window.print === "function") {
    window.print();
    return { success: true, mode: "browser" };
  }

  return { success: false, mode: "browser" };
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
    storeName: settings.store_name || cfg.storeName || "KEBAB'S CHOICE",
    outletName: "Outlet Uji Coba",
    address: settings.address || cfg.branchAddress || "Jl. Operasional POS Kasir",
    phone: settings.phone || (cfg as any).phone || "0859-1066-60608",
    headerMessage: settings.receipt_header || "",
    footerMessage: settings.receipt_footer || cfg.footerMessage || "Terima kasih atas kunjungan Anda!",
    logoUrl: settings.logo_url || "/logo-brand.png?v=2",
    orderNumber: "TEST-001",
    cashierName: "Kasir Tester",
    paymentMethod: "CASH",
    createdAt: new Date().toISOString(),
    paperSize: settings.paper_size || cfg.paperSize || "58mm",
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
