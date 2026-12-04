/**
 * Render a thermal-style receipt onto an HTML5 <canvas> (580px wide, crisp white
 * background) and export it as a real PNG `File` so it can be shared to WhatsApp
 * as an IMAGE via the Web Share API (Android tablet: Bagikan -> WhatsApp).
 */
import {
  normalizeWhatsAppPhone,
  openWhatsAppReceipt,
  type WhatsAppReceiptPayload,
} from "@/lib/whatsapp-receipt";
import {
  getActiveReceiptSettings,
  resolveActivePosOutletName,
} from "./receipt-settings-cache.ts";
import { generateQrDataUrl } from "./qr-tools";
import { cropImageWhitespace } from "./receipt-image-crop.ts";

export const RECEIPT_IMAGE_WIDTH = 580;

export interface ReceiptImageItem {
  name: string;
  quantity: number;
  price: number;
  subtotal: number;
  /** Optional variant / modifier line printed under the item name */
  variant?: string | null;
  notes?: string | null;
}

export interface ReceiptImagePayload extends Omit<WhatsAppReceiptPayload, "items"> {
  items: ReceiptImageItem[];
  ojolOrderCode?: string | null;
  tableNumber?: string | null;
  logoUrl?: string | null;
  storeName?: string;
  receiptHeader?: string;
  phone?: string;
  address?: string;
  branchAddress?: string;
  footerMessage?: string;
  paperSize?: "58mm" | "80mm";
  showLogo?: boolean;
  showBusinessName?: boolean;
  showAddress?: boolean;
  showPhone?: boolean;
  showCashier?: boolean;
  showQueue?: boolean;
  showTax?: boolean;
  showDiscount?: boolean;
  showFooter?: boolean;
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
  logo_width_px?: number;
  store_name_px?: number;
  header_info_px?: number;
  meta_text_px?: number;
  item_text_px?: number;
  total_text_px?: number;
  footer_text_px?: number;
  qr_size_px?: number;
}

export type ShareReceiptImageResult = "shared" | "cancelled" | "downloaded" | "text";

const PAD_X = 30;
const CONTENT_W = RECEIPT_IMAGE_WIDTH - PAD_X * 2;
const FONT_STACK = `"Inter", "Roboto", "Segoe UI", Arial, sans-serif`;
const MONO_STACK = `"Roboto Mono", "Consolas", "Menlo", monospace`;
const INK = "#111111";
const MUTED = "#555555";

function formatIdr(amount: number): string {
  return `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(
    Math.round(Number(amount) || 0),
  )}`;
}

function formatDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  return safe.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sanitizeFilePart(value: string): string {
  return String(value || "order").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "order";
}

export function getReceiptImageFileName(orderNumber: string): string {
  return `struk-${sanitizeFilePart(orderNumber)}.png`;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of String(text || "").split(/\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      // Hard-break very long single words
      let chunk = word;
      while (ctx.measureText(chunk).width > maxWidth && chunk.length > 1) {
        let cut = chunk.length - 1;
        while (cut > 1 && ctx.measureText(chunk.slice(0, cut)).width > maxWidth) cut--;
        lines.push(chunk.slice(0, cut));
        chunk = chunk.slice(cut);
      }
      current = chunk;
    }
    if (current) lines.push(current);
  }
  return lines;
}

/** Draws the receipt; when `draw` is false only measures and returns the total height. */
function layoutReceipt(
  ctx: CanvasRenderingContext2D,
  payload: ReceiptImagePayload,
  draw: boolean,
  logoImg?: HTMLImageElement | null,
  qrImg?: HTMLImageElement | null,
): number {
  let y = 34;

  const settings = typeof window !== "undefined" ? getActiveReceiptSettings() : ({} as any);
  const fontSizeChoice = (payload as any).fontSize || (payload as any).font_size || settings.font_size || "md";
  const fontScale = fontSizeChoice === "sm" ? 0.88 : fontSizeChoice === "lg" ? 1.15 : 1.0;

  const font = (size: number, weight = 500, mono = false) =>
    `${weight} ${Math.round(size * fontScale)}px ${mono ? MONO_STACK : FONT_STACK}`;
  const s = (base: number) => Math.round(base * fontScale);
  const showLogo = payload.showLogo ?? settings.show_logo ?? true;
  const showBusinessName = payload.showBusinessName ?? settings.show_business_name ?? true;
  const showAddress = payload.showAddress ?? settings.show_address ?? true;
  const showPhone = payload.showPhone ?? settings.show_phone ?? true;
  const showCashier = (payload.showCashier ?? (payload as any).show_cashier ?? settings.show_cashier) !== false;
  const showQueue = payload.showQueue ?? settings.show_queue ?? true;
  const showTax = payload.showTax ?? settings.show_tax ?? true;
  const showDiscount = payload.showDiscount ?? settings.show_discount ?? true;
  const showFooter = payload.showFooter ?? settings.show_footer ?? true;

  const logoSize = payload.logo_size || payload.logoSize || settings.logo_size || "md";
  const storeNameSize = payload.store_name_size || payload.storeNameSize || settings.store_name_size || "lg";
  const headerFontSize = payload.header_font_size || payload.headerFontSize || settings.header_font_size || "sm";
  const bodyFontSize = payload.body_font_size || payload.bodyFontSize || settings.body_font_size || fontSizeChoice || "md";
  const footerFontSize = payload.footer_font_size || payload.footerFontSize || settings.footer_font_size || "sm";

  const showQr = payload.show_qr ?? payload.showQr ?? settings.show_qr ?? false;
  const qrLabel = (payload.qr_label ?? payload.qrLabel ?? settings.qr_label ?? "").trim();

  const storeTitle = (payload.storeName || settings.store_name || "Kebab's Choice").trim().toUpperCase();
  const addressText = payload.branchAddress || payload.address || settings.address;
  const phoneText = payload.phone || settings.phone;
  const headerText = payload.receiptHeader || settings.receipt_header;
  const footerText =
    payload.footerMessage ||
    payload.receiptFooter ||
    settings.receipt_footer ||
    "Terima kasih atas kunjungan Anda!";

  const centered = (text: string, size: number, weight = 500, color = INK, gap = 6) => {
    ctx.font = font(size, weight);
    const scaledSize = s(size);
    for (const line of wrapText(ctx, text, CONTENT_W)) {
      if (draw) {
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        ctx.fillText(line, RECEIPT_IMAGE_WIDTH / 2, y + scaledSize);
      }
      y += scaledSize + gap;
    }
  };

  const row = (
    label: string,
    value: string,
    opts: { size?: number; weight?: number; color?: string; valueColor?: string; mono?: boolean } = {},
  ) => {
    const size = opts.size ?? 20;
    const scaledSize = s(size);
    const weight = opts.weight ?? 500;
    ctx.font = font(size, weight, opts.mono);
    const valueWidth = Math.min(ctx.measureText(value).width, CONTENT_W * 0.62);
    const labelLines = wrapText(ctx, label, CONTENT_W - valueWidth - 14);
    labelLines.forEach((line, idx) => {
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = opts.color ?? INK;
        ctx.fillText(line, PAD_X, y + scaledSize);
        if (idx === 0) {
          ctx.textAlign = "right";
          ctx.fillStyle = opts.valueColor ?? opts.color ?? INK;
          ctx.fillText(value, RECEIPT_IMAGE_WIDTH - PAD_X, y + scaledSize, CONTENT_W * 0.62);
        }
      }
      y += scaledSize + 8;
    });
  };

  const divider = (dashed = true) => {
    y += 6;
    if (draw) {
      ctx.save();
      ctx.strokeStyle = "#222222";
      ctx.lineWidth = 2;
      ctx.setLineDash(dashed ? [9, 7] : []);
      ctx.beginPath();
      ctx.moveTo(PAD_X, y);
      ctx.lineTo(RECEIPT_IMAGE_WIDTH - PAD_X, y);
      ctx.stroke();
      ctx.restore();
    }
    y += 16;
  };

  // ---- 0. Logo (Sized per logo_size: sm / md / lg or custom logo_width_px) ----
  const customLogoW = settings.logo_width_px ? Math.round(settings.logo_width_px * 1.35) : null;
  if (showLogo && logoImg) {
    const maxLogoW = customLogoW || (logoSize === "sm" ? CONTENT_W * 0.38 : logoSize === "lg" ? CONTENT_W * 0.70 : CONTENT_W * 0.52);
    const maxLogoH = customLogoW || (logoSize === "sm" ? 44 : logoSize === "lg" ? 96 : 68);
    const scale = Math.min(
      1,
      maxLogoH / (logoImg.naturalHeight || 65),
      maxLogoW / (logoImg.naturalWidth || 130),
    );
    const drawW = (logoImg.naturalWidth || 130) * scale;
    const drawH = (logoImg.naturalHeight || 65) * scale;
    if (draw) {
      ctx.drawImage(logoImg, (RECEIPT_IMAGE_WIDTH - drawW) / 2, y, drawW, drawH);
    }
    y += drawH + 12;
  }

  // ---- Header: Nama Outlet + Alamat ----
  const storeNameFontPx = settings.store_name_px
    ? Math.round(settings.store_name_px * 1.35)
    : (storeNameSize === "md" ? 26 : 34);
  if (showBusinessName !== false) {
    centered(storeTitle, storeNameFontPx, 800, INK, 8);
  }
  const headerFontPx = settings.header_info_px
    ? Math.round(settings.header_info_px * 1.35)
    : (headerFontSize === "md" ? 20 : 16);
  const effectiveOutletName = resolveActivePosOutletName(
    payload.outletName,
    payload.outletId || settings.outlet_id || null,
  );
  if (effectiveOutletName) centered(`Cabang: ${effectiveOutletName}`, headerFontPx, 600, INK);
  if (showAddress !== false && addressText) centered(addressText, headerFontPx, 400, MUTED);
  if (showPhone !== false && phoneText) centered(`Telp: ${phoneText}`, headerFontPx, 400, MUTED);
  if (headerText) centered(`"${headerText}"`, headerFontPx, 500, MUTED, 8);
  divider();

  // ---- Order meta ----
  const metaFontPx = settings.meta_text_px
    ? Math.round(settings.meta_text_px * 1.5)
    : 18;
  row("No. Order", `#${payload.orderNumber}`, { size: metaFontPx, weight: 700 });
  const queue = payload.customerQueueName || "";
  if (showQueue !== false && queue) row("Antrean", queue, { size: Math.round(metaFontPx * 1.25), weight: 800 });
  if (payload.ojolOrderCode) row("Kode Ojol", String(payload.ojolOrderCode), { size: metaFontPx, weight: 700 });
  row("Tanggal", formatDate(payload.createdAt), { size: metaFontPx });
  if (showCashier !== false && payload.cashierName) row("Kasir", payload.cashierName, { size: metaFontPx });
  if (payload.customerName && payload.customerName !== queue) row("Pelanggan", payload.customerName, { size: metaFontPx });
  if (payload.orderType) {
    const typeLabel = payload.orderType.replace(/_/g, " ").toUpperCase();
    row("Tipe", payload.tableNumber ? `${typeLabel} (Meja ${payload.tableNumber})` : typeLabel, { size: metaFontPx });
  }
  divider();

  // ---- Items (Sized per body_font_size or item_text_px) ----
  const itemTitlePx = settings.item_text_px
    ? Math.round(settings.item_text_px * 1.35)
    : (bodyFontSize === "sm" ? 18 : bodyFontSize === "lg" ? 24 : 21);
  const itemDetailPx = Math.max(14, itemTitlePx - 2);

  for (const item of payload.items || []) {
    const rawName = String(item.name || "").trim();
    const rawVariant = String(item.variant || "").trim();
    const variantAlreadyInName =
      Boolean(rawVariant) && rawName.toLowerCase().includes(rawVariant.toLowerCase());
    ctx.font = font(itemTitlePx, 700);
    for (const line of wrapText(ctx, rawName, CONTENT_W)) {
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = INK;
        ctx.fillText(line, PAD_X, y + itemTitlePx);
      }
      y += itemTitlePx + 7;
    }
    const extra = [
      !variantAlreadyInName ? rawVariant : "",
      item.notes ? `"${item.notes}"` : "",
    ]
      .filter(Boolean)
      .join(" • ");
    if (extra) {
      ctx.font = font(itemDetailPx - 2, 500);
      for (const line of wrapText(ctx, extra, CONTENT_W - 16)) {
        if (draw) {
          ctx.textAlign = "left";
          ctx.fillStyle = MUTED;
          ctx.fillText(line, PAD_X + 16, y + (itemDetailPx - 2));
        }
        y += itemDetailPx + 5;
      }
    }
    row(`  ${item.quantity} x ${formatIdr(item.price)}`, formatIdr(item.subtotal), {
      size: itemDetailPx,
      color: MUTED,
      valueColor: INK,
      mono: true,
    });
    y += 4;
  }
  divider();

  // ---- Totals ----
  if (payload.subtotal !== undefined) row("Subtotal", formatIdr(payload.subtotal));
  if (showDiscount !== false && payload.discountAmount && payload.discountAmount > 0) {
    row("Diskon", `-${formatIdr(payload.discountAmount)}`, { valueColor: "#B91C1C" });
  }
  if (payload.voucherDiscount && payload.voucherDiscount > 0) {
    row(
      `Voucher${payload.voucherCode ? ` (${payload.voucherCode})` : ""}`,
      `-${formatIdr(payload.voucherDiscount)}`,
      { valueColor: "#B91C1C" },
    );
  }
  if (payload.loyaltyDiscount && payload.loyaltyDiscount > 0) {
    row("Tukar Poin", `-${formatIdr(payload.loyaltyDiscount)}`, { valueColor: "#B91C1C" });
  }
  if (payload.serviceChargeAmount && payload.serviceChargeAmount > 0) {
    row("Layanan", `+${formatIdr(payload.serviceChargeAmount)}`);
  }
  if (showTax !== false && payload.taxAmount && payload.taxAmount > 0) {
    const rateLabel = payload.taxRate ? ` (${payload.taxRate}%)` : "";
    const inclusive = payload.taxMode === "inclusive";
    row(
      `${payload.taxName || "PB1"}${rateLabel}${inclusive ? " Include" : ""}`,
      inclusive ? formatIdr(payload.taxAmount) : `+${formatIdr(payload.taxAmount)}`,
    );
  }
  divider(false);
  row("TOTAL", formatIdr(payload.total), { size: 28, weight: 800 });
  row("Metode Bayar", (payload.paymentMethod || "CASH").toUpperCase(), { weight: 600 });
  const isCash = (payload.paymentMethod || "").toUpperCase() === "CASH";
  if (isCash) {
    const cash = payload.cashReceived ?? payload.total;
    const change = payload.changeAmount ?? Math.max(0, cash - payload.total);
    row("Tunai", formatIdr(cash));
    row("Kembalian", formatIdr(change), { weight: 800, size: 22 });
  }

  // ---- Footer ----
  const footerFontPx = settings.footer_text_px
    ? Math.round(settings.footer_text_px * 1.35)
    : (footerFontSize === "md" ? 21 : 17);
  if (showFooter !== false) {
    divider();
    centered(footerText, footerFontPx, 600, INK);
    y += 12;
  }

  // ---- QR Code (Native Real QR) ----
  if (showQr && qrImg) {
    divider();
    const qrSize = settings.qr_size_px ? Math.min(220, Math.round(settings.qr_size_px * 1.1)) : 130;
    if (draw) {
      ctx.drawImage(qrImg, (RECEIPT_IMAGE_WIDTH - qrSize) / 2, y, qrSize, qrSize);
    }
    y += qrSize + 10;
    if (qrLabel) {
      centered(qrLabel, 16, 700, MUTED, 6);
    }
    y += 10;
  }

  return Math.ceil(y);
}

/** Draw the receipt onto a new 580px canvas (browser only). */
export function renderReceiptCanvas(
  payload: ReceiptImagePayload,
  logoImg?: HTMLImageElement | null,
  qrImg?: HTMLImageElement | null,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = RECEIPT_IMAGE_WIDTH;
  canvas.height = 200;
  const measureCtx = canvas.getContext("2d");
  if (!measureCtx) throw new Error("Canvas 2D tidak didukung perangkat ini.");
  const height = layoutReceipt(measureCtx, payload, false, logoImg, qrImg);

  canvas.height = Math.max(240, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D tidak didukung perangkat ini.");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = "alphabetic";
  layoutReceipt(ctx, payload, true, logoImg, qrImg);
  return canvas;
}

/** Preload image helper with timeout guard and whitespace auto-cropping */
async function preloadReceiptLogo(url?: string | null): Promise<HTMLImageElement | null> {
  if (!url || typeof window === "undefined" || typeof Image === "undefined") return null;
  let effectiveUrl = url;
  try {
    const cropped = await cropImageWhitespace(url, 2);
    if (cropped) effectiveUrl = cropped;
  } catch {}
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = effectiveUrl;
  });
}

/** Render the receipt and return it as a PNG `File` named `struk-<orderNumber>.png`. */
export async function buildReceiptPngFile(payload: ReceiptImagePayload): Promise<File> {
  const settings = typeof window !== "undefined" ? getActiveReceiptSettings() : ({} as any);
  const fallbackBusinessLogo = (() => {
    try {
      const raw =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_business_identity")
          : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.logo) return parsed.logo;
      }
    } catch {}
    return null;
  })();
  const targetLogoUrl =
    payload.logoUrl || settings.logo_url || fallbackBusinessLogo || "/logo-brand.png?v=2";
  const showLogo = payload.showLogo ?? settings.show_logo ?? true;

  let logoImg: HTMLImageElement | null = null;
  if (showLogo && targetLogoUrl) {
    try {
      logoImg = await preloadReceiptLogo(targetLogoUrl);
    } catch {
      logoImg = null;
    }
    if (!logoImg && targetLogoUrl !== "/logo-brand.png?v=2") {
      try {
        logoImg = await preloadReceiptLogo("/logo-brand.png?v=2");
      } catch {
        logoImg = null;
      }
    }
  }

  let qrImg: HTMLImageElement | null = null;
  const showQr = payload.show_qr ?? payload.showQr ?? settings.show_qr ?? false;
  const qrUrl = (payload.qr_url ?? payload.qrUrl ?? settings.qr_url ?? "").trim();
  if (showQr && qrUrl) {
    try {
      const dataUrl = await generateQrDataUrl(qrUrl, { width: 240, margin: 1, errorCorrectionLevel: "M" });
      qrImg = await preloadReceiptLogo(dataUrl);
    } catch (qrErr) {
      console.warn("[receipt-image] Failed to generate QR code for PNG:", qrErr);
    }
  }

  const canvas = renderReceiptCanvas(payload, logoImg, qrImg);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Gagal membuat gambar struk."))), "image/png");
  });
  return new File([blob], getReceiptImageFileName(payload.orderNumber), { type: "image/png" });
}

function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function isNativeCapacitor(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

/**
 * "Kirim Struk WA": share the receipt as a real PNG image through the Web Share API
 * (`navigator.share({ files: [pngFile], title: "Struk KebabsChoice" })`).
 * Fallbacks: download PNG + open WhatsApp text chat (desktop), or WhatsApp text only
 * (native WebView / canvas unavailable).
 */
export async function shareReceiptImage(
  payload: ReceiptImagePayload,
  explicitPhone?: string | null,
): Promise<ShareReceiptImageResult> {
  if (typeof window === "undefined") return "text";
  const textPayload: WhatsAppReceiptPayload = {
    ...payload,
    items: (payload.items || []).map((it) => ({
      name: it.variant ? `${it.name} (${it.variant})` : it.name,
      quantity: it.quantity,
      price: it.price,
      subtotal: it.subtotal,
    })),
  };

  let pngFile: File | null = null;
  try {
    pngFile = await buildReceiptPngFile(payload);
  } catch (err) {
    console.warn("[Receipt Image] Gagal render struk PNG, fallback teks WA:", err);
  }

  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
  };
  if (pngFile && typeof nav.share === "function") {
    const shareData: ShareData = { files: [pngFile], title: "Struk KebabsChoice" };
    let canShareFiles = true;
    if (typeof nav.canShare === "function") {
      try {
        canShareFiles = nav.canShare(shareData) || nav.canShare({ files: [pngFile] });
      } catch {
        canShareFiles = false;
      }
    }
    if (canShareFiles) {
      try {
        await nav.share({ files: [pngFile], title: "Struk KebabsChoice" });
        return "shared";
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return "cancelled";
        console.warn("[Receipt Image] navigator.share gagal, fallback:", err);
      }
    }
  }

  // Desktop / browsers without file sharing: save PNG so it can be attached, then open WA chat.
  if (pngFile && !isNativeCapacitor()) {
    downloadFile(pngFile);
    openWhatsAppReceipt(textPayload, normalizeWhatsAppPhone(explicitPhone ?? payload.customerPhone) || undefined);
    return "downloaded";
  }

  openWhatsAppReceipt(textPayload, explicitPhone ?? payload.customerPhone);
  return "text";
}
