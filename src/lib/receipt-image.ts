/**
 * Render a thermal-style receipt onto an HTML5 <canvas> (580px wide, crisp white
 * background) and export it as a real PNG `File` so it can be shared to WhatsApp
 * as an IMAGE via the Web Share API (Android tablet: Bagikan -> WhatsApp).
 */
import { sharePngFile } from "@/lib/image-share";
import type { WhatsAppReceiptPayload } from "@/lib/whatsapp-receipt";
import {
  getActiveReceiptSettings,
  resolveActivePosOutletName,
} from "./receipt-settings-cache.ts";
import { generateQrDataUrl } from "./qr-tools";
import { cropImageWhitespace } from "./receipt-image-crop.ts";
import {
  formatReceiptAmount,
  formatReceiptItem,
  formatReceiptOrderNumber,
  formatReceiptStoreTitle,
  getReceiptItemPriceBreakdown,
  type ReceiptItemInput,
} from "./receipt-format.ts";
import { clipCanvasForLogoShape } from "./receipt-normalize.ts";

export const RECEIPT_IMAGE_WIDTH = 580;

export interface ReceiptImageItem extends ReceiptItemInput {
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
  /** EMV QRIS dinamis (nominal otomatis) untuk tagihan menunggu bayar */
  qrisPayload?: string | null;
  qris_payload?: string | null;
  paymentStatus?: string | null;
  includePaymentQris?: boolean;
  menu_text_size?: string;
  /** Logo lebih kecil (~62%) untuk tagihan QRIS WhatsApp */
  compactLogo?: boolean;
}

export type ShareReceiptImageResult = "shared" | "cancelled" | "downloaded" | "failed";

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

  const effectiveOutletName = resolveActivePosOutletName(
    payload.outletName,
    payload.outletId || settings.outlet_id || null,
  );
  const storeTitle = formatReceiptStoreTitle(
    payload.storeName ?? settings.store_name ?? "",
    effectiveOutletName,
  );
  const addressText = payload.branchAddress ?? payload.address ?? settings.address ?? "";
  const phoneText = payload.phone ?? settings.phone ?? "";
  const headerText = payload.receiptHeader ?? settings.receipt_header ?? "";
  const footerText =
    payload.footerMessage ??
    payload.receiptFooter ??
    settings.receipt_footer ??
    "";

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
    const logoScaleWa = payload.compactLogo ? 0.62 : 1;
    const baseMaxLogoW = customLogoW || (logoSize === "sm" ? CONTENT_W * 0.38 : logoSize === "lg" ? CONTENT_W * 0.7 : CONTENT_W * 0.52);
    const baseMaxLogoH = customLogoW || (logoSize === "sm" ? 44 : logoSize === "lg" ? 96 : 68);
    const maxLogoW = baseMaxLogoW * logoScaleWa;
    const maxLogoH = baseMaxLogoH * logoScaleWa;
    const scale = Math.min(
      1,
      maxLogoH / (logoImg.naturalHeight || 65),
      maxLogoW / (logoImg.naturalWidth || 130),
    );
    const drawW = (logoImg.naturalWidth || 130) * scale;
    const drawH = (logoImg.naturalHeight || 65) * scale;
    const dx = (RECEIPT_IMAGE_WIDTH - drawW) / 2;
    if (draw) {
      ctx.save();
      clipCanvasForLogoShape(ctx, dx, y, drawW, drawH, settings.logo_shape);
      ctx.drawImage(logoImg, dx, y, drawW, drawH);
      ctx.restore();
    }
    y += drawH + 4;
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
  if (showAddress !== false && addressText) centered(addressText, headerFontPx, 400, MUTED);
  if (showPhone !== false && phoneText) centered(`Telp: ${phoneText}`, headerFontPx, 400, MUTED);
  if (headerText) centered(`"${headerText}"`, headerFontPx, 500, MUTED, 8);
  divider();

  // ---- Order meta ----
  const metaFontPx = settings.meta_text_px
    ? Math.round(settings.meta_text_px * 1.5)
    : 18;
  row("No. Order", formatReceiptOrderNumber(payload.orderNumber), { size: metaFontPx, weight: 700 });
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
  const menuTextLarge = String((settings as { menu_text_size?: string }).menu_text_size || "normal").toLowerCase() === "large";
  const itemTitlePxBase = settings.item_text_px
    ? Math.round(settings.item_text_px * 1.35)
    : (bodyFontSize === "sm" ? 18 : bodyFontSize === "lg" ? 24 : 21);
  const itemTitlePx = menuTextLarge ? Math.round(itemTitlePxBase * 1.22) : itemTitlePxBase;
  const itemDetailPx = Math.max(14, itemTitlePx - 2);

  for (const item of payload.items || []) {
    const formattedItem = formatReceiptItem({
      ...item,
      variantName: item.variant ?? item.variantName,
    });
    const priceBreakdown = getReceiptItemPriceBreakdown(item);
    const addonAmounts = new Map(
      priceBreakdown.addons.map((addon) => [addon.name.toLowerCase(), addon.amount]),
    );
    const mainAmount = formatReceiptAmount(priceBreakdown.mainAmount);
    ctx.font = font(itemTitlePx, 800);
    const nameMaxWidth = Math.max(50, CONTENT_W - ctx.measureText(mainAmount).width - 14);
    const nameLines = wrapText(ctx, formattedItem.label, nameMaxWidth);
    for (let lineIndex = 0; lineIndex < nameLines.length; lineIndex++) {
      const line = nameLines[lineIndex]!;
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = INK;
        ctx.fillText(line, PAD_X, y + itemTitlePx);
        if (lineIndex === 0) {
          ctx.textAlign = "right";
          ctx.fillText(mainAmount, RECEIPT_IMAGE_WIDTH - PAD_X, y + itemTitlePx);
        }
      }
      y += itemTitlePx + 7;
    }
    for (const modifier of formattedItem.modifiers) {
      const addonAmount = addonAmounts.get(modifier.toLowerCase());
      const amountLabel = addonAmount === undefined ? "" : `+${formatReceiptAmount(addonAmount)}`;
      ctx.font = font(itemDetailPx - 2, 500);
      const modifierWidth = Math.max(
        50,
        CONTENT_W - 16 - (amountLabel ? ctx.measureText(amountLabel).width + 12 : 0),
      );
      const modifierLines = wrapText(ctx, modifier, modifierWidth);
      for (let lineIndex = 0; lineIndex < modifierLines.length; lineIndex++) {
        const line = modifierLines[lineIndex]!;
        if (draw) {
          ctx.textAlign = "left";
          ctx.fillStyle = MUTED;
          ctx.fillText(`  - ${line}`, PAD_X + 16, y + (itemDetailPx - 2));
          if (lineIndex === 0 && amountLabel) {
            ctx.textAlign = "right";
            ctx.fillText(amountLabel, RECEIPT_IMAGE_WIDTH - PAD_X, y + (itemDetailPx - 2));
          }
        }
        y += itemDetailPx + 5;
      }
    }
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
  const payMethod = String(payload.paymentMethod || "CASH").toUpperCase();
  row("Metode Bayar", payMethod, { weight: 600 });
  const statusRaw = String(payload.paymentStatus || "").trim().toLowerCase();
  const isPaid =
    statusRaw === "paid" ||
    statusRaw === "lunas" ||
    (!statusRaw && payMethod !== "QRIS" && payMethod !== "PENDING");
  const isPendingPayment =
    statusRaw === "pending" ||
    statusRaw === "pending_payment" ||
    statusRaw === "awaiting_payment" ||
    (!isPaid && (payMethod === "QRIS" || statusRaw === ""));
  if (isPendingPayment) {
    row("Status", "MENUNGGU PEMBAYARAN", { weight: 800, size: 22, valueColor: "#B45309" });
  } else {
    row("Status", "LUNAS", { weight: 800, size: 22, valueColor: "#15803D" });
  }
  const isCash = payMethod === "CASH" && isPaid;
  if (isCash) {
    const cash = payload.cashReceived ?? payload.total;
    const change = payload.changeAmount ?? Math.max(0, cash - payload.total);
    row("Tunai", formatIdr(cash));
    row("Kembalian", formatIdr(change), { weight: 800, size: 22 });
  }

  // ---- QR Code (QRIS pembayaran di atas footer "Terima kasih") ----
  const qrisPayloadRaw = String(payload.qrisPayload ?? payload.qris_payload ?? "").trim();
  const showPaymentQris =
    Boolean(qrisPayloadRaw) &&
    (payload.includePaymentQris === true || isPendingPayment);
  const qrImgToDraw = showPaymentQris && qrImg ? qrImg : showQr && qrImg ? qrImg : null;
  if (qrImgToDraw) {
    divider();
    if (showPaymentQris) {
      centered("Scan QRIS di bawah untuk pembayaran", 17, 700, INK, 6);
    }
    const qrSize = settings.qr_size_px
      ? Math.min(280, Math.round(settings.qr_size_px * 1.25))
      : showPaymentQris
        ? 280
        : 130;
    if (draw) {
      ctx.drawImage(qrImgToDraw, (RECEIPT_IMAGE_WIDTH - qrSize) / 2, y, qrSize, qrSize);
    }
    y += qrSize + 10;
    const labelBelow = showPaymentQris ? "" : qrLabel;
    if (labelBelow) {
      centered(labelBelow, 16, 700, MUTED, 6);
    }
    y += 10;
  }

  // ---- Footer ----
  const footerFontPx = settings.footer_text_px
    ? Math.round(settings.footer_text_px * 1.35)
    : (footerFontSize === "md" ? 21 : 17);
  if (showFooter !== false && footerText) {
    divider();
    centered(footerText, footerFontPx, 600, INK);
    y += 12;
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
  const qrisPayload = String(payload.qrisPayload ?? payload.qris_payload ?? "").trim();
  const statusRaw = String(payload.paymentStatus || "").trim().toLowerCase();
  const payMethod = String(payload.paymentMethod || "").toUpperCase();
  const pending =
    statusRaw === "pending" ||
    statusRaw === "pending_payment" ||
    statusRaw === "awaiting_payment" ||
    payMethod === "QRIS" && statusRaw !== "paid" && statusRaw !== "lunas";
  const qrTarget =
    qrisPayload && (payload.includePaymentQris === true || pending)
      ? qrisPayload
      : showQr && qrUrl
        ? qrUrl
        : "";
  if (qrTarget) {
    try {
      const dataUrl = await generateQrDataUrl(qrTarget, {
        width: qrisPayload ? 480 : 240,
        margin: qrisPayload ? 2 : 1,
        errorCorrectionLevel: "M",
      });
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

/**
 * "Kirim Struk WA": share locked PNG via native Android bridge (APK), Web Share
 * API, or download — never editable text.
 *
 * Di APK, `navigator.share({ files })` di dalam WebView sering gagal sehingga
 * WhatsApp tidak pernah terbuka; `sharePngFile` memakai Intent.ACTION_SEND +
 * FileProvider di sana. Tombol ini memang tombol WhatsApp, jadi target native
 * diarahkan ke WhatsApp (fallback otomatis ke chooser bila WA tidak terpasang).
 */
export async function shareReceiptImage(
  payload: ReceiptImagePayload,
  _explicitPhone?: string | null,
): Promise<ShareReceiptImageResult> {
  if (typeof window === "undefined") return "failed";
  void _explicitPhone;

  let pngFile: File;
  try {
    pngFile = await buildReceiptPngFile(payload);
  } catch (err) {
    console.warn("[Receipt Image] Gagal render struk PNG:", err);
    return "failed";
  }

  const res = await sharePngFile(pngFile, "Struk KebabsChoice", {
    androidTarget: "whatsapp",
  });
  if (res === "failed") return "failed";
  return res;
}
