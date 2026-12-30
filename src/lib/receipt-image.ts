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
  buildCompactReceiptHeader,
  formatReceiptAmount,
  formatReceiptItem,
  formatReceiptOrderNumber,
  formatReceiptStoreTitle,
  getReceiptItemPriceBreakdown,
  type ReceiptItemInput,
} from "./receipt-format.ts";
import { resolveReceiptOutletIdentity } from "./receipt-outlet-identity.ts";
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
  queueNumber?: string | null;
  /** Logo lebih kecil (~62%) untuk tagihan QRIS WhatsApp */
  compactLogo?: boolean;
}

export type ShareReceiptImageResult = "shared" | "cancelled" | "downloaded" | "failed";

const PAD_X = 22;
const CONTENT_W = RECEIPT_IMAGE_WIDTH - PAD_X * 2;
const FONT_STACK = `"Inter", "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;
const FOREST = "#01420F";
const INK = "#0F172A";
const MUTED = "#64748B";
const RULE = "#E2E8F0";
const TOTAL_STRIP = "#ECF7EE";
const QRIS_BORDER = "#E2E8F0";

const FS_META = 12;
const FS_MAIN = 14;
const FS_TOTAL = 16;
const ACCENT_BAR_H = 4;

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

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** Draws the receipt; when `draw` is false only measures and returns the total height. */
function layoutReceipt(
  ctx: CanvasRenderingContext2D,
  payload: ReceiptImagePayload,
  draw: boolean,
  logoImg?: HTMLImageElement | null,
  qrImg?: HTMLImageElement | null,
): number {
  let y = PAD_X;

  const settings = typeof window !== "undefined" ? getActiveReceiptSettings() : ({} as any);

  const font = (size: number, weight = 500) => `${weight} ${size}px ${FONT_STACK}`;
  const showLogo = payload.showLogo ?? settings.show_logo ?? true;
  const showBusinessName = payload.showBusinessName ?? settings.show_business_name ?? true;
  const showAddress = payload.showAddress ?? settings.show_address ?? true;
  const showPhone = payload.showPhone ?? settings.show_phone ?? true;
  const showCashier = payload.showCashier ?? settings.show_cashier ?? true;
  const showQueue = payload.showQueue ?? settings.show_queue ?? true;
  const showTax = payload.showTax ?? settings.show_tax ?? true;
  const showDiscount = payload.showDiscount ?? settings.show_discount ?? true;
  const showFooter = payload.showFooter ?? settings.show_footer ?? true;

  const showQr = payload.show_qr ?? payload.showQr ?? settings.show_qr ?? false;
  const qrLabel = (payload.qr_label ?? payload.qrLabel ?? settings.qr_label ?? "").trim();

  const receiptIdentity = resolveReceiptOutletIdentity({
    settings,
    businessId: payload.businessId ?? settings.business_id,
    outletId: payload.outletId || settings.outlet_id || null,
    outletNameHint: payload.outletName,
    storeNameHint: payload.storeName,
  });
  const storeTitle = receiptIdentity.storeTitle;
  const phoneText = receiptIdentity.phone || payload.phone || settings.phone || "";
  const addressText =
    receiptIdentity.address ||
    payload.address ||
    payload.branchAddress ||
    settings.address ||
    "";
  const footerText =
    payload.footerMessage ?? payload.receiptFooter ?? settings.receipt_footer ?? "";

  if (draw) {
    ctx.fillStyle = FOREST;
    ctx.fillRect(0, 0, RECEIPT_IMAGE_WIDTH, ACCENT_BAR_H);
  }
  y = ACCENT_BAR_H + 14;

  const centered = (text: string, size: number, weight = 500, color = FOREST, gap = 3) => {
    ctx.font = font(size, weight);
    for (const line of wrapText(ctx, text, CONTENT_W)) {
      if (draw) {
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        ctx.fillText(line, RECEIPT_IMAGE_WIDTH / 2, y + size);
      }
      y += size + gap;
    }
  };

  const twoColRow = (
    left: string,
    right: string,
    size = FS_MAIN,
    weightLeft = 700,
    weightRight = 500,
    colorLeft = FOREST,
    colorRight = INK,
  ) => {
    ctx.font = font(size, weightLeft);
    const rightW = Math.min(ctx.measureText(right).width, CONTENT_W * 0.55);
    const leftMax = Math.max(40, CONTENT_W - rightW - 10);
    const leftLines = wrapText(ctx, left, leftMax);
    leftLines.forEach((line, idx) => {
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = colorLeft;
        ctx.fillText(line, PAD_X, y + size);
        if (idx === 0 && right) {
          ctx.textAlign = "right";
          ctx.fillStyle = colorRight;
          ctx.font = font(size, weightRight);
          ctx.fillText(right, RECEIPT_IMAGE_WIDTH - PAD_X, y + size, CONTENT_W * 0.55);
        }
      }
      y += size + 5;
    });
  };

  const thinRule = () => {
    y += 6;
    if (draw) {
      ctx.strokeStyle = RULE;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD_X, y);
      ctx.lineTo(RECEIPT_IMAGE_WIDTH - PAD_X, y);
      ctx.stroke();
    }
    y += 10;
  };

  const compactLogo = Boolean(payload.compactLogo);
  if (showLogo && logoImg) {
    const maxLogoW = compactLogo ? 58 : 72;
    const maxLogoH = compactLogo ? 30 : 38;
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
    y += drawH + 6;
  }

  if (showBusinessName !== false) centered(storeTitle, FS_MAIN + 1, 700, FOREST, 2);
  if (showPhone !== false && phoneText) centered(phoneText, FS_META, 400, MUTED, 2);
  if (showAddress !== false && addressText) centered(addressText, FS_META, 400, MUTED, 2);
  thinRule();

  const compactHeader = buildCompactReceiptHeader({
    orderNumber: payload.orderNumber,
    createdAt: payload.createdAt,
    orderType: payload.orderType,
    tableNumber: payload.tableNumber,
    customerName: payload.customerName,
    customerQueueName: payload.customerQueueName,
    showCashier: false,
  });
  twoColRow(compactHeader.orderLineLeft, compactHeader.orderLineRight, FS_MAIN, 700, 500, FOREST, INK);
  twoColRow(
    compactHeader.detailLineLeft,
    compactHeader.detailLineRight,
    FS_MAIN,
    600,
    600,
    INK,
    FOREST,
  );
  if (showQueue !== false && (payload.queueNumber || payload.customerQueueName)) {
    twoColRow(
      "Antrean",
      String(payload.queueNumber || payload.customerQueueName || ""),
      FS_META,
      500,
      500,
      MUTED,
      INK,
    );
  }
  if (showCashier !== false && payload.cashierName) {
    twoColRow("Kasir", String(payload.cashierName), FS_META, 500, 500, MUTED, INK);
  }
  thinRule();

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
    ctx.font = font(FS_MAIN, 600);
    const nameMaxWidth = Math.max(50, CONTENT_W - ctx.measureText(mainAmount).width - 12);
    const nameLines = wrapText(ctx, formattedItem.label, nameMaxWidth);
    for (let lineIndex = 0; lineIndex < nameLines.length; lineIndex++) {
      const line = nameLines[lineIndex]!;
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = FOREST;
        ctx.fillText(line, PAD_X, y + FS_MAIN);
        if (lineIndex === 0) {
          ctx.textAlign = "right";
          ctx.fillStyle = INK;
          ctx.fillText(mainAmount, RECEIPT_IMAGE_WIDTH - PAD_X, y + FS_MAIN);
        }
      }
      y += FS_MAIN + 6;
    }
    for (const modifier of formattedItem.modifiers) {
      const addonAmount = addonAmounts.get(modifier.toLowerCase());
      const amountLabel = addonAmount === undefined ? "" : `+${formatReceiptAmount(addonAmount)}`;
      ctx.font = font(FS_META, 400);
      const modifierWidth = Math.max(
        50,
        CONTENT_W - 14 - (amountLabel ? ctx.measureText(amountLabel).width + 8 : 0),
      );
      const modifierLines = wrapText(ctx, modifier, modifierWidth);
      for (let lineIndex = 0; lineIndex < modifierLines.length; lineIndex++) {
        const line = modifierLines[lineIndex]!;
        if (draw) {
          ctx.textAlign = "left";
          ctx.fillStyle = MUTED;
          ctx.fillText(`- ${line}`, PAD_X + 8, y + FS_META);
          if (lineIndex === 0 && amountLabel) {
            ctx.textAlign = "right";
            ctx.fillText(amountLabel, RECEIPT_IMAGE_WIDTH - PAD_X, y + FS_META);
          }
        }
        y += FS_META + 4;
      }
    }
    y += 6;
  }

  if (showDiscount !== false && payload.discountAmount && payload.discountAmount > 0) {
    twoColRow("Diskon", `-${formatIdr(payload.discountAmount)}`, FS_META, 500, 600, MUTED, INK);
  }
  if (showTax !== false && payload.taxAmount && payload.taxAmount > 0) {
    const taxLabel = payload.taxName ? String(payload.taxName) : "Pajak";
    twoColRow(taxLabel, formatIdr(payload.taxAmount), FS_META, 500, 600, MUTED, INK);
  }

  const payMethodRaw = String(payload.paymentMethod || "cash").trim();
  const payMethodLabel = /^cash$/i.test(payMethodRaw) ? "Tunai" : "QRIS";
  const statusRaw = String(payload.paymentStatus || "").trim().toLowerCase();
  const isPaid =
    statusRaw === "paid" ||
    statusRaw === "lunas" ||
    (!statusRaw && payMethodLabel === "Tunai");
  const isPendingPayment =
    statusRaw === "pending" ||
    statusRaw === "pending_payment" || statusRaw === "awaiting_payment" ||
    (!isPaid && payMethodLabel === "QRIS");
  const statusLabel = isPendingPayment ? "Menunggu Pembayaran" : "LUNAS";

  const stripPadY = 12;
  const stripPadX = 14;
  const stripInnerH = stripPadY * 2 + FS_TOTAL + 8 + FS_META;
  const stripY = y + 6;
  if (draw) {
    roundedRectPath(ctx, PAD_X, stripY, CONTENT_W, stripInnerH, 10);
    ctx.fillStyle = TOTAL_STRIP;
    ctx.fill();
  }
  let innerY = stripY + stripPadY;
  ctx.font = font(FS_TOTAL, 800);
  if (draw) {
    ctx.textAlign = "left";
    ctx.fillStyle = FOREST;
    ctx.fillText("TOTAL", PAD_X + stripPadX, innerY + FS_TOTAL);
    ctx.textAlign = "right";
    ctx.fillText(formatIdr(payload.total), RECEIPT_IMAGE_WIDTH - PAD_X - stripPadX, innerY + FS_TOTAL);
  }
  innerY += FS_TOTAL + 10;
  ctx.font = font(FS_META, 500);
  if (draw) {
    ctx.textAlign = "left";
    ctx.fillStyle = FOREST;
    ctx.fillText(`Metode: ${payMethodLabel}`, PAD_X + stripPadX, innerY + FS_META);
    ctx.textAlign = "right";
    ctx.fillText(statusLabel, RECEIPT_IMAGE_WIDTH - PAD_X - stripPadX, innerY + FS_META);
  }
  y = stripY + stripInnerH + 10;

  if (payMethodLabel === "Tunai" && isPaid) {
    const cash = payload.cashReceived ?? payload.total;
    const change = payload.changeAmount ?? Math.max(0, cash - payload.total);
    twoColRow("Tunai", formatIdr(cash), FS_MAIN, 500, 600, INK, INK);
    twoColRow("Kembalian", formatIdr(change), FS_MAIN, 600, 700, FOREST, FOREST);
    if (draw) {
      ctx.textAlign = "center";
      ctx.font = font(FS_META, 500);
      ctx.fillStyle = MUTED;
      ctx.fillText("Terima kasih", RECEIPT_IMAGE_WIDTH / 2, y + FS_META);
    }
    y += FS_META + 10;
  }

  const qrisPayloadRaw = String(payload.qrisPayload ?? payload.qris_payload ?? "").trim();
  const showPaymentQris =
    Boolean(qrisPayloadRaw) && (payload.includePaymentQris === true || isPendingPayment);
  const qrImgToDraw = showPaymentQris && qrImg ? qrImg : showQr && qrImg ? qrImg : null;
  if (qrImgToDraw && showPaymentQris) {
    const qrSize = 196;
    const boxPad = 14;
    const caption = "Scan QRIS untuk pembayaran";
    const boxW = qrSize + boxPad * 2;
    const boxH = boxPad + FS_META + 8 + qrSize + boxPad;
    const boxX = (RECEIPT_IMAGE_WIDTH - boxW) / 2;
    const boxY = y + 4;
    const captionBaseline = boxY + boxPad + FS_META;
    const qrTop = captionBaseline + 8;
    if (draw) {
      roundedRectPath(ctx, boxX, boxY, boxW, boxH, 12);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = QRIS_BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = font(FS_META, 500);
      ctx.fillStyle = MUTED;
      ctx.textAlign = "center";
      ctx.fillText(caption, RECEIPT_IMAGE_WIDTH / 2, captionBaseline);
      ctx.drawImage(qrImgToDraw, (RECEIPT_IMAGE_WIDTH - qrSize) / 2, qrTop, qrSize, qrSize);
    }
    y = boxY + boxH + 8;
    if (draw) {
      ctx.textAlign = "center";
      ctx.font = font(FS_META, 500);
      ctx.fillStyle = MUTED;
      ctx.fillText("Terima kasih", RECEIPT_IMAGE_WIDTH / 2, y + FS_META);
    }
    y += FS_META + 8;
  } else if (!showPaymentQris && payMethodLabel === "Tunai") {
    // Terima kasih already printed for paid cash
  } else if (qrImgToDraw) {
    const qrSize = 120;
    if (draw) ctx.drawImage(qrImgToDraw, (RECEIPT_IMAGE_WIDTH - qrSize) / 2, y, qrSize, qrSize);
    y += qrSize + 6;
    if (qrLabel) centered(qrLabel, FS_META, 500, MUTED, 3);
  }

  if (showFooter !== false && footerText) {
    thinRule();
    centered(footerText, FS_META, 400, MUTED, 3);
  }

  return Math.ceil(y + PAD_X);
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
