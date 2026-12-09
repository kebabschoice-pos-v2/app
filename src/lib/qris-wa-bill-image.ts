import { generateQrDataUrl } from "./qr-tools.ts";
import { sharePngFile } from "./image-share.ts";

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
    ctx.fillRect(0, 0, CARD_W, 2000);
    ctx.fillStyle = BRAND;
    ctx.fillRect(0, 0, CARD_W, 8);
  }
  y += 16;

  ctx.font = font(26, 800);
  const title = "TAGIHAN + QRIS";
  if (draw) {
    ctx.fillStyle = BRAND;
    ctx.textAlign = "center";
    ctx.fillText(title, CARD_W / 2, y + 26);
  }
  y += 40;

  const row = (label: string, value: string, bold = false) => {
    ctx.font = font(bold ? 20 : 17, bold ? 700 : 500);
    if (draw) {
      ctx.textAlign = "left";
      ctx.fillStyle = MUTED;
      ctx.fillText(label, PAD, y + 18);
      ctx.textAlign = "right";
      ctx.fillStyle = INK;
      ctx.fillText(value, CARD_W - PAD, y + 18);
    }
    y += 28;
  };

  row("Outlet", payload.outletName || "Outlet", true);
  row("No. Order", payload.orderNumber);
  if (payload.customerName) row("Pelanggan WA", payload.customerName);

  y += 8;
  if (draw) {
    ctx.strokeStyle = "#D4D4D4";
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(CARD_W - PAD, y);
    ctx.stroke();
  }
  y += 16;

  ctx.font = font(16, 700);
  if (draw) {
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.fillText("Rincian", PAD, y + 16);
  }
  y += 26;

  for (const item of payload.items || []) {
    ctx.font = font(16, 600);
    for (const line of wrapText(ctx, `${item.quantity}x ${item.name}`, contentW - 120)) {
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = INK;
        ctx.fillText(line, PAD, y + 16);
      }
      y += 22;
    }
    ctx.font = font(16, 700);
    if (draw) {
      ctx.textAlign = "right";
      ctx.fillStyle = INK;
      ctx.fillText(formatIdr(item.subtotal), CARD_W - PAD, y);
    }
    y += 8;
  }

  y += 8;
  if (draw) {
    ctx.strokeStyle = BRAND;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(CARD_W - PAD, y);
    ctx.stroke();
  }
  y += 20;
  row("TOTAL", formatIdr(payload.grandTotal), true);

  if (qrImg) {
    y += 12;
    const qrSize = 240;
    if (draw) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect((CARD_W - qrSize - 16) / 2, y - 8, qrSize + 16, qrSize + 16);
      ctx.drawImage(qrImg, (CARD_W - qrSize) / 2, y, qrSize, qrSize);
    }
    y += qrSize + 20;
    ctx.font = font(15, 600);
    if (draw) {
      ctx.textAlign = "center";
      ctx.fillStyle = MUTED;
      ctx.fillText("Scan QRIS — nominal sudah terisi (Tag 54)", CARD_W / 2, y);
    }
    y += 24;
  }

  ctx.font = font(13, 500);
  if (draw) {
    ctx.textAlign = "center";
    ctx.fillStyle = MUTED;
    ctx.fillText("Gambar terkunci — tidak dapat mengubah nominal di sini", CARD_W / 2, y + 12);
  }
  y += 32;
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
  return new File([blob], `tagihan-qris-${safeNo}.png`, { type: "image/png" });
}

export async function shareQrisWaBillImage(payload: QrisWaBillPayload) {
  const file = await buildQrisWaBillPngFile(payload);
  // Tombol ini khusus "Bagikan ke WhatsApp": di APK arahkan langsung ke WA
  // (Intent ACTION_SEND via FileProvider), fallback ke chooser Android.
  return sharePngFile(file, "Tagihan QRIS KebabsChoice", { androidTarget: "whatsapp" });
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
