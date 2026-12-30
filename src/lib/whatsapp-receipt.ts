import { getActiveReceiptSettings } from "./receipt-settings-cache.ts";
import { formatReceiptOrderNumber } from "./receipt-format.ts";
import { resolveReceiptOutletIdentity } from "./receipt-outlet-identity.ts";

export interface WhatsAppReceiptItem {
  name: string;
  quantity: number;
  price: number;
  subtotal: number;
}

export interface WhatsAppReceiptPayload {
  businessId?: string;
  outletId?: string;
  storeName?: string;
  outletName: string;
  branchAddress?: string;
  address?: string;
  phone?: string;
  receiptHeader?: string;
  receiptFooter?: string;
  orderNumber: string;
  orderType?: string;
  customerName?: string;
  customerQueueName?: string;
  customerPhone?: string;
  cashierName?: string;
  paymentMethod: string;
  createdAt?: string;
  items: WhatsAppReceiptItem[];
  subtotal?: number;
  discountAmount?: number;
  voucherDiscount?: number;
  loyaltyDiscount?: number;
  voucherCode?: string | null;
  serviceChargeAmount?: number;
  taxAmount?: number;
  taxName?: string;
  taxRate?: number;
  taxMode?: "inclusive" | "exclusive" | string;
  total: number;
  cashReceived?: number;
  changeAmount?: number;
  footerMessage?: string;
  showLogo?: boolean;
  showBusinessName?: boolean;
  showAddress?: boolean;
  showPhone?: boolean;
  showCashier?: boolean;
  showQueue?: boolean;
  showTax?: boolean;
  showDiscount?: boolean;
  showFooter?: boolean;
}

function formatIdr(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(Number(amount) || 0));
}

export function normalizeWhatsAppPhone(rawPhone?: string | null): string {
  if (!rawPhone) return "";
  const digits = String(rawPhone).replace(/\D/g, "");
  if (!digits || digits.length < 9) return "";
  if (digits.startsWith("0")) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith("8")) {
    return `62${digits}`;
  }
  if (digits.startsWith("62")) {
    return digits;
  }
  return digits;
}

export function buildWhatsAppReceiptText(payload: WhatsAppReceiptPayload): string {
  const settings =
    typeof window !== "undefined"
      ? getActiveReceiptSettings(payload.businessId, payload.outletId)
      : ({} as any);
  const showBusinessName = payload.showBusinessName ?? settings.show_business_name ?? true;
  const showAddress = payload.showAddress ?? settings.show_address ?? true;
  const showPhone = payload.showPhone ?? settings.show_phone ?? true;
  const showCashier = (payload.showCashier ?? (payload as any).show_cashier ?? settings.show_cashier) !== false;
  const showQueue = payload.showQueue ?? settings.show_queue ?? true;
  const showTax = payload.showTax ?? settings.show_tax ?? true;
  const showDiscount = payload.showDiscount ?? settings.show_discount ?? true;
  const showFooter = payload.showFooter ?? settings.show_footer ?? true;

  const receiptIdentity = resolveReceiptOutletIdentity({
    settings,
    businessId: payload.businessId ?? settings.business_id,
    outletId: payload.outletId || null,
    outletNameHint: payload.outletName,
    storeNameHint: payload.storeName,
  });
  const storeTitle = receiptIdentity.storeTitle;
  const addressText =
    receiptIdentity.address ||
    payload.branchAddress ||
    payload.address ||
    settings.address ||
    "";
  const phoneText =
    receiptIdentity.phone || payload.phone || settings.phone || "";
  const headerMessage = payload.receiptHeader ?? settings.receipt_header ?? "";
  const footerMessage =
    payload.footerMessage ??
    payload.receiptFooter ??
    settings.receipt_footer ??
    "";

  const dateLabel = payload.createdAt
    ? new Date(payload.createdAt).toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : new Date().toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

  const lines: string[] = [];

  if (showBusinessName !== false && storeTitle) {
    lines.push(`*${storeTitle}*`);
  }

  if (showAddress !== false && addressText) {
    lines.push(addressText);
  }

  if (showPhone !== false && phoneText) {
    lines.push(`Telp: ${phoneText}`);
  }

  if (headerMessage) {
    lines.push(`_${headerMessage}_`);
  }

  lines.push("--------------------------------");
  lines.push(`No. Order: *${formatReceiptOrderNumber(payload.orderNumber)}*`);
  lines.push(`Waktu: ${dateLabel}`);
  if (payload.orderType) {
    lines.push(`Tipe: ${payload.orderType.replace(/_/g, " ").toUpperCase()}`);
  }

  if (showQueue !== false && payload.customerQueueName) {
    lines.push(`Antrean: *${payload.customerQueueName}*`);
  }

  const customerDisplay = payload.customerName;
  if (customerDisplay && customerDisplay !== payload.customerQueueName) {
    lines.push(`Pelanggan: ${customerDisplay}`);
  }

  if (showCashier !== false && payload.cashierName) {
    lines.push(`Kasir: ${payload.cashierName}`);
  }

  lines.push("--------------------------------");

  for (const item of payload.items || []) {
    lines.push(`${item.quantity}x ${item.name}`);
    lines.push(`   ${formatIdr(item.price)} = *${formatIdr(item.subtotal)}*`);
  }

  lines.push("--------------------------------");
  if (payload.subtotal !== undefined) {
    lines.push(`Subtotal: ${formatIdr(payload.subtotal)}`);
  }
  if (showDiscount !== false && payload.discountAmount && payload.discountAmount > 0) {
    lines.push(`Diskon: -${formatIdr(payload.discountAmount)}`);
  }
  if (payload.voucherDiscount && payload.voucherDiscount > 0) {
    lines.push(
      `Voucher${payload.voucherCode ? ` (${payload.voucherCode})` : ""}: -${formatIdr(payload.voucherDiscount)}`,
    );
  }
  if (payload.loyaltyDiscount && payload.loyaltyDiscount > 0) {
    lines.push(`Tukar Poin: -${formatIdr(payload.loyaltyDiscount)}`);
  }
  if (payload.serviceChargeAmount && payload.serviceChargeAmount > 0) {
    lines.push(`Layanan: +${formatIdr(payload.serviceChargeAmount)}`);
  }
  if (showTax !== false && payload.taxAmount && payload.taxAmount > 0) {
    const rateLabel = payload.taxRate ? ` (${payload.taxRate}%)` : "";
    const modeLabel = payload.taxMode === "inclusive" ? " [Include]" : "";
    lines.push(
      `${payload.taxName || "PB1"}${rateLabel}${modeLabel}: ${
        payload.taxMode === "inclusive"
          ? formatIdr(payload.taxAmount)
          : `+${formatIdr(payload.taxAmount)}`
      }`,
    );
  }
  lines.push(`*TOTAL: ${formatIdr(payload.total)}*`);
  lines.push(`Metode Bayar: ${(payload.paymentMethod || "CASH").toUpperCase()}`);

  if ((payload.paymentMethod || "").toUpperCase() === "CASH" && payload.cashReceived !== undefined) {
    const change = payload.changeAmount ?? Math.max(0, payload.cashReceived - payload.total);
    lines.push(`Tunai: ${formatIdr(payload.cashReceived)}`);
    lines.push(`Kembalian: ${formatIdr(change)}`);
  }

  if (showFooter !== false && footerMessage) {
    lines.push("--------------------------------");
    lines.push(footerMessage);
  }

  return lines.join("\n");
}

export function buildWhatsAppReceiptUrl(
  payload: WhatsAppReceiptPayload,
  explicitPhone?: string | null,
): string {
  const normalizedPhone = normalizeWhatsAppPhone(explicitPhone ?? payload.customerPhone);
  const receiptText = buildWhatsAppReceiptText(payload);
  return normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(receiptText)}`
    : `https://wa.me/?text=${encodeURIComponent(receiptText)}`;
}

export function openWhatsAppReceipt(
  payload: WhatsAppReceiptPayload,
  explicitPhone?: string | null,
): void {
  const url = buildWhatsAppReceiptUrl(payload, explicitPhone);
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
