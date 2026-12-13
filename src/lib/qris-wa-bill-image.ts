import { generateQrDataUrl } from "./qr-tools.ts";
import { sharePngFile } from "./image-share.ts";
import { getQrisMerchantName } from "./qris-emv.ts";
import {
  formatReceiptAmount,
  formatReceiptItem,
  getReceiptItemPriceBreakdown,
  type ReceiptItemInput,
} from "./receipt-format.ts";

const CARD_W = 580;
const PAD = 28;
const BRAND = "#15803D";
const SLATE = "#F8FAFC";
const BORDER = "#E2E8F0";
const INK = "#0F172A";
const MUTED = "#475569";

export type QrisWaBillItem = {
  name: string;
  quantity: number;
  subtotal: number;
  price?: number;
  unit_base_price?: number | null;
  selected_modifiers?: ReceiptItemInput["selected_modifiers"];
  selected_addons?: ReceiptItemInput["selected_addons"];
  selected_variant_groups?: ReceiptItemInput["selected_variant_groups"];
  selected_options?: ReceiptItemInput["selected_options"];
};

export type QrisWaBillPayload = {
  outletName: string;
  orderNumber: string;
  customerName?: string | null;
  customerPhone?: string | null;
  items: QrisWaBillItem[];
  grandTotal: number;
  qrisPayload: string;
};

function formatIdr(n: number): string {
  return `Rp ${Math.round(n).toLocaleString("id-ID")}`;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let line = words[0]!;
  for (let i = 1; i < words.length; i++) {
    const tryLine = `${line} ${words[i]}`;
    if (ctx.measureText(tryLine).width <= maxW) line = tryLine;
    else {
      lines.push(line);
      line = words[i]!;
    }
  }
  lines.push(line);
  return lines;
}

async function loadQrImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Gagal memuat QR"));
    img.src = dataUrl;
  });
}

/**
 * Kartu digital QRIS WhatsApp dengan identitas outlet, rincian belanja,
 * merchant EMVCo, dan ruang putih yang cukup di sekitar kode QR.
 */
function layoutBill(
  ctx: CanvasRenderingContext2D,
  payload: QrisWaBillPayload,
  qrImg: HTMLImageElement | null,
  draw: boolean,
): number {
  const contentW = CARD_W - PAD * 2;
  const font = (size: number, weight = 600) =>
    `${weight} ${size}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  const storeName = String(payload.outletName || "Outlet").trim();
  const merchantName = getQrisMerchantName(payload.qrisPayload);
  const merchantDiffers = Boolean(merchantName) && merchantName.toLocaleLowerCase() !== storeName.toLocaleLowerCase();

  ctx.font = font(18, 700);
  const outletLines = wrapText(ctx, storeName, contentW);
  let headerCursor = 32;
  const brandBaseline = headerCursor;
  headerCursor += 28;
  const outletStart = headerCursor + 14;
  headerCursor = outletStart + outletLines.length * 22 + 5;
  const paymentBaseline = headerCursor + 15;
  headerCursor += 24;
  const orderBaseline = headerCursor + 14;
  headerCursor += 22;
  const headerHeight = headerCursor + 10;

  if (draw) {
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, CARD_W, ctx.canvas.height);
    ctx.fillStyle = BRAND;
    ctx.fillRect(0, 0, CARD_W, headerHeight);
    ctx.textAlign = "center";
    ctx.fillStyle = "#FFFFFF";
    ctx.font = font(21, 800);
    ctx.fillText("Kebab's Choice", CARD_W / 2, brandBaseline);
    ctx.font = font(18, 700);
    outletLines.forEach((line, index) => ctx.fillText(line, CARD_W / 2, outletStart + index * 22));
    ctx.font = font(14, 800);
    ctx.fillText("PEMBAYARAN QRIS", CARD_W / 2, paymentBaseline);
    ctx.font = font(13, 600);
    ctx.fillText(`No. Order ${payload.orderNumber}`, CARD_W / 2, orderBaseline);
  }

  let y = headerHeight + 20;
  const summaryTop = y;
  const itemBlocks = (payload.items || []).map((item) => {
    const quantity = Number(item.quantity) || 1;
    const formattedItem = formatReceiptItem({ ...item, quantity });
    const breakdown = getReceiptItemPriceBreakdown(item);
    const addonAmounts = new Map(
      breakdown.addons.map((addon) => [addon.name.toLocaleLowerCase(), addon.amount]),
    );
    ctx.font = font(15, 700);
    const nameLines = wrapText(ctx, `${quantity} × ${formattedItem.label}`, contentW - 140);
    const modifiers = formattedItem.modifiers.map((modifier) => {
      const amount = addonAmounts.get(modifier.toLocaleLowerCase());
      const amountLabel = amount === undefined ? "" : `+${formatReceiptAmount(amount)}`;
      ctx.font = font(13, 500);
      const maxWidth = contentW - 44 - (amountLabel ? ctx.measureText(amountLabel).width + 16 : 0);
      return {
        lines: wrapText(ctx, `+ ${modifier}`, maxWidth),
        amountLabel,
      };
    });
    return {
      nameLines,
      mainAmount: formatReceiptAmount(breakdown.mainAmount),
      modifiers,
    };
  });

  let itemY = summaryTop + 48;
  const itemPositions = itemBlocks.map((block) => {
    const top = itemY;
    itemY += block.nameLines.length * 21;
    for (const modifier of block.modifiers) itemY += modifier.lines.length * 18;
    itemY += 10;
    return top;
  });
  const totalTop = itemY + 2;
  const summaryHeight = totalTop - summaryTop + 60;

  if (draw) {
    ctx.fillStyle = SLATE;
    ctx.fillRect(PAD, summaryTop, contentW, summaryHeight);
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD, summaryTop, contentW, summaryHeight);
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.font = font(14, 800);
    ctx.fillText("RINGKASAN PESANAN", PAD + 16, summaryTop + 27);

    itemBlocks.forEach((block, index) => {
      let rowY = itemPositions[index]!;
      ctx.font = font(15, 700);
      ctx.fillStyle = INK;
      ctx.textAlign = "left";
      block.nameLines.forEach((line, lineIndex) => ctx.fillText(line, PAD + 16, rowY + 16 + lineIndex * 21));
      ctx.textAlign = "right";
      ctx.fillText(block.mainAmount, CARD_W - PAD - 16, rowY + 16);
      rowY += block.nameLines.length * 21;
      for (const modifier of block.modifiers) {
        ctx.font = font(13, 500);
        ctx.fillStyle = MUTED;
        ctx.textAlign = "left";
        modifier.lines.forEach((line, lineIndex) => ctx.fillText(line, PAD + 28, rowY + 14 + lineIndex * 18));
        if (modifier.amountLabel) {
          ctx.textAlign = "right";
          ctx.fillText(modifier.amountLabel, CARD_W - PAD - 16, rowY + 14);
        }
        rowY += modifier.lines.length * 18;
      }
    });

    ctx.strokeStyle = BORDER;
    ctx.beginPath();
    ctx.moveTo(PAD + 16, totalTop);
    ctx.lineTo(CARD_W - PAD - 16, totalTop);
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.fillStyle = BRAND;
    ctx.font = font(16, 800);
    ctx.fillText("TOTAL", PAD + 16, totalTop + 38);
    ctx.textAlign = "right";
    ctx.fillStyle = INK;
    ctx.font = font(24, 800);
    ctx.fillText(formatIdr(payload.grandTotal), CARD_W - PAD - 16, totalTop + 40);
  }
  y = summaryTop + summaryHeight + 20;

  if (qrImg) {
    const qrisTop = y;
    const merchantLines = merchantDiffers
      ? [`Nama toko: ${storeName}`, `Merchant QRIS: ${merchantName}`]
      : [`Merchant QRIS: ${merchantName || storeName}`];
    ctx.font = font(13, 600);
    const wrappedMerchantLines = merchantLines.flatMap((line) => wrapText(ctx, line, contentW - 36));
    const qrSize = 236;
    const qrTop = qrisTop + 54 + wrappedMerchantLines.length * 19;
    const cardHeight = qrTop - qrisTop + qrSize + 18;
    if (draw) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(PAD, qrisTop, contentW, cardHeight);
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 2;
      ctx.strokeRect(PAD, qrisTop, contentW, cardHeight);
      ctx.textAlign = "center";
      ctx.fillStyle = BRAND;
      ctx.font = font(20, 800);
      ctx.fillText("QRIS", CARD_W / 2, qrisTop + 28);
      ctx.fillStyle = INK;
      ctx.font = font(13, 600);
      wrappedMerchantLines.forEach((line, index) => ctx.fillText(line, CARD_W / 2, qrisTop + 50 + index * 19));
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect((CARD_W - qrSize - 20) / 2, qrTop - 8, qrSize + 20, qrSize + 20);
      ctx.drawImage(qrImg, (CARD_W - qrSize) / 2, qrTop, qrSize, qrSize);
    }
    y = qrisTop + cardHeight + 20;
  }

  ctx.font = font(14, 500);
  const footerLines = [
    "Scan dengan e-wallet atau Mobile Banking",
    "Setelah pembayaran selesai, pesanan akan diproses.",
  ].flatMap((line) => wrapText(ctx, line, contentW));
  footerLines.forEach((line, index) => {
    if (draw) {
      ctx.textAlign = "center";
      ctx.fillStyle = MUTED;
      ctx.fillText(line, CARD_W / 2, y + 15 + index * 21);
    }
  });
  y += footerLines.length * 21 + 10;
  return Math.ceil(y + PAD);
}

export async function buildQrisWaBillPngFile(payload: QrisWaBillPayload): Promise<File> {
  if (typeof document === "undefined") throw new Error("Canvas hanya tersedia di browser.");
  const qrDataUrl = await generateQrDataUrl(payload.qrisPayload, { width: 480, margin: 4 });
  const qrImg = await loadQrImage(qrDataUrl);

  const measure = document.createElement("canvas");
  measure.width = CARD_W;
  measure.height = 100;
  const mctx = measure.getContext("2d");
  if (!mctx) throw new Error("Canvas 2D tidak didukung.");
  const height = layoutBill(mctx, payload, qrImg, false);

  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = Math.max(320, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D tidak didukung.");
  layoutBill(ctx, payload, qrImg, true);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Gagal ekspor PNG"))), "image/png");
  });
  const safeNo = String(payload.orderNumber || "order").replace(/[^a-zA-Z0-9_-]/g, "_");
  return new File([blob], `pembayaran-qris-${safeNo}.png`, { type: "image/png" });
}

export async function shareQrisWaBillImage(payload: QrisWaBillPayload) {
  const file = await buildQrisWaBillPngFile(payload);
  // Tombol ini khusus "Bagikan ke WhatsApp": di APK arahkan langsung ke WA
  // (Intent ACTION_SEND via FileProvider), fallback ke chooser Android.
  return sharePngFile(file, "Pembayaran QRIS KebabsChoice", { androidTarget: "whatsapp" });
}

/** Validates EMV payload has static POI and amount tag (no unique-code surcharge). */
export function validateWaQrisBillPayload(payload: string, expectedAmount: number): boolean {
  const body = String(payload || "").trim();
  if (!body.startsWith("000201")) return false;
  if (!body.includes("010211")) return false;
  const idx = body.indexOf("54");
  if (idx < 0) return false;
  const len = parseInt(body.slice(idx + 2, idx + 4), 10);
  if (!Number.isFinite(len) || len <= 0) return false;
  const amtStr = body.slice(idx + 4, idx + 4 + len);
  const parsed = Number(amtStr);
  return Math.round(parsed) === Math.round(expectedAmount);
}
