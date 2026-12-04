import React, { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { resolveActivePosOutletName, type ReceiptSettings } from "@/lib/receipt-settings-cache";
import { generateQrDataUrl } from "@/lib/qr-tools";
import { cropImageWhitespace } from "@/lib/receipt-image-crop";

export interface ReceiptPaperItem {
  name: string;
  variantName?: string | null;
  quantity?: number;
  qty?: number;
  price: number;
  subtotal: number;
}

export interface ReceiptPaperData {
  orderNumber: string;
  createdAt?: string | Date;
  date?: string;
  orderType?: string | null;
  tableNumber?: string | null;
  cashierName?: string | null;
  paymentMethod: string;
  customerName?: string | null;
  customerQueueName?: string | null;
  queueNumber?: string | null;
  ojolOrderCode?: string | null;
  outletName?: string | null;
  items: ReceiptPaperItem[];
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
  cashReceived?: number;
  cashTendered?: number;
  changeAmount?: number;
  change?: number;
}

export interface ReceiptPaperViewProps {
  id?: string;
  data: ReceiptPaperData;
  settings: Partial<ReceiptSettings>;
  /** Optional fallback business logo */
  fallbackLogo?: string | null;
  className?: string;
}

function formatRupiah(amount: number): string {
  return `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(
    Math.round(Number(amount) || 0),
  )}`;
}

export const ReceiptPaperView = React.forwardRef<HTMLDivElement, ReceiptPaperViewProps>(
  ({ id, data, settings, fallbackLogo, className }, ref) => {
    const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
    const [croppedLogoUrl, setCroppedLogoUrl] = useState<string | null>(null);

    const showLogo = settings.show_logo !== false;
    const showBusinessName = settings.show_business_name !== false;
    const showAddress = settings.show_address !== false;
    const showPhone = settings.show_phone !== false;
    const showCashier = settings.show_cashier !== false;
    const showQueue = settings.show_queue !== false;
    const showTax = settings.show_tax !== false;
    const showDiscount = settings.show_discount !== false;
    const showFooter = settings.show_footer !== false;

    const paperSize = settings.paper_size || "58mm";

    // Pixel sizes with fallbacks
    const logoWidthPx = Number.isFinite(Number(settings.logo_width_px))
      ? Number(settings.logo_width_px)
      : (paperSize === "80mm" ? 200 : 150);
    const storeNamePx = Number.isFinite(Number(settings.store_name_px)) ? Number(settings.store_name_px) : 20;
    const headerInfoPx = Number.isFinite(Number(settings.header_info_px)) ? Number(settings.header_info_px) : 12;
    const metaTextPx = Number.isFinite(Number(settings.meta_text_px)) ? Number(settings.meta_text_px) : 11;
    const itemTextPx = Number.isFinite(Number(settings.item_text_px)) ? Number(settings.item_text_px) : 13;
    const totalTextPx = Number.isFinite(Number(settings.total_text_px)) ? Number(settings.total_text_px) : 16;
    const footerTextPx = Number.isFinite(Number(settings.footer_text_px)) ? Number(settings.footer_text_px) : 11;
    const qrSizePx = Number.isFinite(Number(settings.qr_size_px)) ? Number(settings.qr_size_px) : 150;
    const feedLines = Number.isFinite(Number(settings.feed_lines))
      ? Math.max(0, Math.min(6, Math.floor(Number(settings.feed_lines))))
      : 2;

    const showQr = Boolean(settings.show_qr);
    const qrUrl = (settings.qr_url || "").trim();
    const qrLabel = (settings.qr_label || "").trim();

    // Resolve Logo URL
    const rawLogo = settings.logo_url || fallbackLogo;
    const activeLogoUrl =
      rawLogo &&
      typeof rawLogo === "string" &&
      rawLogo.trim() &&
      rawLogo !== "null" &&
      rawLogo !== "undefined" &&
      !rawLogo.startsWith("[object")
        ? rawLogo.trim()
        : "/logo-brand.png?v=2";

    // Auto-crop logo whitespace
    useEffect(() => {
      let isMounted = true;
      if (showLogo && activeLogoUrl) {
        cropImageWhitespace(activeLogoUrl, 2)
          .then((cropped) => {
            if (isMounted) setCroppedLogoUrl(cropped);
          })
          .catch(() => {
            if (isMounted) setCroppedLogoUrl(activeLogoUrl);
          });
      } else {
        setCroppedLogoUrl(null);
      }
      return () => {
        isMounted = false;
      };
    }, [showLogo, activeLogoUrl]);

    const storeTitle = (
      settings.store_name ||
      settings.business_name ||
      "KEBAB'S CHOICE"
    ).trim();

    const addressText = settings.address;
    const phoneText = settings.phone;
    const headerMessage = settings.receipt_header;
    const footerMessage = settings.receipt_footer;

    // Date formatting
    const rawDate = data.createdAt || data.date || new Date();
    const dateObj = typeof rawDate === "string" ? new Date(rawDate) : rawDate;
    const isValidDate = dateObj instanceof Date && !isNaN(dateObj.getTime());
    const formattedDate = isValidDate
      ? dateObj.toLocaleString("id-ID", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : String(rawDate);

    // Generate real QR code when show_qr && qrUrl
    useEffect(() => {
      let isMounted = true;
      if (showQr && qrUrl.length > 0) {
        generateQrDataUrl(qrUrl, {
          width: Math.min(240, Math.max(100, qrSizePx)),
          margin: 1,
          errorCorrectionLevel: "M",
        })
          .then((url) => {
            if (isMounted) setQrDataUrl(url);
          })
          .catch((err) => {
            console.warn("[ReceiptPaperView] Failed to generate QR code:", err);
            if (isMounted) setQrDataUrl(null);
          });
      } else {
        setQrDataUrl(null);
      }
      return () => {
        isMounted = false;
      };
    }, [showQr, qrUrl, qrSizePx]);

    // Financial values
    const discountVal = data.discount ?? data.discountAmount ?? 0;
    const serviceChargeVal = data.serviceCharge ?? data.serviceChargeAmount ?? 0;
    const taxVal = data.tax ?? data.taxAmount ?? 0;
    const cashVal = data.cashTendered ?? data.cashReceived;
    const changeVal =
      data.change ??
      data.changeAmount ??
      (cashVal !== undefined ? Math.max(0, cashVal - data.total) : undefined);

    return (
      <div
        id={id}
        ref={ref}
        className={cn(
          "relative mx-auto w-full bg-white font-mono text-zinc-900 border border-zinc-300 dark:border-zinc-700 shadow-sm transition-all select-text",
          paperSize === "80mm" ? "max-w-[400px] px-4 pt-3.5" : "max-w-[300px] px-3.5 pt-3",
          className,
        )}
        style={{ paddingBottom: `${feedLines === 0 ? 4 : feedLines * 6 + 5}px` }}
      >
        {/* Paper Size & Dot Matrix Badge */}
        <div className="flex items-center justify-between border-b border-dashed border-zinc-300 pb-1 mb-2 text-[0.62rem] font-mono text-zinc-500 font-semibold tracking-wider uppercase select-none">
          <span>Struk Thermal</span>
          <span>{paperSize === "80mm" ? "80mm · 576 dot · 48 kol" : "58mm · 384 dot · 32 kol"}</span>
        </div>

        {/* 1. Header (Center) */}
        <div className="text-center space-y-1">
          {showLogo && (croppedLogoUrl || activeLogoUrl) && (
            <div className="flex justify-center pb-1">
              <img
                src={croppedLogoUrl || activeLogoUrl}
                alt="Logo Struk"
                style={{ width: `${logoWidthPx}px`, maxWidth: "100%", height: "auto" }}
                className="object-contain grayscale contrast-200"
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.src.includes("logo-brand.png")) {
                    img.src = "/logo-brand.png?v=2";
                  }
                }}
              />
            </div>
          )}

          {showBusinessName && (
            <h3
              style={{ fontSize: `${storeNamePx}px`, wordBreak: "normal", overflowWrap: "break-word" }}
              className="font-black uppercase tracking-wider text-zinc-950 leading-tight"
            >
              {storeTitle}
            </h3>
          )}

          {(() => {
            const effectiveOutletName = resolveActivePosOutletName(
              data.outletName,
              settings.outlet_id || null,
            );
            return effectiveOutletName ? (
              <p
                style={{ fontSize: `${headerInfoPx}px`, wordBreak: "normal", overflowWrap: "break-word" }}
                className="leading-tight text-zinc-700"
              >
                Cabang: {effectiveOutletName}
              </p>
            ) : null;
          })()}

          {showAddress && addressText && (
            <p
              style={{ fontSize: `${headerInfoPx}px`, wordBreak: "normal", overflowWrap: "break-word" }}
              className="px-1 leading-tight text-zinc-700"
            >
              {addressText}
            </p>
          )}

          {showPhone && phoneText && (
            <p
              style={{ fontSize: `${headerInfoPx}px`, wordBreak: "normal", overflowWrap: "break-word" }}
              className="leading-tight text-zinc-700"
            >
              Telp: {phoneText}
            </p>
          )}

          {headerMessage && (
            <p
              style={{ fontSize: `${headerInfoPx}px`, wordBreak: "normal", overflowWrap: "break-word" }}
              className="italic px-1 pt-0.5 leading-tight text-zinc-700"
            >
              &ldquo;{headerMessage}&rdquo;
            </p>
          )}
        </div>

        {/* Divider */}
        <div className="my-2.5 border-t border-dashed border-zinc-400" />

        {/* 2. Order Metadata (6 Baris Rata Kiri-Kanan Presisi) */}
        <div style={{ fontSize: `${metaTextPx}px` }} className="space-y-0.5 text-zinc-700 font-mono">
          <div className="flex justify-between items-center gap-2 overflow-hidden">
            <span className="shrink-0 text-zinc-600">No:</span>
            <span className="truncate text-right font-bold text-zinc-950">{data.orderNumber}</span>
          </div>
          <div className="flex justify-between items-center gap-2 overflow-hidden">
            <span className="shrink-0 text-zinc-600">Waktu:</span>
            <span className="truncate text-right text-zinc-900">{formattedDate}</span>
          </div>
          <div className="flex justify-between items-center gap-2 overflow-hidden">
            <span className="shrink-0 text-zinc-600">Tipe:</span>
            <span className="truncate text-right font-bold text-zinc-950 uppercase">
              {data.orderType ? data.orderType.replace("_", " ") : "DINE IN"}
              {data.tableNumber ? ` (Meja ${data.tableNumber})` : ""}
            </span>
          </div>
          {showCashier && (
            <div className="flex justify-between items-center gap-2 overflow-hidden">
              <span className="shrink-0 text-zinc-600">Kasir:</span>
              <span className="truncate text-right text-zinc-900">
                {data.cashierName || "Kasir"}
              </span>
            </div>
          )}
          <div className="flex justify-between items-center gap-2 overflow-hidden">
            <span className="shrink-0 text-zinc-600">Metode:</span>
            <span className="truncate text-right font-bold text-zinc-950 uppercase">
              {data.paymentMethod || "CASH"}
            </span>
          </div>
          <div className="flex justify-between items-center gap-2 overflow-hidden">
            <span className="shrink-0 text-zinc-600">Pelanggan:</span>
            <span className="truncate text-right font-semibold text-zinc-900">
              {data.customerName || "-"}
            </span>
          </div>

          {showQueue && (data.queueNumber || data.customerQueueName || data.ojolOrderCode) && (
            <div className="my-1 rounded border border-dashed border-zinc-300 bg-zinc-50 p-1 text-center">
              {(data.queueNumber || data.customerQueueName) && (
                <div className="text-[10px] font-bold text-zinc-800 uppercase">
                  Antrean:{" "}
                  <span className="font-black text-zinc-950">
                    {[data.queueNumber, data.customerQueueName].filter(Boolean).join(" - ")}
                  </span>
                </div>
              )}
              {data.ojolOrderCode && (
                <div className="text-[9px] font-bold text-zinc-600 uppercase">
                  Kode Ojol: <span className="font-black text-zinc-950">{data.ojolOrderCode}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="my-2.5 border-t border-dashed border-zinc-400" />

        {/* 3. Items List */}
        <div style={{ fontSize: `${itemTextPx}px` }} className="space-y-1.5 font-mono">
          {data.items.map((item, idx) => {
            const itemQty = item.quantity ?? item.qty ?? 1;
            return (
              <div key={idx} className="space-y-0.5">
                <div
                  style={{ wordBreak: "normal", overflowWrap: "break-word" }}
                  className="font-bold text-zinc-950 block"
                >
                  {item.name}
                </div>
                {item.variantName && (
                  <div
                    style={{ fontSize: `${Math.max(9, itemTextPx - 2)}px`, wordBreak: "normal", overflowWrap: "break-word" }}
                    className="text-zinc-600 pl-2"
                  >
                    [{item.variantName}]
                  </div>
                )}
                <div className="flex justify-between items-baseline text-zinc-700">
                  <span className="pl-2 shrink-0">
                    {itemQty} x {formatRupiah(item.price)}
                  </span>
                  <span className="font-bold text-zinc-950 text-right">
                    {formatRupiah(item.subtotal)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Divider */}
        <div className="my-2.5 border-t border-dashed border-zinc-400" />

        {/* 4. Subtotal & Totals */}
        <div style={{ fontSize: `${Math.max(10, itemTextPx - 1)}px` }} className="space-y-1 font-mono">
          {data.subtotal !== undefined && data.subtotal > 0 && (discountVal > 0 || taxVal > 0 || serviceChargeVal > 0) && (
            <div className="flex justify-between text-zinc-700">
              <span>Subtotal</span>
              <span>{formatRupiah(data.subtotal)}</span>
            </div>
          )}

          {showDiscount && discountVal > 0 && (
            <div className="flex justify-between text-zinc-900 font-medium">
              <span>Diskon Promosi</span>
              <span>-{formatRupiah(discountVal)}</span>
            </div>
          )}

          {Number(data.voucherDiscount) > 0 && (
            <div className="flex justify-between text-zinc-900 font-medium">
              <span>Voucher{data.voucherCode ? ` (${data.voucherCode})` : ""}</span>
              <span>-{formatRupiah(Number(data.voucherDiscount))}</span>
            </div>
          )}

          {Number(data.loyaltyDiscount) > 0 && (
            <div className="flex justify-between text-zinc-900 font-medium">
              <span>Tukar Poin</span>
              <span>-{formatRupiah(Number(data.loyaltyDiscount))}</span>
            </div>
          )}

          {serviceChargeVal > 0 && (
            <div className="flex justify-between text-zinc-700">
              <span>Biaya Layanan</span>
              <span>+{formatRupiah(serviceChargeVal)}</span>
            </div>
          )}

          {showTax && taxVal > 0 && (
            <div className="flex justify-between text-zinc-700">
              <span>
                {data.taxName || "Pajak Resto PB1"}
                {data.taxRate ? ` (${data.taxRate}%)` : " (10%)"}
                {data.taxMode === "inclusive" ? " [Inc]" : ""}:
              </span>
              <span>
                {data.taxMode === "inclusive"
                  ? formatRupiah(taxVal)
                  : `+${formatRupiah(taxVal)}`}
              </span>
            </div>
          )}

          {/* TOTAL (Hitam Tebal Monokrom) */}
          <div
            style={{ fontSize: `${totalTextPx}px` }}
            className="flex justify-between items-baseline border-t border-dashed border-zinc-400 pt-1 font-black text-zinc-950"
          >
            <span>TOTAL</span>
            <span>{formatRupiah(data.total)}</span>
          </div>

          {cashVal !== undefined && cashVal > 0 && (
            <div className="pt-0.5 space-y-0.5 border-t border-dashed border-zinc-200 mt-1">
              <div className="flex justify-between text-zinc-700">
                <span>Tunai Diterima</span>
                <span className="font-bold text-zinc-900">{formatRupiah(cashVal)}</span>
              </div>
              {changeVal !== undefined && (
                <div className="flex justify-between text-zinc-900 font-semibold">
                  <span>Kembalian</span>
                  <span className="font-black text-zinc-950">{formatRupiah(changeVal)}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="my-2.5 border-t border-dashed border-zinc-400" />

        {/* 5. Footer (Center) */}
        {showFooter && (
          <div
            style={{
              fontSize: `${footerTextPx}px`,
              wordBreak: "normal",
              overflowWrap: "break-word",
            }}
            className="text-center px-1 leading-relaxed whitespace-pre-line text-zinc-700 font-mono"
          >
            {footerMessage || "Terima kasih atas kunjungan Anda!\nSajian Kebab Pilihan Keluarga"}
          </div>
        )}

        {/* 6. Real QR Code (Only if show_qr && qr_url is set) */}
        {showQr && qrUrl.length > 0 && (
          <div className="mt-[14px] flex flex-col items-center justify-center space-y-1">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="Struk QR Code"
                style={{ width: `${qrSizePx}px`, height: `${qrSizePx}px` }}
                className="object-contain p-1 border border-zinc-300 bg-white rounded-lg"
              />
            ) : (
              <div
                style={{ width: `${qrSizePx}px`, height: `${qrSizePx}px` }}
                className="bg-zinc-100 flex items-center justify-center text-[9px] text-zinc-400 rounded-lg border border-dashed border-zinc-300"
              >
                Memuat QR...
              </div>
            )}
            {qrLabel && (
              <p
                style={{ fontSize: `${Math.max(9, footerTextPx - 1)}px` }}
                className="font-bold text-zinc-700 text-center uppercase tracking-wide"
              >
                {qrLabel}
              </p>
            )}
          </div>
        )}
      </div>
    );
  },
);

ReceiptPaperView.displayName = "ReceiptPaperView";
