import { generateQrDataUrl } from "./qr-tools.ts";
import { sharePngFile } from "./image-share.ts";
import {
  formatReceiptAmount,
  formatReceiptItem,
  getReceiptItemPriceBreakdown,
  type ReceiptItemInput,
} from "./receipt-format.ts";

const CARD_W = 580;
const PAD = 28;
const BRAND = "#15803D";
const CREAM = "#F5F0DC";
const INK = "#1A1A1A";
const MUTED = "#5C5C5C";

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
 * Tata letak poster QRIS WhatsApp yang sengaja dibuat sesederhana mungkin:
 * nama outlet -> nomor order -> rincian item -> TOTAL -> QRIS -> satu kalimat
 * penutup. Tanpa istilah teknis EMV maupun catatan "gambar terkunci" supaya
 * pelanggan langsung paham apa yang harus dibayar.
 */
function layoutBill(
  ctx: CanvasRenderingContext2D,
  payload: QrisWaBillPayload,
  qrImg: HTMLImageElement | null,
  draw: boolean,
): number {
  const contentW = CARD_W - PAD * 2;
  let y = PAD;

  const font = (size: number, weight = 600) =>
    `${weight} ${size}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;

  if (draw) {
    ctx.fillStyle = CREAM;
    ctx.fillRect(0, 0, CARD_W, 2400);
    ctx.fillStyle = BRAND;
    ctx.fillRect(0, 0, CARD_W, 8);
  }
  y += 16;

  // Judul tunggal.
  ctx.font = font(30, 800);
  if (draw) {
    ctx.fillStyle = BRAND;
    ctx.textAlign = "center";
    ctx.fillText("PEMBAYARAN QRIS", CARD_W / 2, y + 30);
  }
  y += 46;

  // Nama outlet.
  ctx.font = font(20, 700);
  for (const line of wrapText(ctx, payload.outletName || "Outlet", contentW)) {
    if (draw) {
      ctx.textAlign = "center";
      ctx.fillStyle = INK;
      ctx.fillText(line, CARD_W / 2, y + 18);
    }
    y += 26;
  }

  // Nomor order.
  ctx.font = font(15, 500);
  if (draw) {
    ctx.textAlign = "center";
    ctx.fillStyle = MUTED;
    ctx.fillText(`No. Order ${payload.orderNumber}`, CARD_W / 2, y + 14);
  }
  y += 26;

  y += 6;
  if (draw) {
    ctx.strokeStyle = "#D4D4D4";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(CARD_W - PAD, y);
    ctx.stroke();
  }
  y += 18;

  // Rincian item: nama di kiri, subtotal di kanan, satu blok per item.
  for (const item of payload.items || []) {
    const qty = Number(item.quantity) || 1;
    const formattedItem = formatReceiptItem({ ...item, quantity: qty });
    const priceBreakdown = getReceiptItemPriceBreakdown(item);
    const addonAmounts = new Map(
      priceBreakdown.addons.map((addon) => [addon.name.toLowerCase(), addon.amount]),
    );
    const mainAmount = formatReceiptAmount(priceBreakdown.mainAmount);
    ctx.font = font(16, 800);
    const nameMaxWidth = Math.max(90, contentW - ctx.measureText(mainAmount).width - 16);
    const nameLines = wrapText(ctx, formattedItem.label, nameMaxWidth);
    const startY = y;
    let nameY = y;
    for (let lineIndex = 0; lineIndex < nameLines.length; lineIndex++) {
      const line = nameLines[lineIndex]!;
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = INK;
        ctx.fillText(line, PAD, nameY + 15);
        if (lineIndex === 0) {
          ctx.textAlign = "right";
          ctx.fillText(mainAmount, CARD_W - PAD, startY + 15);
        }
      }
      nameY += 21;
    }
    for (const modifier of formattedItem.modifiers) {
      const addonAmount = addonAmounts.get(modifier.toLowerCase());
      const amountLabel = addonAmount === undefined ? "" : `+${formatReceiptAmount(addonAmount)}`;
      ctx.font = font(14, 500);
      const modifierWidth = Math.max(
        90,
        contentW - 20 - (amountLabel ? ctx.measureText(amountLabel).width + 12 : 0),
      );
      const modifierLines = wrapText(ctx, modifier, modifierWidth);
      for (let lineIndex = 0; lineIndex < modifierLines.length; lineIndex++) {
        const line = modifierLines[lineIndex]!;
        if (draw) {
          ctx.textAlign = "left";
          ctx.fillStyle = MUTED;
          ctx.fillText(`  - ${line}`, PAD + 12, nameY + 14);
          if (lineIndex === 0 && amountLabel) {
            ctx.textAlign = "right";
            ctx.fillText(amountLabel, CARD_W - PAD, nameY + 14);
          }
        }
        nameY += 19;
      }
    }
    y = nameY + 6;
  }

  y += 6;
  if (draw) {
    ctx.strokeStyle = BRAND;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(CARD_W - PAD, y);
    ctx.stroke();
  }
  y += 16;

  // TOTAL: satu baris tebal yang mendominasi kartu.
  ctx.font = font(18, 700);
  if (draw) {
    ctx.textAlign = "left";
    ctx.fillStyle = MUTED;
    ctx.fillText("TOTAL", PAD, y + 20);
  }
  ctx.font = font(26, 800);
  if (draw) {
    ctx.textAlign = "right";
    ctx.fillStyle = INK;
    ctx.fillText(formatIdr(payload.grandTotal), CARD_W - PAD, y + 22);
  }
  y += 42;

  if (qrImg) {
    y += 8;
    const qrSize = 260;
    const boxSize = qrSize + 28;
    if (draw) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect((CARD_W - boxSize) / 2, y - 8, boxSize, boxSize);
      ctx.strokeStyle = "#D4D4D4";
      ctx.lineWidth = 1;
      ctx.strokeRect((CARD_W - boxSize) / 2, y - 8, boxSize, boxSize);
      ctx.drawImage(qrImg, (CARD_W - qrSize) / 2, y + 6, qrSize, qrSize);
    }
    y += boxSize + 4;
  }

  // Satu kalimat penutup yang bersih.
  ctx.font = font(15, 500);
  for (const line of wrapText(ctx, "Setelah pembayaran selesai, pesanan akan diproses.", contentW)) {
    if (draw) {
      ctx.textAlign = "center";
      ctx.fillStyle = MUTED;
      ctx.fillText(line, CARD_W / 2, y + 16);
    }
    y += 24;
  }
  y += 10;
  return Math.ceil(y + PAD);
}

export async function buildQrisWaBillPngFile(payload: QrisWaBillPayload): Promise<File> {
  if (typeof document === "undefined") throw new Error("Canvas hanya tersedia di browser.");
  const qrDataUrl = await generateQrDataUrl(payload.qrisPayload, { width: 480, margin: 2 });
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
