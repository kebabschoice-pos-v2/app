import { useState, useMemo, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Printer,
  Search,
  Receipt,
  Store,
  UserRound,
  Clock,
  Share2,
  Download,
  CheckCircle2,
  Calendar,
  CreditCard,
  QrCode,
  DollarSign,
  WalletCards,
  ArrowLeft,
  Bluetooth,
  Usb,
  Send,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Link } from "@tanstack/react-router";
import { resolveActiveStaffOutlet } from "@/services/outlet.service";
import { getUserRole } from "@/integrations/supabase/role-resolver";
import { shareReceiptImage } from "@/lib/receipt-image";
import { normalizeLogoShape, normalizeReceiptPrintMode } from "@/lib/receipt-normalize";
import { resolveReceiptSettingsForPrint } from "@/lib/receipt-print-settings";
import { prefetchReceiptLogo } from "@/lib/receipt-logo-cache";
import {
  printReceipt,
  kickCashDrawer,
  getSavedPrinterConfig,
  subscribePrinterStatus,
  subscribePrintMutex,
  isPrintMutexLocked,
  connectBluetoothPrinter,
  connectUsbPrinter,
  disconnectPrinter,
  type ConnectedPrinterInfo,
} from "@/services/thermal-printer.service";
import {
  getActiveReceiptSettings,
  loadActiveReceiptSettings,
  resolveActivePosOutletName,
  RECEIPT_SETTINGS_UPDATED_EVENT,
  type ReceiptSettings,
} from "@/services/receipt.service";
import { ReceiptPaperView } from "@/components/kebabschoicepos/ReceiptPaperView";
import { deduplicateSalesOrders } from "@/lib/sales-order-dedupe";

interface ReceiptOrder {
  id: string;
  order_number: string;
  created_at: string;
  total: number;
  subtotal?: number;
  discount_amount?: number;
  service_charge?: number;
  tax_amount?: number;
  order_type?: string | null;
  table_number?: string | null;
  payment_method: string;
  status: string;
  channel?: string | null;
  customer_id?: string | null;
  outlet_id?: string | null;
  outlet_name?: string;
  outlet_address?: string;
  cashier_name?: string;
  customer_name?: string;
  cashReceived?: number;
  changeAmount?: number;
  items?: Array<{
    name: string;
    quantity: number;
    unit_price: number;
    subtotal: number;
    variant_name?: string | null;
    notes?: string | null;
    unit_base_price?: number | null;
    selected_variant?: any;
    selected_variant_groups?: any[];
    selected_modifiers?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }>;
    selected_addons?: Array<string | { name?: string | null; price?: number | null; price_adjustment?: number | null }>;
  }>;
}

export function PosReceiptPage({ snapshot }: { snapshot?: any }) {
  const { t } = useTranslation();
  const [orders, setOrders] = useState<ReceiptOrder[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<ReceiptOrder | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [businessProfile, setBusinessProfile] = useState<any>(null);
  const receiptPrintRef = useRef<HTMLDivElement>(null);
  const [printerInfo, setPrinterInfo] = useState<ConnectedPrinterInfo>({
    type: "none",
    name: "Standar (Browser)",
    status: "disconnected",
    paperSize: "58mm",
    openCashDrawerOnCash: true,
  });
  const [receiptSettings, setReceiptSettings] = useState<ReceiptSettings>(() =>
    getActiveReceiptSettings(),
  );
  const [activeOutletName, setActiveOutletName] = useState<string>(
    () => resolveActivePosOutletName() || "",
  );
  const [isPrinting, setIsPrinting] = useState(false);
  const [isMutexLocked, setIsMutexLocked] = useState(() => isPrintMutexLocked());
  const isPrintingRef = useRef(false);
  const isPrintBusy = isPrinting || isMutexLocked;

  useEffect(() => {
    const unsubMutex = subscribePrintMutex((locked) => setIsMutexLocked(locked));
    return () => unsubMutex();
  }, []);

  useEffect(() => {
    const bizId = snapshot?.businessId || businessProfile?.id;
    const outId = selectedOrder?.outlet_id || null;
    loadActiveReceiptSettings(bizId, outId).then((s) => setReceiptSettings(s)).catch(() => {});
    const onSettingsUpdate = (e: any) => {
      if (e.detail) setReceiptSettings(e.detail);
      else setReceiptSettings(getActiveReceiptSettings(bizId, outId));
    };
    window.addEventListener(RECEIPT_SETTINGS_UPDATED_EVENT, onSettingsUpdate);
    return () => window.removeEventListener(RECEIPT_SETTINGS_UPDATED_EVENT, onSettingsUpdate);
  }, [selectedOrder?.outlet_id, snapshot?.businessId, businessProfile?.id]);

  useEffect(() => {
    const unsub = subscribePrinterStatus((info) => setPrinterInfo(info));
    return () => unsub();
  }, []);

  // Load orders and business profile from Supabase & Snapshot
  useEffect(() => {
    async function loadData() {
      setIsLoading(true);
      try {
        // 1. Resolve active outlet for POS / staff first so we read the parent business_id of that branch!
        const { data: authData } = await supabase.auth.getUser();
        const userRole = authData?.user ? await getUserRole(authData.user.id) : null;
        const staffOutlet = await resolveActiveStaffOutlet(authData?.user?.id);
        const resolvedStaffBranchName =
          resolveActivePosOutletName(staffOutlet?.outletName, staffOutlet?.outletId) || "";
        if (resolvedStaffBranchName) {
          setActiveOutletName(resolvedStaffBranchName);
        }

        let parentBusinessId = snapshot?.businessId || "";
        if (
          staffOutlet?.outletId &&
          staffOutlet.outletId !== "default" &&
          staffOutlet.outletId !== "all"
        ) {
          const { data: outRow } = await supabase
            .from("outlets")
            .select("id, business_id")
            .eq("id", staffOutlet.outletId)
            .maybeSingle();
          if (outRow?.business_id) {
            parentBusinessId = outRow.business_id;
          }
        }

        // 2. Fetch business details scoped to parentBusinessId when known
        let busQuery = supabase
          .from("businesses")
          .select("id, name, logo, address, phone, city");
        if (parentBusinessId) {
          busQuery = busQuery.eq("id", parentBusinessId) as any;
        }
        const { data: bus } = await busQuery.limit(1).maybeSingle();
        if (bus) setBusinessProfile(bus);

        if (typeof navigator === "undefined" || navigator.onLine !== false) {
          const syncOutId =
            staffOutlet?.outletId &&
            staffOutlet.outletId !== "default" &&
            staffOutlet.outletId !== "all"
              ? staffOutlet.outletId
              : undefined;
          loadActiveReceiptSettings(parentBusinessId || bus?.id || undefined, syncOutId)
            .then((fresh) => setReceiptSettings(fresh))
            .catch(() => {});
        }

        let orderQuery = supabase
          .from("sales_orders")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(50);

        const isOwner = userRole === "owner" || userRole === "admin";
        const storedActiveOutlet = typeof window !== "undefined" ? localStorage.getItem("kebabschoicepos_active_outlet_id") : null;
        if ((!isOwner || (storedActiveOutlet && storedActiveOutlet !== "all")) && staffOutlet?.outletId && staffOutlet.outletId !== "default" && staffOutlet.outletId !== "all") {
          orderQuery = orderQuery.eq("outlet_id", staffOutlet.outletId);
        }

        const { data: orderRows } = await orderQuery;

        let mapped: ReceiptOrder[] = [];

        if (orderRows && orderRows.length > 0) {
          // Fetch order items for these orders
          const orderIds = orderRows.map((o) => o.id);
          const { data: itemRows } = await supabase
            .from("sales_order_items")
            .select("*")
            .in("order_id", orderIds);

          // Customer mapping
          const { data: customerRows } = await supabase.from("customers").select("id, name");
          const custMap: Record<string, string> = {};
          (customerRows || []).forEach((c) => {
            custMap[c.id] = c.name;
          });

          // Outlet mapping
          const { data: outletRows } = await supabase.from("outlets").select("id, name, address, settings");
          const outletMap: Record<string, { name: string; address?: string; settings?: any }> = {};
          (outletRows || []).forEach((o: any) => {
            outletMap[o.id] = { name: o.name, address: o.address || undefined, settings: o.settings };
          });

          mapped = (orderRows as any[]).map((ord: any) => {
            const relatedItems = (itemRows || [])
              .filter((it) => it.order_id === ord.id)
              .map((it) => {
                const selectedOptions = (it.selected_options || {}) as any;
                return {
                  name: it.name || "Item Menu",
                  quantity: it.quantity || 1,
                  unit_price: Number(it.unit_price) || 0,
                  subtotal: Number(it.subtotal) || Number(it.unit_price) || 0,
                  variant_name: it.variant_name,
                  notes: it.notes,
                  unit_base_price:
                    selectedOptions.unit_base_price == null
                      ? null
                      : Number(selectedOptions.unit_base_price),
                  selected_variant: selectedOptions.variant,
                  selected_variant_groups: selectedOptions.variant_groups,
                  selected_modifiers: selectedOptions.modifiers,
                  selected_addons: selectedOptions.addons,
                };
              });

            const outInfo = ord.outlet_id ? outletMap[ord.outlet_id] : null;
            return {
              id: ord.id,
              order_number: ord.order_number,
              created_at: ord.created_at,
              total: Number(ord.total) || 0,
              subtotal: ord.subtotal != null ? Number(ord.subtotal) : undefined,
              discount_amount: ord.discount_amount != null ? Number(ord.discount_amount) : undefined,
              service_charge: ord.service_charge != null ? Number(ord.service_charge) : undefined,
              tax_amount: ord.tax_amount != null ? Number(ord.tax_amount) : undefined,
              order_type: ord.order_type || null,
              table_number: ord.table_number || null,
              payment_method: ord.payment_method || "CASH",
              status: ord.status || "paid",
              channel: ord.channel,
              customer_id: ord.customer_id,
              outlet_id: ord.outlet_id,
              outlet_name:
                outInfo?.name ||
                resolveActivePosOutletName(ord.outlet_name, ord.outlet_id) ||
                resolvedStaffBranchName ||
                "",
              outlet_address: outInfo?.address,
              cashier_name: "Kasir POS",
              customer_name: ord.customer_name || (ord.customer_id ? custMap[ord.customer_id] : "Pelanggan Umum"),
              items:
                relatedItems.length > 0
                  ? relatedItems
                  : [
                      {
                        name: `Order POS #${ord.order_number}`,
                        quantity: 1,
                        unit_price: Number(ord.total) || 0,
                        subtotal: Number(ord.total) || 0,
                      },
                    ],
            };
          });
        }

        // Merge snapshot orders if available
        if (snapshot?.orders && Array.isArray(snapshot.orders)) {
          const existingIds = new Set(mapped.map((m) => m.id));
          snapshot.orders.forEach((so: any) => {
            if (so && so.id && !existingIds.has(so.id)) {
              mapped.push({
                id: so.id,
                order_number: so.order_number || so.id,
                created_at: so.created_at || new Date().toISOString(),
                total: Number(so.total) || 0,
                subtotal: so.subtotal != null ? Number(so.subtotal) : undefined,
                discount_amount: so.discount_amount != null ? Number(so.discount_amount) : undefined,
                service_charge: so.service_charge != null ? Number(so.service_charge) : undefined,
                tax_amount: so.tax_amount != null ? Number(so.tax_amount) : undefined,
                order_type: so.order_type || null,
                table_number: so.table_number || null,
                payment_method: (so.payment_method || "CASH").toUpperCase(),
                status: so.status || "paid",
                channel: so.channel,
                customer_id: so.customer_id,
                outlet_id: so.outlet_id,
                outlet_name:
                  resolveActivePosOutletName(so.outlet_name, so.outlet_id) ||
                  resolvedStaffBranchName ||
                  "",
                cashier_name: "Kasir POS",
                customer_name: so.customer_name || "Pelanggan Umum",
                cashReceived: so.cashReceived,
                changeAmount: so.changeAmount,
                items: [
                  {
                    name: `Order POS #${so.order_number || so.id}`,
                    quantity: 1,
                    unit_price: Number(so.total) || 0,
                    subtotal: Number(so.total) || 0,
                  },
                ],
              });
              existingIds.add(so.id);
            }
          });
        }

        // Merge recent orders and last receipt from localStorage
        try {
          const rawRecent = localStorage.getItem("kebabschoicepos_recent_orders");
          const recentOrders = rawRecent ? JSON.parse(rawRecent) : [];
          const existingIds = new Set(mapped.map((m) => m.id));

          if (Array.isArray(recentOrders)) {
            recentOrders.forEach((ro: any) => {
              if (ro && ro.id && !existingIds.has(ro.id)) {
                mapped.unshift({
                  id: ro.id,
                  order_number: ro.order_number || ro.id,
                  created_at: ro.created_at || new Date().toISOString(),
                  total: Number(ro.total) || 0,
                  subtotal: ro.subtotal != null ? Number(ro.subtotal) : undefined,
                  discount_amount: ro.discount_amount != null ? Number(ro.discount_amount) : undefined,
                  service_charge: ro.service_charge != null ? Number(ro.service_charge) : undefined,
                  tax_amount: ro.tax_amount != null ? Number(ro.tax_amount) : undefined,
                  order_type: ro.order_type || null,
                  table_number: ro.table_number || null,
                  payment_method: (ro.payment_method || "CASH").toUpperCase(),
                  status: ro.status || "paid",
                  channel: ro.channel,
                  customer_id: ro.customer_id,
                  outlet_id: ro.outlet_id,
                  outlet_name:
                    resolveActivePosOutletName(ro.outlet_name, ro.outlet_id) ||
                    resolvedStaffBranchName ||
                    "",
                  outlet_address: ro.outlet_address,
                  cashier_name: ro.cashier_name || "Kasir POS",
                  customer_name: ro.customer_name || "Pelanggan Umum",
                  cashReceived: ro.cashReceived,
                  changeAmount: ro.changeAmount,
                  items: ro.items || [
                    {
                      name: `Order POS #${ro.order_number || ro.id}`,
                      quantity: 1,
                      unit_price: Number(ro.total) || 0,
                      subtotal: Number(ro.total) || 0,
                    },
                  ],
                });
                existingIds.add(ro.id);
              } else if (ro && ro.id && existingIds.has(ro.id)) {
                const target = mapped.find((m) => m.id === ro.id);
                if (target) {
                  if (ro.cashReceived !== undefined) target.cashReceived = ro.cashReceived;
                  if (ro.changeAmount !== undefined) target.changeAmount = ro.changeAmount;
                }
              }
            });
          }

          // Check last receipt
          const rawLast = localStorage.getItem("kebabschoicepos_last_receipt");
          if (rawLast) {
            const lastRec = JSON.parse(rawLast);
            if (lastRec && lastRec.orderNumber) {
              const matched = mapped.find(
                (m) =>
                  m.id === lastRec.orderNumber ||
                  (m.order_number === lastRec.orderNumber &&
                    (!lastRec.createdAt ||
                      !m.created_at ||
                      String(m.created_at).slice(0, 10) === String(lastRec.createdAt).slice(0, 10))),
              );
              if (matched) {
                if (lastRec.cashReceived !== undefined) matched.cashReceived = lastRec.cashReceived;
                if (lastRec.changeAmount !== undefined) matched.changeAmount = lastRec.changeAmount;
              }
            }
          }
        } catch {
          // ignore localStorage parsing errors
        }

        // Sort descending by created_at
        mapped = deduplicateSalesOrders(mapped) as ReceiptOrder[];
        mapped.sort((a, b) => {
          const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
          const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
          return timeB - timeA;
        });

        setOrders(mapped);
        if (mapped.length > 0 && mapped[0]) {
          setSelectedOrder(mapped[0]);
        }
      } catch (err) {
        console.error("Failed to load receipt orders:", err);
      } finally {
        setIsLoading(false);
      }
    }

    loadData();
  }, [snapshot]);

  const filteredOrders = useMemo(() => {
    return orders.filter((ord) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        ord.order_number.toLowerCase().includes(q) ||
        (ord.customer_name && ord.customer_name.toLowerCase().includes(q)) ||
        (ord.outlet_name && ord.outlet_name.toLowerCase().includes(q))
      );
    });
  }, [orders, searchQuery]);

  const formatRupiah = (val: number) =>
    new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      minimumFractionDigits: 0,
    }).format(val);

  const handlePrint = async () => {
    if (!selectedOrder || isPrintingRef.current || isPrintMutexLocked()) return;
    isPrintingRef.current = true;
    setIsPrinting(true);
    try {
      // v2.0.120: cetak ulang struk tidak boleh terblokir server. Offline -> cache seketika;
      // online -> refresh maks 1500 ms lalu fallback diam-diam ke cache dan tetap lanjut cetak.
      const printBizId = snapshot?.businessId || businessProfile?.id || undefined;
      const printOutId = selectedOrder.outlet_id || null;
      let printSettings: ReceiptSettings;
      try {
        printSettings = await resolveReceiptSettingsForPrint({
          businessId: printBizId,
          outletId: printOutId,
          cachedSettings: getActiveReceiptSettings(printBizId, printOutId),
          refresh: () => loadActiveReceiptSettings(printBizId, printOutId),
        });
      } catch (settingsError) {
        console.warn("[PosReceiptPage] Gagal refresh receipt settings, memakai cache:", settingsError);
        printSettings = getActiveReceiptSettings(printBizId, printOutId);
      }
      setReceiptSettings(printSettings);
      prefetchReceiptLogo(printSettings.logo_url || businessProfile?.logo || null);

      const printerConfig = getSavedPrinterConfig();
      const headerTitle =
        receiptSettings.store_name ??
        printerConfig.storeName ??
        businessProfile?.name ??
        "";
      const branchAddress =
        receiptSettings.address ??
        printerConfig.branchAddress ??
        selectedOrder.outlet_address ??
        businessProfile?.address ??
        "";
      const storePhone = receiptSettings.phone ?? businessProfile?.phone ?? "";
      const footerText =
        receiptSettings.receipt_footer ??
        printerConfig.footerMessage ??
        "";

      const rawLogo = receiptSettings.logo_url || businessProfile?.logo;
      const activeLogo =
        rawLogo &&
        typeof rawLogo === "string" &&
        rawLogo.trim() &&
        rawLogo !== "null" &&
        rawLogo !== "undefined" &&
        !rawLogo.startsWith("[object")
          ? rawLogo.trim()
          : "/logo-brand.png?v=2";

      const effectiveOutletName =
        resolveActivePosOutletName(selectedOrder.outlet_name, selectedOrder.outlet_id) ||
        activeOutletName ||
        undefined;

      const result = await printReceipt({
        businessId: receiptSettings.business_id,
        outletId: receiptSettings.outlet_id || selectedOrder.outlet_id || undefined,
        storeName: receiptSettings.store_name ?? headerTitle,
        outletName: effectiveOutletName,
        branchAddress: receiptSettings.address ?? branchAddress,
        address: receiptSettings.address ?? branchAddress,
        phone: receiptSettings.phone ?? storePhone,
        logoUrl: activeLogo,
        headerMessage: receiptSettings.receipt_header,
        receiptHeader: receiptSettings.receipt_header,
        footerMessage: receiptSettings.receipt_footer ?? footerText,
        receiptFooter: receiptSettings.receipt_footer ?? footerText,
        paperSize: receiptSettings.paper_size,
        fontSize: receiptSettings.font_size,
        showLogo: receiptSettings.show_logo,
        showBusinessName: receiptSettings.show_business_name,
        showAddress: receiptSettings.show_address,
        showPhone: receiptSettings.show_phone,
        showCashier: receiptSettings.show_cashier,
        showQueue: receiptSettings.show_queue,
        showTax: receiptSettings.show_tax,
        showDiscount: receiptSettings.show_discount,
        showFooter: receiptSettings.show_footer,
        logo_size: receiptSettings.logo_size,
        header_font_size: receiptSettings.header_font_size,
        body_font_size: receiptSettings.body_font_size,
        footer_font_size: receiptSettings.footer_font_size,
        store_name_size: receiptSettings.store_name_size,
        show_qr: receiptSettings.show_qr,
        qr_url: receiptSettings.qr_url,
        qr_label: receiptSettings.qr_label,
        print_mode: normalizeReceiptPrintMode(receiptSettings.print_mode),
        logo_shape: normalizeLogoShape(receiptSettings.logo_shape),
        orderNumber: selectedOrder.order_number,
        orderType: selectedOrder.order_type || undefined,
        tableNumber: selectedOrder.table_number || undefined,
        cashierName: selectedOrder.cashier_name || "Kasir POS",
        customerName: selectedOrder.customer_name,
        createdAt: selectedOrder.created_at,
        date: new Date(selectedOrder.created_at).toLocaleString("id-ID"),
        items: (selectedOrder.items || []).map((it) => ({
          name: it.variant_name ? `${it.name} (${it.variant_name})` : it.name,
          variantName: it.variant_name || (it as any).variantName || null,
          selected_variant: (it as any).selected_variant,
          selected_variant_groups: (it as any).selected_variant_groups,
          selected_modifiers: (it as any).selected_modifiers,
          selected_addons: (it as any).selected_addons,
          notes: (it as any).notes,
          quantity: it.quantity,
          qty: it.quantity,
          price: it.unit_price,
          unit_base_price: it.unit_base_price,
          subtotal: it.subtotal,
        })),
        subtotal: selectedOrder.subtotal ?? selectedOrder.total,
        discount: selectedOrder.discount_amount ?? 0,
        serviceCharge: selectedOrder.service_charge ?? 0,
        tax: selectedOrder.tax_amount ?? 0,
        total: selectedOrder.total,
        paymentMethod: selectedOrder.payment_method || "CASH",
        cashTendered: selectedOrder.cashReceived,
        change: selectedOrder.changeAmount,
      }, {
        ...printSettings,
        print_mode: normalizeReceiptPrintMode(printSettings.print_mode),
        logo_shape: normalizeLogoShape(printSettings.logo_shape),
      });
      if (result.mode === "thermal") {
        toast.success("Struk berhasil dicetak ke printer thermal!");
      }
    } catch (err: any) {
      console.warn("Thermal print fallback to browser:", err);
      if ((window as any).Capacitor?.isNativePlatform?.()) {
        toast.error(
          "Gagal mencetak ke printer Bluetooth: " +
            (err?.message || "Pastikan printer menyala & terhubung."),
        );
      } else {
        window.print();
      }
    } finally {
      isPrintingRef.current = false;
      setIsPrinting(false);
    }
  };

  const handleKickDrawer = async () => {
    const success = await kickCashDrawer();
    if (success) {
      toast.success("Perintah pulsa laci kas (ESC p 0) terkirim!");
    } else {
      toast.info("Perintah laci kas dikirim (Pastikan printer thermal terhubung).");
    }
  };

  const handleShare = () => {
    if (!selectedOrder) return;
    const text = `*STRUK PEMBELIAN - ${businessProfile?.name || "KebabsChoicePOS"}*\nNo: ${selectedOrder.order_number}\nOutlet: ${selectedOrder.outlet_name}\nTanggal: ${new Date(selectedOrder.created_at).toLocaleString("id-ID")}\nTotal: ${formatRupiah(selectedOrder.total)}\nStatus: LUNAS (${selectedOrder.payment_method.toUpperCase()})\nTerima Kasih!`;
    if (navigator.share) {
      navigator.share({ title: "Struk POS", text }).catch(() => undefined);
    } else {
      navigator.clipboard.writeText(text);
      toast.success("Teks struk berhasil disalin ke clipboard!");
    }
  };

  return (
    <div className="space-y-3 w-full max-w-none">
      {/* Header */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between rounded-2xl border border-border bg-card/82 p-3.5 sm:p-4 shadow-soft backdrop-blur-2xl">
        <div>
          <div className="flex items-center gap-2">
            <Link
              to="/pos"
              className="inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-foreground mr-1"
            >
              <ArrowLeft className="size-3.5" />
              Kembali ke POS
            </Link>
            <Badge variant="outline" className="border-primary/20 text-primary bg-primary/5 text-xs">
              POS Struk Center
            </Badge>
          </div>
          <h1 className="text-xl sm:text-2xl font-black tracking-normal mt-0.5">Cetak Struk Transaksi</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Cetak ulang struk kasir thermal 58mm/80mm, unduh bukti pembayaran digital, dan kirim via
            WhatsApp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background/80 px-2.5 py-1 text-xs font-semibold">
            {printerInfo.status === "connected" ? (
              <>
                <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-foreground font-bold">
                  {printerInfo.type === "bluetooth" ? "BT: " : "USB: "}
                  {printerInfo.name}
                </span>
                <button
                  onClick={() => disconnectPrinter()}
                  className="ml-1 text-xs text-muted-foreground hover:text-destructive underline"
                >
                  Putus
                </button>
              </>
            ) : (
              <>
                <span className="size-2 rounded-full bg-muted-foreground/40" />
                <span className="text-muted-foreground">Printer: Standar (Browser)</span>
                <button
                  onClick={() => connectBluetoothPrinter().catch(() => {})}
                  className="ml-1 text-xs text-primary hover:underline font-bold"
                >
                  +BT
                </button>
                <button
                  onClick={() => connectUsbPrinter().catch(() => {})}
                  className="ml-0.5 text-xs text-primary hover:underline font-bold"
                >
                  +USB
                </button>
              </>
            )}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={handleKickDrawer}
            title="Kirim sinyal pulsa buka laci kas (ESC p 0)"
            className="rounded-xl gap-1.5 font-bold h-9 px-3 text-xs"
          >
            <WalletCards className="size-3.5" />
            Buka Laci
          </Button>

          <Button
            size="sm"
            onClick={handlePrint}
            disabled={!selectedOrder || isPrintBusy}
            className="rounded-xl gap-1.5 font-bold shadow-brand h-9 px-3.5 text-xs"
          >
            {isPrintBusy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Printer className="size-3.5" />
            )}
            {isPrintBusy ? "Mencetak..." : "Cetak Struk Ini"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!selectedOrder}
            onClick={async () => {
              if (!selectedOrder) return;
              const printerConfig = getSavedPrinterConfig();
              const headerTitle =
                receiptSettings.store_name ??
                printerConfig.storeName ??
                businessProfile?.name ??
                "";
              const branchAddress =
                receiptSettings.address ??
                printerConfig.branchAddress ??
                selectedOrder.outlet_address ??
                businessProfile?.address ??
                "";
              const storePhone = receiptSettings.phone ?? businessProfile?.phone ?? "";
              const footerText =
                receiptSettings.receipt_footer ??
                printerConfig.footerMessage ??
                "";
              const effectiveWaOutletName =
                resolveActivePosOutletName(selectedOrder.outlet_name, selectedOrder.outlet_id) ||
                activeOutletName ||
                "";

              const res = await shareReceiptImage({
                storeName: headerTitle,
                outletName: effectiveWaOutletName,
                branchAddress,
                address: branchAddress,
                phone: storePhone,
                logoUrl: receiptSettings.logo_url,
                receiptHeader: receiptSettings.receipt_header,
                footerMessage: footerText,
                paperSize: receiptSettings.paper_size,
                showLogo: receiptSettings.show_logo,
                showBusinessName: receiptSettings.show_business_name,
                showAddress: receiptSettings.show_address,
                showPhone: receiptSettings.show_phone,
                showCashier: receiptSettings.show_cashier,
                showQueue: receiptSettings.show_queue,
                showTax: receiptSettings.show_tax,
                showDiscount: receiptSettings.show_discount,
                showFooter: receiptSettings.show_footer,
                logo_size: receiptSettings.logo_size,
                header_font_size: receiptSettings.header_font_size,
                body_font_size: receiptSettings.body_font_size,
                footer_font_size: receiptSettings.footer_font_size,
                store_name_size: receiptSettings.store_name_size,
                show_qr: receiptSettings.show_qr,
                qr_url: receiptSettings.qr_url,
                qr_label: receiptSettings.qr_label,
                orderNumber: selectedOrder.order_number,
                orderType: selectedOrder.order_type || undefined,
                tableNumber: selectedOrder.table_number || undefined,
                customerName: selectedOrder.customer_name,
                cashierName: selectedOrder.cashier_name || "Kasir POS",
                paymentMethod: selectedOrder.payment_method || "CASH",
                createdAt: selectedOrder.created_at,
                items: (selectedOrder.items || []).map((it) => ({
                  name: it.name,
                  variant: it.variant_name || null,
                  notes: it.notes || null,
                  quantity: it.quantity,
                  price: it.unit_price,
                  unit_base_price: it.unit_base_price,
                  subtotal: it.subtotal,
                  selected_modifiers: it.selected_modifiers || [],
                  selected_addons: it.selected_addons || [],
                })),
                subtotal: selectedOrder.subtotal ?? selectedOrder.total,
                discountAmount: selectedOrder.discount_amount ?? 0,
                serviceChargeAmount: selectedOrder.service_charge ?? 0,
                taxAmount: selectedOrder.tax_amount ?? 0,
                total: selectedOrder.total,
                cashReceived: selectedOrder.cashReceived,
                changeAmount: selectedOrder.changeAmount,
              });
              if (res === "downloaded") {
                toast.success("Gambar struk PNG diunduh — lampirkan pada chat WhatsApp.");
              }
            }}
            className="rounded-xl gap-1.5 font-bold h-9 px-3.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            <Send className="size-3.5" />
            Kirim Struk WA
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleShare}
            disabled={!selectedOrder}
            className="rounded-xl gap-1.5 font-bold h-9 px-3 text-xs"
          >
            <Share2 className="size-3.5" />
            Bagikan
          </Button>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-12">
        {/* Left Column: Orders List */}
        <div className="lg:col-span-5 space-y-2.5">
          <div className="rounded-2xl border border-border bg-card p-3 space-y-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari No. Order / Pelanggan..."
                className="pl-9 h-9 rounded-xl text-xs bg-background"
              />
            </div>
            <div className="flex items-center justify-between text-xs text-muted-foreground font-semibold px-0.5">
              <span>{filteredOrders.length} Transaksi Terpilih</span>
              <span>Terbaru</span>
            </div>
          </div>

          <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
            {isLoading ? (
              <div className="p-6 text-center text-muted-foreground text-xs">
                Memuat daftar transaksi...
              </div>
            ) : filteredOrders.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-6 text-center text-muted-foreground text-xs">
                Tidak ada transaksi yang cocok.
              </div>
            ) : (
              filteredOrders.map((ord) => {
                const isSelected = selectedOrder?.id === ord.id;
                return (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => setSelectedOrder(ord)}
                    className={`w-full text-left rounded-xl border py-2.5 px-3.5 transition-all ${
                      isSelected
                        ? "border-primary bg-primary/10 shadow-xs ring-1 ring-primary"
                        : "border-border bg-card/60 hover:bg-secondary/70"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs sm:text-sm text-foreground">{ord.order_number}</span>
                      <span className="font-extrabold text-xs sm:text-sm text-primary tabular-nums">
                        {formatRupiah(ord.total)}
                      </span>
                    </div>

                    <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                      <span className="flex items-center gap-1 font-semibold truncate">
                        <Store className="size-3 text-primary shrink-0" />
                        <span className="truncate">{ord.outlet_name}</span>
                      </span>
                      <span className="flex items-center gap-1 shrink-0">
                        <Clock className="size-3" />
                        {new Date(ord.created_at).toLocaleTimeString("id-ID", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between pt-1.5 border-t border-border/50 text-xs">
                      <span className="font-semibold text-muted-foreground truncate">{ord.customer_name}</span>
                      <Badge
                        variant="secondary"
                        className="uppercase font-bold text-[11px] px-1.5 py-0"
                      >
                        {ord.payment_method}
                      </Badge>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Thermal Receipt Preview */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl border border-border bg-card p-3.5 sm:p-4 shadow-soft flex flex-col items-center">
            <div className="w-full flex items-center justify-between mb-3 pb-2 border-b border-border">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Pratinjau Struk Thermal (58mm/80mm)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!selectedOrder || isPrintBusy}
                  className="rounded-xl h-8 text-xs font-bold gap-1"
                  onClick={handlePrint}
                >
                  {isPrintBusy ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <Printer className="size-3" />
                  )}
                  {isPrintBusy ? "Mencetak..." : "Print"}
                </Button>
              </div>
            </div>

            {selectedOrder ? (
              /* Receipt Container — unified ReceiptPaperView (<span>Tunai Diterima:</span>, <span>Kembalian:</span>) */
              <div className="w-full flex justify-center">
                {(() => {
                  const printerConfig = getSavedPrinterConfig();
                  const rawLogo = receiptSettings.logo_url || businessProfile?.logo;
                  const activeLogo =
                    rawLogo &&
                    typeof rawLogo === "string" &&
                    rawLogo.trim() &&
                    rawLogo !== "null" &&
                    rawLogo !== "undefined" &&
                    !rawLogo.startsWith("[object")
                      ? rawLogo.trim()
                      : "/logo-brand.png?v=2";
                  const headerTitle =
                    receiptSettings.store_name ??
                    printerConfig.storeName ??
                    businessProfile?.name ??
                    snapshot?.businessName ??
                    "";
                  const branchAddress =
                    receiptSettings.address ??
                    printerConfig.branchAddress ??
                    selectedOrder.outlet_address ??
                    businessProfile?.address ??
                    businessProfile?.city ??
                    "";
                  const storePhone = receiptSettings.phone ?? businessProfile?.phone ?? "";
                  const footerText =
                    receiptSettings.receipt_footer ??
                    printerConfig.footerMessage ??
                    "";

                  return (
                    <ReceiptPaperView
                      id="pos-printable-receipt"
                      ref={receiptPrintRef}
                      data={{
                        orderNumber: selectedOrder.order_number,
                        createdAt: selectedOrder.created_at,
                        date: new Date(selectedOrder.created_at).toLocaleString("id-ID"),
                        orderType: selectedOrder.order_type,
                        tableNumber: selectedOrder.table_number,
                        cashierName: selectedOrder.cashier_name || "Kasir POS",
                        paymentMethod: selectedOrder.payment_method || "CASH",
                        customerName: selectedOrder.customer_name,
                        customerQueueName: selectedOrder.customer_name || selectedOrder.channel || null,
                        queueNumber: null,
                        ojolOrderCode: null,
                        outletName:
                          resolveActivePosOutletName(
                            selectedOrder.outlet_name,
                            selectedOrder.outlet_id,
                          ) || activeOutletName,
                        items: (selectedOrder.items || []).map((it) => ({
                          name: it.name,
                          variantName: it.variant_name || null,
                          quantity: it.quantity,
                          qty: it.quantity,
                          price: it.unit_price,
                          unit_base_price: it.unit_base_price,
                          subtotal: it.subtotal,
                          selected_variant: it.selected_variant,
                          selected_variant_groups: it.selected_variant_groups,
                          selected_modifiers: it.selected_modifiers || [],
                          selected_addons: it.selected_addons || [],
                          notes: it.notes || null,
                        })),
                        subtotal: selectedOrder.subtotal ?? selectedOrder.total,
                        discount: selectedOrder.discount_amount ?? 0,
                        discountAmount: selectedOrder.discount_amount ?? 0,
                        serviceCharge: selectedOrder.service_charge ?? 0,
                        serviceChargeAmount: selectedOrder.service_charge ?? 0,
                        tax: selectedOrder.tax_amount ?? 0,
                        taxAmount: selectedOrder.tax_amount ?? 0,
                        total: selectedOrder.total,
                        cashReceived: selectedOrder.cashReceived,
                        cashTendered: selectedOrder.cashReceived,
                        change: selectedOrder.changeAmount,
                        changeAmount: selectedOrder.changeAmount,
                      }}
                      settings={{
                        ...receiptSettings,
                        store_name: receiptSettings.store_name || headerTitle,
                        address: branchAddress,
                        phone: storePhone,
                        receipt_footer: footerText,
                        logo_url: activeLogo,
                      }}
                      fallbackLogo={businessProfile?.logo}
                    />
                  );
                })()}
              </div>
            ) : (
              <div className="py-20 text-center text-muted-foreground text-sm">
                Pilih transaksi dari daftar di sebelah kiri untuk melihat struk.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
