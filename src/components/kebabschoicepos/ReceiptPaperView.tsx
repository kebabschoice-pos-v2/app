import React, { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { ReceiptSettings } from "@/lib/receipt-settings-cache";
import { generateQrDataUrl } from "@/lib/qr-tools";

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
    const logoSize = settings.logo_size || "md";
    const headerFontSize = settings.header_font_size || "sm";
    const bodyFontSize = settings.body_font_size || settings.font_size || "md";
    const footerFontSize = settings.footer_font_size || "sm";
    const storeNameSize = settings.store_name_size || "lg";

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

    // Logo height based on logo_size: sm = h-10, md = h-16, lg = h-24
    const logoHeightClass =
      logoSize === "sm"
        ? "h-10 max-w-[120px]"
        : logoSize === "lg"
          ? "h-24 max-w-[220px]"
          : "h-16 max-w-[160px]";

    // Store Name font style
    const storeNameClass =
      storeNameSize === "md"
        ? "text-sm font-black uppercase tracking-wider text-zinc-950"
        : "text-base font-black uppercase tracking-wider text-zinc-950";

    // Header font class (Alamat, Telp, Cabang, Ucapan Awal)
    const headerFontClass =
      headerFontSize === "md"
        ? "text-xs leading-normal text-zinc-700"
        : "text-[10px] leading-tight text-zinc-700";

    // Body font class (Items & Prices)
    const bodyFontClass =
      bodyFontSize === "sm"
        ? "text-[10px] leading-tight"
        : bodyFontSize === "lg"
          ? "text-[13px] leading-normal font-medium"
          : "text-[11px] leading-relaxed";

    // Footer font class
    const footerFontClass =
      footerFontSize === "md"
        ? "text-xs leading-normal text-zinc-700"
        : "text-[10px] leading-tight text-zinc-700";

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
          width: paperSize === "80mm" ? 180 : 140,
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
    }, [showQr, qrUrl, paperSize]);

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
          paperSize === "80mm" ? "max-w-[380px] p-6" : "max-w-[340px] p-5",
          className,
        )}
      >
        {/* 1. Header (Center) */}
        <div className="text-center space-y-1">
          {showLogo && activeLogoUrl && (
            <div className="flex justify-center pb-1">
              <img
                src={activeLogoUrl}
                alt="Logo Struk"
                className={cn("object-contain grayscale contrast-200", logoHeightClass)}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.src.includes("logo-brand.png")) {
                    img.src = "/logo-brand.png?v=2";
                  }
                }}
              />
            </div>
          )}

          {showBusinessName && <h3 className={storeNameClass}>{storeTitle}</h3>}

          {data.outletName && (
            <p className={headerFontClass}>Cabang: {data.outletName}</p>
          )}

          {showAddress && addressText && (
            <p className={cn(headerFontClass, "px-2 leading-tight")}>{addressText}</p>
          )}

          {showPhone && phoneText && (
            <p className={headerFontClass}>Telp: {phoneText}</p>
          )}

          {headerMessage && (
            <p className={cn(headerFontClass, "italic px-2 pt-0.5 leading-tight")}>
              &ldquo;{headerMessage}&rdquo;
            </p>
          )}
        </div>

        {/* Divider */}
        <div className="my-2.5 border-t border-dashed border-zinc-400" />

        {/* 2. Order Metadata (Left) */}
        <div className="space-y-0.5 text-[10px] text-zinc-700">
          <div className="flex justify-between">
            <span>No:</span>
            <span className="font-bold text-zinc-900">{data.orderNumber}</span>
          </div>
          <div className="flex justify-between">
            <span>Waktu:</span>
            <span className="text-zinc-900">{formattedDate}</span>
          </div>
          {data.orderType && (
            <div className="flex justify-between">
              <span>Tipe:</span>
              <span className="font-bold text-zinc-900 uppercase">
                {data.orderType.replace("_", " ")}
                {data.tableNumber ? ` (Meja ${data.tableNumber})` : ""}
              </span>
            </div>
          )}
          {showCashier && data.cashierName && (
            <div className="flex justify-between">
              <span>Kasir:</span>
              <span className="text-zinc-900">{data.cashierName}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span>Metode:</span>
            <span className="font-bold text-zinc-900 uppercase">
              {data.paymentMethod}
            </span>
          </div>
          {data.customerName && (
            <div className="flex justify-between">
              <span>Pelanggan:</span>
              <span className="font-semibold text-zinc-900">{data.customerName}</span>
            </div>
          )}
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
        <div className={cn("space-y-1.5", bodyFontClass)}>
          {data.items.map((item, idx) => {
            const itemQty = item.quantity ?? item.qty ?? 1;
            return (
              <div key={idx} className="space-y-0.5">
                <div className="font-bold text-zinc-950 block truncate">{item.name}</div>
                {item.variantName && (
                  <div className="text-[9px] text-zinc-600 pl-2">[{item.variantName}]</div>
                )}
                <div className="flex justify-between text-zinc-700">
                  <span className="pl-2">
                    {itemQty} x {formatRupiah(item.price)}
                  </span>
                  <span className="font-bold text-zinc-950">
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
        <div className="space-y-1 text-[10px]">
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
          <div className="flex justify-between border-t border-dashed border-zinc-400 pt-1 text-xs font-black text-zinc-950">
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
          <div className={cn("text-center px-2 leading-relaxed whitespace-pre-line", footerFontClass)}>
            {footerMessage || "Terima kasih atas kunjungan Anda!\nSajian Kebab Pilihan Keluarga"}
          </div>
        )}

        {/* 6. Real QR Code (Only if show_qr && qr_url is set) */}
        {showQr && qrUrl.length > 0 && (
          <div className="mt-3 flex flex-col items-center justify-center space-y-1">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="Struk QR Code"
                className={cn(
                  "object-contain p-1 border border-zinc-300 bg-white rounded-lg",
                  paperSize === "80mm" ? "size-28" : "size-24",
                )}
              />
            ) : (
              <div className="size-20 bg-zinc-100 flex items-center justify-center text-[9px] text-zinc-400">
                Memuat QR...
              </div>
            )}
            {qrLabel && (
              <p className="text-[9px] font-bold text-zinc-700 text-center uppercase tracking-wide">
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
