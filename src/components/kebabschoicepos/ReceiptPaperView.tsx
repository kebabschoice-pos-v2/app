import React, { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { type ReceiptSettings } from "@/lib/receipt-settings-cache";
import { resolveReceiptOutletIdentity } from "@/lib/receipt-outlet-identity";
import {
  logoShapePreviewClass,
  logoShapeSizeStyle,
  normalizeLogoShape,
} from "@/lib/receipt-normalize";
import { generateQrDataUrl } from "@/lib/qr-tools";
import { cropImageWhitespace } from "@/lib/receipt-image-crop";
import {
  buildCompactReceiptHeader,
  formatReceiptAmount,
  formatReceiptItem,
  formatReceiptPaymentMethod,
  getReceiptItemPriceBreakdown,
  sanitizeEscPosText,
} from "@/lib/receipt-format";
import {
  THERMAL_CANVAS_WIDTH_58MM,
  THERMAL_TIGHT_LINE_HEIGHT_MULT,
  THERMAL_MAIN_LINE_HEIGHT_MULT,
  THERMAL_MODERN58_FEED_LINES,
  THERMAL_MODERN58_LF_TAIL_BYTES,
  THERMAL_DIVIDER_META_BELOW_PX,
  applyThermalFontScaleToReceiptSettings,
  isModern58mmThermalLayout,
  readThermalReceiptOptions,
  resolveModern58mmLayoutPx,
  MODERN_THERMAL_FONT_STACK,
} from "@/lib/receipt-thermal-modern";


export interface ReceiptPaperItem {
  name: string;
  variantName?: string | null;
  selected_variant?: string | { name?: string | null } | null;
  selected_variant_groups?: Array<{
    group_name?: string | null;
    option_name?: string | null;
    options?: Array<{ name?: string | null; group?: string | null; price?: number | null } | string>;
  }>;
  selected_options?: Array<{
    name?: string | null;
    group?: string | null;
    price?: number | null;
    additional_price?: number | null;
    price_adjustment?: number | null;
    extra_price?: number | null;
    price_delta?: number | null;
    amount?: number | null;
  }> | null;
  modifiers?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }> | null;
  selected_modifiers?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }> | null;
  selected_addons?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }> | null;
  notes?: string | null;
  quantity?: number;
  qty?: number;
  unit_base_price?: number | null;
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
    const thermalOpts = readThermalReceiptOptions(settings);
    const modern58 = isModern58mmThermalLayout({ ...settings, paper_size: paperSize });
    const layoutSettings = applyThermalFontScaleToReceiptSettings({
      ...settings,
      paper_size: paperSize,
    });
    const modernLayout = modern58 ? resolveModern58mmLayoutPx({ ...settings, paper_size: paperSize }) : null;
    const useModernSans = thermalOpts.style === "modern";
    const thermalBold = thermalOpts.weight === "bold";
    const previewFontFamily =
      useModernSans && modern58
        ? MODERN_THERMAL_FONT_STACK
        : useModernSans
          ? MODERN_THERMAL_FONT_STACK
          : undefined;

    const fontSizeScale =
      modern58 ? 1 : settings.font_size === "sm" ? 0.75 : settings.font_size === "lg" ? 1.5 : 1;
    const scaleTextPx = (value: number) => Math.max(1, Math.round(value * fontSizeScale));

  const logoWidthPx = modernLayout?.logo_width_px ??
      (Number.isFinite(Number(layoutSettings.logo_width_px))
        ? Number(layoutSettings.logo_width_px)
        : paperSize === "80mm"
          ? 200
          : 220);
    const storeNamePx =
      modernLayout?.store_name_px ??
      scaleTextPx(
        Number.isFinite(Number(layoutSettings.store_name_px)) ? Number(layoutSettings.store_name_px) : 27,
      );
    const headerInfoPx =
      modernLayout?.header_info_px ??
      scaleTextPx(
        Number.isFinite(Number(layoutSettings.header_info_px)) ? Number(layoutSettings.header_info_px) : 21,
      );
    const metaTextPx =
      modernLayout?.meta_text_px ??
      scaleTextPx(
        Number.isFinite(Number(layoutSettings.meta_text_px)) ? Number(layoutSettings.meta_text_px) : 22,
      );
    const itemTextPx =
      modernLayout?.item_text_px ??
      scaleTextPx(
        Number.isFinite(Number(layoutSettings.item_text_px)) ? Number(layoutSettings.item_text_px) : 24,
      );
    const modernTextRegularPx = modernLayout?.meta_text_px ?? metaTextPx;
    const modifierTextPx = modernLayout?.modifier_text_px ?? Math.max(9, itemTextPx - 2);
    const paymentTextPx = modernLayout?.payment_text_px ?? itemTextPx;
    const menuTextLarge =
      !modern58 &&
      String((settings as { menu_text_size?: string }).menu_text_size || "normal").toLowerCase() ===
        "large";
    const itemRowFontPx = menuTextLarge ? Math.round(itemTextPx * 1.35) : itemTextPx;
    const totalTextPx =
      modernLayout?.total_text_px ??
      scaleTextPx(
        Number.isFinite(Number(layoutSettings.total_text_px)) ? Number(layoutSettings.total_text_px) : 33,
      );
    const totalDisplayPx = modern58
      ? totalTextPx
      : settings.font_size === "sm"
        ? itemTextPx
        : menuTextLarge
          ? Math.round(totalTextPx * 1.15)
          : totalTextPx;
    const totalWeightClass = modern58 ? "font-bold" : "font-black";
    const itemWeightClass = modern58
      ? "font-bold"
      : menuTextLarge
        ? "font-black leading-snug"
        : "font-bold";
    const footerTextPx =
      modernLayout?.footer_text_px ??
      scaleTextPx(
        Number.isFinite(Number(layoutSettings.footer_text_px))
          ? Number(layoutSettings.footer_text_px)
          : 22,
      );
    const qrSizePx = Number.isFinite(Number(layoutSettings.qr_size_px))
      ? Number(layoutSettings.qr_size_px)
      : 150;
    const rawPreviewFeed = Number.isFinite(Number(settings.feed_lines))
      ? Math.max(0, Math.min(6, Math.floor(Number(settings.feed_lines))))
      : modern58
        ? THERMAL_MODERN58_FEED_LINES
        : 2;
    const feedLines = modern58 ? Math.max(THERMAL_MODERN58_FEED_LINES, rawPreviewFeed) : rawPreviewFeed;

    const thermalDividerClass = modern58
      ? "my-3 border-t-2 border-dashed border-zinc-400"
      : "my-2.5 border-t border-dashed border-zinc-400";
    // v2.0.142: pasangan rapat 1.22x (header/meta/TUNAI-KEMBALI), blok utama 1.30x (item/modifier/footer)
    const tightLineHeightStyle = (px: number) =>
      modern58 ? { lineHeight: THERMAL_TIGHT_LINE_HEIGHT_MULT } : undefined;
    const mainLineHeightStyle = (px: number) =>
      modern58 ? { lineHeight: THERMAL_MAIN_LINE_HEIGHT_MULT } : undefined;
    const modernGapClass = (base: string, modern: string) => (modern58 ? modern : base);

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

    const receiptIdentity = resolveReceiptOutletIdentity({
      settings,
      businessId: settings.business_id,
      outletId: settings.outlet_id ?? null,
      outletNameHint: data.outletName,
    });
    const storeTitle = receiptIdentity.storeTitle;

    const printableStoreTitle = sanitizeEscPosText(storeTitle);
    const addressText = sanitizeEscPosText(receiptIdentity.address || settings.address || "");
    const phoneText = sanitizeEscPosText(receiptIdentity.phone || settings.phone || "");
    const headerMessage = sanitizeEscPosText(settings.receipt_header || "");
    const footerMessage = sanitizeEscPosText(settings.receipt_footer || "");

    const compactHeader = buildCompactReceiptHeader({
      orderNumber: data.orderNumber,
      createdAt: data.createdAt || data.date,
      cashierName: showCashier ? data.cashierName : "-",
      orderType: data.orderType,
      tableNumber: data.tableNumber,
      customerName: data.customerName,
      customerQueueName: data.customerQueueName,
      showCashier,
    });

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
    const cashVal = /^(cash|tunai)$/i.test(data.paymentMethod || "")
      ? data.cashTendered ?? data.cashReceived
      : undefined;
    const changeVal =
      data.change ??
      data.changeAmount ??
      (cashVal !== undefined ? Math.max(0, cashVal - data.total) : undefined);

    return (
      <div
        id={id}
        data-paper-size={paperSize}
        ref={ref}
        className={cn(
          "relative mx-auto w-full bg-white text-zinc-900 border border-zinc-300 dark:border-zinc-700 shadow-sm transition-all select-text",
          useModernSans ? (modern58 ? "" : "font-sans") : "font-mono",
          paperSize === "80mm" ? "max-w-[400px] px-4 pt-3.5" : "max-w-full px-2 pt-3",
          className,
        )}
        style={{
          paddingBottom: `${feedLines === 0 ? 4 : feedLines * 6 + 5 + (modern58 ? THERMAL_MODERN58_LF_TAIL_BYTES * 6 : 0)}px`,
          ...(previewFontFamily ? { fontFamily: previewFontFamily } : {}),
          ...(modern58 && paperSize === "58mm"
            ? { width: `${THERMAL_CANVAS_WIDTH_58MM}px`, maxWidth: "100%" }
            : {}),
        }}
      >
        {/* Paper Size & Dot Matrix Badge */}
        <div className="flex items-center justify-between border-b border-dashed border-zinc-300 pb-1 mb-2 text-[0.62rem] font-mono text-zinc-500 font-semibold tracking-wider uppercase select-none">
          <span>Struk Thermal</span>
          <span>{paperSize === "80mm" ? "80mm · 576 dot · 48 kol" : "58mm · 384 dot · 32 kol"}</span>
        </div>

        {/* 1. Header (Center) */}
        <div className={cn("text-center", modernGapClass("space-y-1", "space-y-0"))}>
          {showLogo && (croppedLogoUrl || activeLogoUrl) && (
            <div className={cn("flex justify-center pb-0", modern58 ? "mb-[10px]" : "")}>
              <img
                src={croppedLogoUrl || activeLogoUrl}
                alt="Logo Struk"
                style={logoShapeSizeStyle(normalizeLogoShape(settings.logo_shape), logoWidthPx)}
                className={cn(
                  "object-contain grayscale contrast-200",
                  logoShapePreviewClass(settings.logo_shape),
                )}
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
              style={{ fontSize: `${storeNamePx}px`, wordBreak: "normal", overflowWrap: "break-word", ...tightLineHeightStyle(storeNamePx) }}
              className={cn(
                "tracking-normal text-zinc-950",
                modern58 ? "font-medium" : cn("leading-tight", thermalBold ? "font-black" : "font-bold"),
              )}
            >
              {printableStoreTitle}
            </h3>
          )}

          {showAddress && addressText && (
            <p
              style={{ fontSize: `${headerInfoPx}px`, wordBreak: "normal", overflowWrap: "break-word", ...tightLineHeightStyle(headerInfoPx) }}
              className={cn("px-1 text-zinc-700", modernGapClass("leading-tight", ""))}
            >
              {addressText}
            </p>
          )}

          {showPhone && phoneText && (
            <p
              style={{ fontSize: `${headerInfoPx}px`, wordBreak: "normal", overflowWrap: "break-word", ...tightLineHeightStyle(headerInfoPx) }}
              className={cn("text-zinc-700", modernGapClass("leading-tight", ""))}
            >
              Telp: {phoneText}
            </p>
          )}

          {headerMessage && (
            <p
              style={{ fontSize: `${headerInfoPx}px`, wordBreak: "normal", overflowWrap: "break-word", ...tightLineHeightStyle(headerInfoPx) }}
              className={cn("italic px-1 text-zinc-700", modernGapClass("pt-0.5 leading-tight", ""))}
            >
              "{headerMessage}"
            </p>
          )}
        </div>

        {/* Divider (v2.0.144: ruang bawah divider header → meta lebih lega) */}
        <div
          className={thermalDividerClass}
          style={modern58 ? { marginBottom: `${THERMAL_DIVIDER_META_BELOW_PX}px` } : undefined}
        />

        {/* 2. Order Metadata (2 Baris Ringkas) */}
        <div
          style={{ fontSize: `${metaTextPx}px`, ...tightLineHeightStyle(metaTextPx) }}
          className={cn(modernGapClass("space-y-0.5", "space-y-0"), "text-zinc-700", useModernSans ? (modern58 ? "" : "font-sans") : "font-mono")}
        >
          <div className="flex justify-between items-center gap-2 overflow-hidden">
            <span className={cn("shrink-0 text-zinc-950", modern58 ? "font-medium" : "font-bold")}>{compactHeader.orderLineLeft}</span>
            <span className="truncate text-right text-zinc-900">{compactHeader.orderLineRight}</span>
          </div>
          <div className="flex justify-between items-baseline gap-2 overflow-hidden">
            <span className={cn("truncate text-zinc-900", modern58 ? "font-medium" : "font-semibold")}>{compactHeader.detailLineLeft}</span>
            <span className="shrink-0 text-right text-zinc-900">{compactHeader.detailLineRight}</span>
          </div>

          {showQueue && (data.queueNumber || data.customerQueueName || data.ojolOrderCode) && (
            <div
              className={cn(
                "my-1 rounded border border-dashed bg-zinc-50 p-1.5 text-center",
                modern58 ? "border-2 border-zinc-400" : "border-zinc-300",
              )}
            >
              {(data.queueNumber || data.customerQueueName) && (
                <div
                  style={{ fontSize: `${metaTextPx}px`, ...tightLineHeightStyle(metaTextPx) }}
                  className={cn("text-zinc-800 uppercase", modern58 ? "font-medium" : "font-bold", useModernSans && !modern58 && "font-sans")}
                >
                  Antrean:{" "}
                  <span className={cn("text-zinc-950", modern58 ? "font-medium" : "font-black")}>
                    {sanitizeEscPosText([data.queueNumber, data.customerQueueName].filter(Boolean).join(" - "))}
                  </span>
                </div>
              )}
              {data.ojolOrderCode && (
                <div
                  style={{
                    fontSize: `${Math.max(9, metaTextPx - 1)}px`,
                    ...tightLineHeightStyle(Math.max(9, metaTextPx - 1)),
                  }}
                  className={cn("text-zinc-600 uppercase", modern58 ? "font-medium" : "font-bold", useModernSans && !modern58 && "font-sans")}
                >
                  Kode Ojol: <span className={cn("text-zinc-950", modern58 ? "font-medium" : "font-black")}>{sanitizeEscPosText(data.ojolOrderCode)}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className={thermalDividerClass} />

        {/* 3. Items List */}
        <div
          style={{ fontSize: `${itemRowFontPx}px`, ...mainLineHeightStyle(itemRowFontPx) }}
          className={cn(modernGapClass("space-y-1.5", "space-y-[12px]"), useModernSans ? (modern58 ? "" : "font-sans") : "font-mono")}
        >
          {data.items.map((item, idx) => {
            const formattedItem = formatReceiptItem(item);
            const priceBreakdown = getReceiptItemPriceBreakdown(item);
            const addonAmounts = new Map(
              priceBreakdown.addons.map((addon) => [addon.name.toLowerCase(), addon.amount]),
            );
            return (
              <div key={idx} className={cn(modernGapClass("space-y-0.5", "space-y-0"))}>
                <div className={`flex justify-between items-baseline gap-1 text-zinc-950 ${itemWeightClass}`}>
                  <span style={{ wordBreak: "normal", overflowWrap: "break-word" }} className="min-w-0">
                    {formattedItem.label}
                  </span>
                  <span className="shrink-0 text-right">{formatReceiptAmount(priceBreakdown.mainAmount)}</span>
                </div>
                {formattedItem.modifiers.map((modifier, modifierIndex) => (
                  <div
                    key={modifierIndex}
                    style={{ fontSize: `${modifierTextPx}px`, wordBreak: "normal", overflowWrap: "break-word", ...mainLineHeightStyle(modifierTextPx) }}
                    className="flex justify-between gap-1 whitespace-pre-wrap text-zinc-600"
                  >
                    <span>{`  - ${modifier}`}</span>
                    {addonAmounts.has(modifier.toLowerCase()) && (
                      <span className="shrink-0 text-right">
                        +{formatReceiptAmount(addonAmounts.get(modifier.toLowerCase()) || 0)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>

        {/* Divider */}
        <div className={thermalDividerClass} />

        {/* 4. Subtotal & Totals */}
        <div
          style={{ fontSize: `${paymentTextPx}px`, ...tightLineHeightStyle(paymentTextPx) }}
          className={cn(modernGapClass("space-y-1", "space-y-0"), useModernSans ? (modern58 ? "" : "font-sans") : "font-mono")}
        >
          {data.subtotal !== undefined && data.subtotal > 0 && (discountVal > 0 || taxVal > 0 || serviceChargeVal > 0) && (
            <div className="flex justify-between text-zinc-700">
              <span>Subtotal</span>
              <span>{formatRupiah(data.subtotal)}</span>
            </div>
          )}

          {showDiscount && discountVal > 0 && (
            <div className={cn("flex justify-between text-zinc-900", modern58 ? "font-medium" : "font-medium")}>
              <span>Diskon Promosi</span>
              <span>-{formatRupiah(discountVal)}</span>
            </div>
          )}

          {Number(data.voucherDiscount) > 0 && (
            <div className={cn("flex justify-between text-zinc-900", modern58 ? "font-medium" : "font-medium")}>
              <span>Voucher{data.voucherCode ? ` (${data.voucherCode})` : ""}</span>
              <span>-{formatRupiah(Number(data.voucherDiscount))}</span>
            </div>
          )}

          {Number(data.loyaltyDiscount) > 0 && (
            <div className={cn("flex justify-between text-zinc-900", modern58 ? "font-medium" : "font-medium")}>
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
                {sanitizeEscPosText(data.taxName || "Pajak Resto PB1")}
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
            style={{ fontSize: `${totalDisplayPx}px`, ...mainLineHeightStyle(totalDisplayPx) }}
            className={cn(
              "flex justify-between items-baseline border-t border-dashed border-zinc-400 text-zinc-950",
              modern58 ? "border-t-0 mt-0 pt-0" : "pt-1",
              totalWeightClass,
            )}
          >
            <span>TOTAL</span>
            <span>{formatRupiah(data.total)}</span>
          </div>

          {cashVal !== undefined && cashVal > 0 ? (
            <div className={cn(modernGapClass("space-y-0.5 pt-0.5", "space-y-0 pt-2"))}>
              <div className="flex justify-between text-zinc-800 font-normal">
                <span>TUNAI</span>
                <span>{formatRupiah(cashVal)}</span>
              </div>
              {changeVal !== undefined && (
                <div className="flex justify-between text-zinc-800 font-normal">
                  <span>KEMBALI</span>
                  <span>{formatRupiah(changeVal)}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="flex justify-between text-zinc-800 font-normal">
              <span>{formatReceiptPaymentMethod(data.paymentMethod)}</span>
              <span>{formatRupiah(data.total)}</span>
            </div>
          )}
        </div>

        {/* Divider */}
        <div className={thermalDividerClass} />

        {/* 5. Footer (Center) */}
        {showFooter && footerMessage && (
          <div
            style={{
              fontSize: `${footerTextPx}px`,
              wordBreak: "normal",
              overflowWrap: "break-word",
              ...mainLineHeightStyle(footerTextPx),
            }}
            className={cn(
              "text-center px-1 whitespace-pre-line text-zinc-700",
              modernGapClass("leading-relaxed", ""),
              useModernSans ? (modern58 ? "" : "font-sans") : "font-mono",
            )}
          >
            {footerMessage}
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
                className={cn("text-zinc-700 text-center tracking-wide", modern58 ? "font-medium" : "font-bold")}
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
