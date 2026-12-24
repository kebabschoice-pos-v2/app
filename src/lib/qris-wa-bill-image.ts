import { sharePngFile } from "./image-share.ts";
import type { ReceiptItemInput } from "./receipt-format.ts";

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

/** Map tagihan QRIS WA ke layout struk putih (receipt-image.ts), bukan kartu banner hijau. */
export function qrisWaBillToReceiptPayload(bill: QrisWaBillPayload) {
  const items = (bill.items || []).map((it) => ({
    name: String(it.name || "Item"),
    quantity: Number(it.quantity) || 1,
    price: Number(it.price) || Math.round(Number(it.subtotal) / Math.max(1, Number(it.quantity) || 1)),
    subtotal: Number(it.subtotal) || 0,
    unit_base_price: it.unit_base_price ?? null,
    selected_modifiers: it.selected_modifiers || [],
    selected_addons: it.selected_addons || [],
    selected_variant_groups: it.selected_variant_groups || [],
    selected_options: it.selected_options || [],
  }));
  const subtotal = items.reduce((sum, row) => sum + (Number(row.subtotal) || 0), 0);
  return {
    outletName: bill.outletName,
    storeName: bill.outletName,
    orderNumber: bill.orderNumber,
    orderType: "whatsapp",
    customerName: bill.customerName || undefined,
    customerPhone: bill.customerPhone || undefined,
    paymentMethod: "QRIS",
    paymentStatus: "awaiting_payment",
    includePaymentQris: true,
    qrisPayload: bill.qrisPayload,
    total: Number(bill.grandTotal) || subtotal,
    subtotal,
    items,
    createdAt: new Date().toISOString(),
    compactLogo: true,
    showFooter: true,
  };
}

export async function buildQrisWaBillPngFile(payload: QrisWaBillPayload): Promise<File> {
  const { buildReceiptPngFile } = await import("./receipt-image.ts");
  return buildReceiptPngFile(qrisWaBillToReceiptPayload(payload));
}

export async function shareQrisWaBillImage(payload: QrisWaBillPayload) {
  const file = await buildQrisWaBillPngFile(payload);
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