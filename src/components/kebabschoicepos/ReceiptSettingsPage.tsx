import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Receipt,
  Store,
  MapPin,
  Phone,
  Printer,
  Save,
  RefreshCw,
  Eye,
  CheckCircle2,
  Sliders,
  Image as ImageIcon,
  Upload,
  Building,
  Info,
  QrCode,
  FileText,
  ShieldAlert,
  Bluetooth,
  Usb,
  WalletCards,
  PowerOff,
  RotateCcw,
  Zap,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  getReceiptSettings,
  updateReceiptSettings,
  uploadReceiptLogo,
  type ReceiptSettings,
  type ReceiptSettingsInput,
} from "@/services/receipt.service";
import { getOutletList, type OutletItem } from "@/services/outlet.service";
import { supabase } from "@/integrations/supabase/client";
import { getUserRole, isOwnerOrAdminRole } from "@/integrations/supabase/role-resolver";
import {
  connectBluetoothPrinter,
  connectUsbPrinter,
  disconnectPrinter,
  getAutoPrintReceipt,
  setAutoPrintReceipt,
  subscribeAutoPrintReceipt,
  subscribePrinterStatus,
  kickCashDrawer,
  testThermalPrint,
  type ConnectedPrinterInfo,
} from "@/services/thermal-printer.service";
import { ReceiptPaperView } from "@/components/kebabschoicepos/ReceiptPaperView";
import {
  logoShapePreviewClass,
  normalizeLogoShape,
  normalizeReceiptPrintMode,
  shouldShowReceiptTextPxControls,
} from "@/lib/receipt-normalize";
import { RECEIPT_SETTINGS_PREVIEW_ITEMS } from "@/lib/receipt-format";
import { getActiveReceiptSettings } from "@/lib/receipt-settings-cache";
import {
  RECEIPT_SETTINGS_LOAD_TIMEOUT_MS,
  settleWithTimeout,
} from "@/lib/receipt-settings-timeout";
import { withAsyncTimeout } from "@/lib/async-timeout";
import {
  normalizeThermalFontScale,
  normalizeThermalFontWeight,
  normalizeThermalPrintStyle,
} from "@/lib/receipt-thermal-modern";

/** Hard ceiling (ms) for the UI "Simpan Pengaturan" handler so it can never hang. */
const RECEIPT_SETTINGS_SAVE_TIMEOUT_MS = 45_000;

export function ReceiptSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [businessLogo, setBusinessLogo] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<string | null>("owner");
  const [isConnectingPrinter, setIsConnectingPrinter] = useState(false);
  const [isTestingPrinter, setIsTestingPrinter] = useState(false);
  const [printerInfo, setPrinterInfo] = useState<ConnectedPrinterInfo>({
    type: "none",
    name: "Belum Terhubung",
    status: "disconnected",
    paperSize: "58mm",
    openCashDrawerOnCash: true,
  });

  // Outlet state for multi-branch receipts
  const [outlets, setOutlets] = useState<OutletItem[]>([]);
  const [selectedOutletId, setSelectedOutletId] = useState<string>(""); // "" = HQ Default (all outlets)

  // Receipt Form State
  const [form, setForm] = useState<ReceiptSettingsInput>({
    store_name: "",
    receipt_header: "",
    receipt_footer: "",
    logo_url: null,
    show_business_name: true,
    show_logo: true,
    show_address: true,
    show_phone: true,
    show_cashier: true,
    show_queue: true,
    show_tax: true,
    show_discount: true,
    show_footer: true,
    paper_size: "58mm",
    font_size: "md",
    logo_size: "md",
    header_font_size: "sm",
    body_font_size: "md",
    footer_font_size: "sm",
    store_name_size: "lg",
    show_qr: false,
    qr_url: "",
    qr_label: "",
    print_mode: "wysiwyg_image",
    menu_text_size: "normal" as const,
    logo_shape: "square",
    logo_width_px: 150,
    store_name_px: 20,
    header_info_px: 12,
    meta_text_px: 11,
    item_text_px: 13,
    total_text_px: 16,
    footer_text_px: 11,
    qr_size_px: 150,
    feed_lines: 2,
    auto_print_receipt: false,
    auto_print: false,
    thermal_print_style: "modern",
    thermal_font_weight: "bold",
    thermal_font_scale: 100,
    address: "",
    phone: "",
  });

  const canEdit = isOwnerOrAdminRole(userRole);
  // v2.0.121: Mode Cepat (fast_text) memakai font bawaan ESC/POS, jadi kontrol ukuran teks px
  // disembunyikan. Nilai px tetap dipertahankan di state form/DB agar tidak hilang saat berganti mode.
  const thermalStyleForUi = normalizeThermalPrintStyle(form.thermal_print_style, form.print_mode);
  const showModern58SizePresets =
    thermalStyleForUi === "modern" && (form.paper_size || "58mm") === "58mm";
  const showTextPxControls = thermalStyleForUi !== "fast" && !showModern58SizePresets;

  function applyReceiptSettingsToForm(settings: ReceiptSettings) {
    setForm({
      store_name: settings.store_name ?? "",
      receipt_header: settings.receipt_header ?? "",
      receipt_footer: settings.receipt_footer ?? "",
      logo_url: settings.logo_url || null,
      show_business_name: settings.show_business_name !== false,
      show_logo: settings.show_logo !== false,
      show_address: settings.show_address !== false,
      show_phone: settings.show_phone !== false,
      show_cashier: settings.show_cashier !== false,
      show_queue: settings.show_queue !== false,
      show_tax: settings.show_tax !== false,
      show_discount: settings.show_discount !== false,
      show_footer: settings.show_footer !== false,
      paper_size: settings.paper_size || "58mm",
      font_size: settings.font_size || "md",
      logo_size: settings.logo_size || "md",
      header_font_size: settings.header_font_size || "sm",
      body_font_size: settings.body_font_size || "md",
      footer_font_size: settings.footer_font_size || "sm",
      store_name_size: settings.store_name_size || "lg",
      show_qr: Boolean(settings.show_qr),
      qr_url: settings.qr_url || "",
      qr_label: settings.qr_label || "",
      print_mode: normalizeReceiptPrintMode(settings.print_mode),
      thermal_print_style: normalizeThermalPrintStyle(
        settings.thermal_print_style,
        settings.print_mode,
      ),
      thermal_font_weight: normalizeThermalFontWeight(settings.thermal_font_weight),
      thermal_font_scale: normalizeThermalFontScale(settings.thermal_font_scale),
      menu_text_size: settings.menu_text_size === "large" ? "large" : "normal",
      logo_shape: normalizeLogoShape(settings.logo_shape),
      logo_width_px: Number.isFinite(Number(settings.logo_width_px))
        ? Number(settings.logo_width_px)
        : settings.paper_size === "80mm"
          ? 200
          : 150,
      store_name_px: Number.isFinite(Number(settings.store_name_px)) ? Number(settings.store_name_px) : 20,
      header_info_px: Number.isFinite(Number(settings.header_info_px)) ? Number(settings.header_info_px) : 12,
      meta_text_px: Number.isFinite(Number(settings.meta_text_px)) ? Number(settings.meta_text_px) : 11,
      item_text_px: Number.isFinite(Number(settings.item_text_px)) ? Number(settings.item_text_px) : 13,
      total_text_px: Number.isFinite(Number(settings.total_text_px)) ? Number(settings.total_text_px) : 16,
      footer_text_px: Number.isFinite(Number(settings.footer_text_px)) ? Number(settings.footer_text_px) : 11,
      qr_size_px: Number.isFinite(Number(settings.qr_size_px)) ? Number(settings.qr_size_px) : 150,
      feed_lines: Number.isFinite(Number((settings as any).feed_lines))
        ? Math.max(0, Math.min(6, Math.floor(Number((settings as any).feed_lines))))
        : 2,
      auto_print_receipt:
        typeof window !== "undefined" && localStorage.getItem("auto_print_receipt") !== null
          ? getAutoPrintReceipt()
          : Boolean(settings.auto_print_receipt ?? settings.auto_print ?? false),
      auto_print:
        typeof window !== "undefined" && localStorage.getItem("auto_print_receipt") !== null
          ? getAutoPrintReceipt()
          : Boolean(settings.auto_print_receipt ?? settings.auto_print ?? false),
      address: settings.address || "",
      phone: settings.phone || "",
    });
  }

  function loadBusinessLogoBackground(businessId?: string | null) {
    void (async () => {
      try {
        if (businessId) {
          const { data: b } = await supabase
            .from("businesses")
            .select("logo")
            .eq("id", businessId)
            .maybeSingle();
          if (b?.logo) {
            setBusinessLogo(b.logo);
            return;
          }
        }
        const { data: bAny } = await supabase.from("businesses").select("logo").limit(1).maybeSingle();
        if (bAny?.logo) setBusinessLogo(bAny.logo);
      } catch {
        /* logo opsional; jangan blok UI */
      }
    })();
  }

  async function loadData(targetOutletId = selectedOutletId) {
    try {
      setLoading(true);
      const { data: authData } = await supabase.auth.getUser();
      if (authData?.user) {
        const role = await getUserRole(authData.user.id);
        setUserRole(role);
      }

      const storedBizId =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_business_id") || undefined
          : undefined;
      const cachedFallback = getActiveReceiptSettings(storedBizId, targetOutletId || null);

      const [settings, outletList] = await Promise.all([
        settleWithTimeout(
          getReceiptSettings(storedBizId, targetOutletId || null),
          RECEIPT_SETTINGS_LOAD_TIMEOUT_MS,
          cachedFallback,
          "ReceiptSettingsPage.getReceiptSettings",
        ),
        settleWithTimeout(
          getOutletList().catch(() => [] as OutletItem[]),
          RECEIPT_SETTINGS_LOAD_TIMEOUT_MS,
          [] as OutletItem[],
          "ReceiptSettingsPage.getOutletList",
        ),
      ]);

      setOutlets(outletList);
      applyReceiptSettingsToForm(settings);
      loadBusinessLogoBackground(settings.business_id);
    } catch (err) {
      console.error("[ReceiptSettingsPage] Load error:", err);
      toast.error(err instanceof Error ? err.message : "Gagal memuat konfigurasi struk");
      const storedBizId =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_business_id") || undefined
          : undefined;
      applyReceiptSettingsToForm(getActiveReceiptSettings(storedBizId, targetOutletId || null));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData(selectedOutletId);
  }, [selectedOutletId]);

  useEffect(() => {
    const unsub = subscribePrinterStatus((info) => {
      setPrinterInfo(info);
    });
    const unsubAutoPrint = subscribeAutoPrintReceipt((enabled) => {
      setForm((prev) => ({
        ...prev,
        auto_print_receipt: enabled,
        auto_print: enabled,
      }));
    });
    return () => {
      unsub();
      unsubAutoPrint();
    };
  }, []);

  const handleConnectBt = async () => {
    setIsConnectingPrinter(true);
    try {
      const ok = await connectBluetoothPrinter();
      if (ok) {
        toast.success("Printer Bluetooth berhasil terhubung!", {
          description: "Siap digunakan untuk cetak struk ESC/POS langsung.",
        });
      }
    } catch (err: any) {
      toast.error("Gagal menghubungkan printer Bluetooth: " + err.message);
    } finally {
      setIsConnectingPrinter(false);
    }
  };

  const handleConnectUsb = async () => {
    setIsConnectingPrinter(true);
    try {
      const ok = await connectUsbPrinter();
      if (ok) {
        toast.success("Printer USB Direct berhasil terhubung!", {
          description: "Siap digunakan untuk cetak struk ESC/POS langsung.",
        });
      }
    } catch (err: any) {
      toast.error("Gagal menghubungkan printer USB: " + err.message);
    } finally {
      setIsConnectingPrinter(false);
    }
  };

  const handleDisconnect = async () => {
    await disconnectPrinter();
    toast.info("Koneksi printer thermal telah diputuskan.");
  };

  const handleKickDrawer = async () => {
    const success = await kickCashDrawer();
    if (success) {
      toast.success("Perintah pulsa laci kas (ESC p 0) terkirim!");
    } else {
      toast.info(
        "Perintah laci kas dikirim (Pastikan printer thermal aktif & kabel RJ11 laci terhubung).",
      );
    }
  };

  const handleTestPrint = async () => {
    setIsTestingPrinter(true);
    try {
      const result = await testThermalPrint({
        ...form,
        print_mode: normalizeReceiptPrintMode(form.print_mode),
        logo_shape: normalizeLogoShape(form.logo_shape),
        logo_url: form.logo_url || businessLogo || null,
      });
      if (!result.success) {
        toast.error("Gagal test print", {
          description:
            "Browser tidak dapat membuka dialog cetak. Periksa izin pop-up/cetak, lalu coba lagi.",
        });
        return;
      }
      if (result.mode === "thermal") {
        toast.success("Test print terkirim ke printer thermal!", {
          description: `Mencetak struk uji coba ESC/POS (${printerInfo.paperSize}, ${printerInfo.type.toUpperCase()})`,
        });
      } else {
        toast.info("Membuka preview cetak browser (Fallback)", {
          description:
            "Hubungkan printer Bluetooth/USB untuk pencetakan langsung tanpa dialog browser.",
        });
      }
    } catch (err: any) {
      const msg = err?.message || "Tidak dapat mengirim ke printer.";
      toast.error("Gagal test print", {
        description:
          msg +
          " Periksa koneksi Bluetooth/USB/RawBT atau coba mode cetak lain di halaman ini.",
      });
    } finally {
      setIsTestingPrinter(false);
    }
  };

  async function handleSave(e?: React.FormEvent) {
    if (e) e.preventDefault();

    if (!canEdit) {
      toast.error("Akun Anda tidak memiliki izin untuk mengubah konfigurasi struk");
      return;
    }

    if (!form.store_name.trim()) {
      toast.error("Nama toko pada struk wajib diisi");
      return;
    }

    setSubmitting(true);
    try {
      const effectiveLogo = form.logo_url || businessLogo || null;
      const storedBizId =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_business_id") || undefined
          : undefined;
      const autoPrintVal = Boolean(form.auto_print_receipt ?? form.auto_print ?? false);
      setAutoPrintReceipt(autoPrintVal);
      // v2.0.120: batas keras di level UI — setiap langkah jaringan di dalam
      // updateReceiptSettings juga sudah dibungkus timeout 9 detik, dan race ini
      // memastikan state `submitting` PASTI selesai (tidak pernah macet di "Menyimpan...").
      await withAsyncTimeout(
        updateReceiptSettings({
          ...form,
          auto_print_receipt: autoPrintVal,
          auto_print: autoPrintVal,
          business_id: storedBizId,
          logo_url: effectiveLogo,
          outlet_id: selectedOutletId || null,
        }),
        RECEIPT_SETTINGS_SAVE_TIMEOUT_MS,
        "Simpan Pengaturan Struk",
      );

      toast.success(
        selectedOutletId
          ? "Pengaturan struk cabang berhasil diperbarui"
          : "Konfigurasi struk default (HQ) berhasil disimpan",
      );
    } catch (err) {
      console.error("[ReceiptSettingsPage] Save error:", err);
      const message = err instanceof Error ? err.message : "Gagal menyimpan pengaturan struk";
      toast.error(
        message.includes("timeout")
          ? "Server lambat merespons — pengaturan belum tersimpan"
          : message,
        {
          description: message.includes("timeout")
            ? "Periksa koneksi lalu coba lagi. Tombol Simpan sudah aktif kembali."
            : message,
          duration: 8000,
        },
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function compressLogoToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      try {
        const reader = new FileReader();
        reader.onload = (e) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement("canvas");
            const maxDim = 320;
            let w = img.width || 320;
            let h = img.height || 320;
            if (w > maxDim || h > maxDim) {
              if (w > h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
              } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
              }
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              resolve(e.target?.result as string);
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const base64 = canvas.toDataURL("image/png");
            resolve(base64);
          };
          img.onerror = () => reject(new Error("Gagal membaca file gambar"));
          img.src = e.target?.result as string;
        };
        reader.onerror = () => reject(new Error("Gagal memproses file gambar"));
        reader.readAsDataURL(file);
      } catch (err) {
        reject(err);
      }
    });
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingLogo(true);
    try {
      const base64DataUrl = await compressLogoToBase64(file);
      setForm((prev) => ({ ...prev, logo_url: base64DataUrl }));
      // Persist logo_url immediately as Base64 Data URL to avoid storage CORS/403 issues
      await updateReceiptSettings({
        ...form,
        logo_url: base64DataUrl,
        outlet_id: selectedOutletId || null,
      });
      toast.success("Logo struk berhasil disimpan sebagai Base64");
    } catch (err) {
      console.error("[ReceiptSettingsPage] Logo upload error:", err);
      toast.error(err instanceof Error ? err.message : "Gagal mengunggah logo");
    } finally {
      setUploadingLogo(false);
      e.target.value = "";
    }
  }

  async function handleRemoveLogo() {
    setForm((prev) => ({ ...prev, logo_url: null }));
    try {
      await updateReceiptSettings({
        ...form,
        logo_url: null,
        outlet_id: selectedOutletId || null,
      });
      toast.info("Logo struk dihapus dari konfigurasi");
    } catch {
      toast.info("Logo struk dihapus");
    }
  }

  // Calculate live preview totals
  const previewItems = useMemo(
    () => RECEIPT_SETTINGS_PREVIEW_ITEMS,
    [],
  );

  const subtotal = useMemo(
    () => previewItems.reduce((acc, curr) => acc + curr.total, 0),
    [previewItems],
  );
  return (
    <div className="space-y-3 w-full max-w-none sm:space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl border border-border bg-card/82 p-3 shadow-soft backdrop-blur-2xl sm:rounded-[2rem] sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-primary font-bold text-xs uppercase tracking-wider mb-1">
              <Receipt className="size-4" />
              <span>Business Settings · POS Transaction Receipt</span>
            </div>
            <h1 className="text-xl font-black tracking-normal sm:text-3xl">Invoice / Receipt Setting</h1>
            <p className="mt-1 text-xs text-muted-foreground max-w-2xl">
              Konfigurasi tampilan struk kasir, identitas toko, header & footer pesan transaksi POS.
              Perubahan langsung tercermin pada cetak struk thermal kasir.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Outlet Selector Filter */}
            <div className="flex items-center gap-2 rounded-2xl border border-border bg-card px-3 py-1.5 shadow-xs">
              <Store className="size-4 text-muted-foreground" />
              <div className="text-xs">
                <span className="text-[0.68rem] text-muted-foreground block font-medium">
                  Cabang:
                </span>
                <select
                  value={selectedOutletId}
                  onChange={(e) => setSelectedOutletId(e.target.value)}
                  className="bg-transparent font-bold text-foreground focus:outline-none cursor-pointer"
                >
                  <option value="" className="bg-popover text-popover-foreground">
                    Semua Cabang (HQ Default)
                  </option>
                  {outlets.map((outlet) => (
                    <option
                      key={outlet.id}
                      value={outlet.id}
                      className="bg-popover text-popover-foreground"
                    >
                      {outlet.outlet_name} ({outlet.code || "NO CODE"})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {canEdit && (
              <Button
                onClick={() => handleSave()}
                disabled={submitting || loading}
                className="rounded-2xl font-bold shadow-brand gap-2"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="size-4 animate-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <>
                    <Save className="size-4" />
                    <span>Simpan Pengaturan</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>

        {!canEdit && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-border bg-muted p-3 text-xs text-foreground/75">
            <ShieldAlert className="size-4 shrink-0" />
            <span>
              <strong>Mode Tinjau Struk:</strong> Akun kasir hanya memiliki hak akses melihat
              pratinjau struk transaksi dan tidak dapat mengubah konfigurasi HQ.
            </span>
          </div>
        )}
      </div>

      {/* Thermal Printer Hardware Connection Card */}
      <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3 shadow-soft sm:rounded-[2rem] sm:p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex size-11 items-center justify-center rounded-2xl ${
                printerInfo.status === "connected"
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              <Printer className="size-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-black text-foreground">
                  {printerInfo.status === "connected"
                    ? `Printer Thermal: ${printerInfo.name}`
                    : "Printer Thermal Direct Belum Terhubung"}
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                    printerInfo.status === "connected"
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : printerInfo.status === "connecting"
                        ? "bg-muted text-foreground/75 animate-pulse"
                        : "bg-secondary text-muted-foreground"
                  }`}
                >
                  {printerInfo.status === "connected"
                    ? `${printerInfo.type.toUpperCase()} TERHUBUNG`
                    : printerInfo.status === "connecting"
                      ? "MENGHUBUNGKAN..."
                      : "FALLBACK BROWSER"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {printerInfo.status === "connected"
                  ? `Ukuran kertas: ${printerInfo.paperSize} • Siap cetak langsung ESC/POS & kick cash drawer otomatis.`
                  : "Cetak struk akan otomatis dialihkan ke pratinjau cetak browser (window.print)."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {printerInfo.status === "connected" ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTestPrint}
                  disabled={isTestingPrinter}
                  className="rounded-xl text-xs font-bold gap-1.5"
                >
                  <RefreshCw className={`size-3.5 ${isTestingPrinter ? "animate-spin" : ""}`} />
                  Tes Print
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleKickDrawer}
                  className="rounded-xl text-xs font-bold gap-1.5"
                >
                  <WalletCards className="size-3.5 text-emerald-600" />
                  Buka Laci
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleDisconnect}
                  className="rounded-xl text-xs font-bold gap-1 text-destructive hover:bg-destructive/10"
                >
                  <PowerOff className="size-3.5" />
                  Putuskan
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleConnectBt}
                  disabled={isConnectingPrinter}
                  className="rounded-xl text-xs font-bold gap-1.5 shadow-sm cursor-pointer"
                >
                  <Bluetooth className="size-3.5" />
                  Hubungkan Bluetooth
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleConnectUsb}
                  disabled={isConnectingPrinter}
                  className="rounded-xl text-xs font-bold gap-1.5 cursor-pointer"
                >
                  <Usb className="size-3.5" />
                  Hubungkan USB
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTestPrint}
                  disabled={isTestingPrinter}
                  className="rounded-xl text-xs font-bold gap-1.5 cursor-pointer"
                >
                  <Printer className="size-3.5" />
                  Tes Print
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="mt-4 pt-3.5 border-t border-primary/15 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-black text-foreground">
              Cetak Struk Otomatis setelah Bayar
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Otomatis mencetak struk saat pembayaran Tunai, QRIS Manual, maupun QRIS Auto-Lunas
              Shopee Partner berhasil lunas (tersinkronisasi dengan pengaturan kasir).
            </p>
          </div>
          <Switch
            checked={Boolean(form.auto_print_receipt ?? form.auto_print ?? false)}
            aria-label="Cetak Struk Otomatis setelah Bayar"
            onCheckedChange={(checked) => {
              const saved = setAutoPrintReceipt(checked);
              setForm((prev) => ({
                ...prev,
                auto_print_receipt: saved,
                auto_print: saved,
              }));
              toast.success(
                saved
                  ? "Cetak Struk Otomatis setelah Bayar diaktifkan"
                  : "Cetak Struk Otomatis setelah Bayar dimatikan",
              );
            }}
          />
        </div>
      </div>

      {loading ? (
        <div className="flex min-h-[350px] items-center justify-center rounded-2xl border border-border bg-card p-8">
          <div className="flex items-center gap-3 text-muted-foreground">
            <RefreshCw className="size-5 animate-spin text-primary" />
            <span>Memuat konfigurasi struk transaksi...</span>
          </div>
        </div>
      ) : (
        /* Main 2-Column Grid: Left Form Cards, Right Live Preview */
        <div className="grid gap-6 lg:grid-cols-12">
          {/* LEFT COLUMN: Settings Cards (7 Cols) */}
          <div className="space-y-6 lg:col-span-7">
            {/* CARD 1: Store Identity */}
            <div className="rounded-2xl border border-border bg-card p-3 shadow-soft space-y-4 sm:rounded-[2rem] sm:p-6">
              <div className="flex items-center gap-2.5 border-b border-border pb-3.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Store className="size-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-bold">1. Identitas Toko & Logo Struk</h2>
                  <p className="text-xs text-muted-foreground">
                    Informasi nama toko dan logo yang dicetak di bagian paling atas struk kasir.
                  </p>
                </div>
              </div>

              <div className="space-y-3.5">
                {/* Store Name Input */}
                <div>
                  <label className="text-xs font-bold text-foreground/80">
                    Nama Toko pada Struk <span className="text-destructive">*</span>
                  </label>
                  <Input
                    className="mt-1.5 rounded-xl font-bold"
                    placeholder="cth. Kebab's Choice"
                    value={form.store_name}
                    onChange={(e) => setForm({ ...form, store_name: e.target.value })}
                    disabled={!canEdit}
                  />
                  <span className="text-[0.68rem] text-muted-foreground mt-0.5 block">
                    Nama ini akan dicetak besar di bagian tengah header struk kasir.
                  </span>
                </div>

                {/* Logo Setting */}
                <div>
                  <label className="text-xs font-bold text-foreground/80 block mb-1.5">
                    Logo Struk Kasir
                  </label>
                  <div className="flex items-center gap-4 rounded-xl border border-border bg-muted/20 p-3">
                    <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-card">
                      {form.logo_url || businessLogo ? (
                        <img
                          src={form.logo_url || businessLogo!}
                          alt="Logo Struk"
                          className="size-full object-contain p-1 grayscale contrast-125"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.src.includes("logo-brand.png")) {
                              img.src = "/logo-brand.png?v=2";
                            }
                          }}
                        />
                      ) : (
                        <ImageIcon className="size-6 text-muted-foreground/40" />
                      )}
                    </div>

                    <div className="flex-1 space-y-1">
                      <p className="text-xs font-semibold text-foreground">
                        {form.logo_url
                          ? "Logo Struk Kustom Aktif"
                          : businessLogo
                            ? "Menggunakan Logo Profil Bisnis (Fallback)"
                            : "Belum Ada Logo Struk"}
                      </p>
                      <p className="text-[0.68rem] text-muted-foreground">
                        {form.logo_url
                          ? "Logo khusus struk aktif. Kompresi otomatis diterapkan untuk kecepatan cetak."
                          : "Jika kosong, struk otomatis menggunakan logo dari Profil Bisnis."}
                      </p>

                      {canEdit && (
                        <div className="flex items-center gap-2 pt-1">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary hover:bg-primary/20 transition-colors">
                            <Upload className="size-3" />
                            {uploadingLogo
                              ? "Mengompres & Mengunggah..."
                              : form.logo_url
                                ? "Ganti Logo Struk"
                                : "Unggah Logo Struk"}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/svg+xml"
                              className="hidden"
                              onChange={handleLogoUpload}
                              disabled={uploadingLogo}
                            />
                          </label>

                          {form.logo_url && (
                            <button
                              type="button"
                              onClick={handleRemoveLogo}
                              className="text-xs text-destructive hover:underline font-semibold cursor-pointer"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Format Kertas & Ukuran Teks */}
                <div className="grid gap-3 grid-cols-1 xl:grid-cols-2">
                  <div>
                    <label className="text-xs font-bold text-foreground/80">
                      Format Kertas Struk
                    </label>
                    <select
                      className="mt-1.5 h-10 w-full rounded-xl border border-input bg-card px-3 text-xs sm:text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      value={form.paper_size || "58mm"}
                      onChange={(e) => {
                        const newSize = e.target.value as "58mm" | "80mm";
                        setForm({
                          ...form,
                          paper_size: newSize,
                          logo_width_px:
                            newSize === "80mm"
                              ? Math.max(form.logo_width_px || 150, 180)
                              : Math.min(form.logo_width_px || 200, 220),
                        });
                      }}
                      disabled={!canEdit}
                    >
                      <option value="58mm">58mm (Mobile / Standar)</option>
                      <option value="80mm">80mm (Desktop Lebar)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-foreground/80 block mb-1.5">
                      Ukuran Teks Struk (Font Size)
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-input bg-muted/20 p-1">
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, font_size: "sm", body_font_size: "sm" })}
                        disabled={!canEdit}
                        className={cn(
                          "py-1.5 px-2 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                          form.font_size === "sm"
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Kecil (sm)
                      </button>
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, font_size: "md", body_font_size: "md" })}
                        disabled={!canEdit}
                        className={cn(
                          "py-1.5 px-2 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                          form.font_size === "md" || !form.font_size
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Normal (md)
                      </button>
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, font_size: "lg", body_font_size: "lg" })}
                        disabled={!canEdit}
                        className={cn(
                          "py-1.5 px-2 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                          form.font_size === "lg"
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Besar (lg)
                      </button>
                    </div>
                  </div>
                </div>

                {/* Jarak Kertas Bawah (Feed Akhir) */}
                <div className="rounded-2xl border border-input bg-muted/15 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-foreground/85 flex items-center gap-1.5">
                      <span>Jarak Kertas Bawah (Feed Akhir)</span>
                      <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[0.65rem] font-bold text-emerald-600 dark:text-emerald-400">
                        Hemat Kertas
                      </span>
                    </label>
                    <span className="text-xs font-mono font-bold text-primary">
                      {form.feed_lines ?? 2} baris {(form.feed_lines ?? 2) === 0 ? "(Paling Rapat / 0 mm)" : (form.feed_lines ?? 2) === 2 ? "(Default Standar)" : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5 rounded-xl border border-input bg-card/80 p-1">
                    {[0, 1, 2, 3, 4, 5, 6].map((lines) => (
                      <button
                        key={lines}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setForm({ ...form, feed_lines: lines })}
                        className={cn(
                          "py-1.5 px-1 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                          (form.feed_lines ?? 2) === lines
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground hover:bg-muted/40",
                        )}
                      >
                        {lines}
                      </button>
                    ))}
                  </div>
                  <p className="text-[0.68rem] text-muted-foreground leading-relaxed">
                    Mengatur panjang kertas kosong yang keluar setelah footer/QR sebelum disobek atau dipotong (0–6 baris, default 2). Pilih <strong>0</strong> atau <strong>1</strong> baris untuk memangkas sisa kertas kosong dan menghemat pemakaian kertas thermal harian.
                  </p>
                </div>

                {/* Nomor Telepon Toko */}
                <div>
                  <label className="text-xs font-bold text-foreground/80">
                    Nomor Telepon Toko
                  </label>
                  <Input
                    className="mt-1.5 rounded-xl font-mono"
                    placeholder="0859-1066-60608"
                    value={form.phone || ""}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    disabled={!canEdit}
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-foreground/80">
                    Alamat Lengkap Toko
                  </label>
                  <textarea
                    rows={2}
                    className="mt-1.5 w-full rounded-xl border border-input bg-card p-3 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    placeholder="Alamat toko yang dicetak di bawah nama toko..."
                    value={form.address || ""}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    disabled={!canEdit}
                  />
                </div>
              </div>
            </div>

            {/* CARD 2: Header & Footer Text */}
            <div className="rounded-2xl border border-border bg-card p-3 shadow-soft space-y-4 sm:rounded-[2rem] sm:p-6">
              <div className="flex items-center gap-2.5 border-b border-border pb-3.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <FileText className="size-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-bold">2. Pesan Struk (Header & Footer)</h2>
                  <p className="text-xs text-muted-foreground">
                    Teks kustom ucapan selamat datang dan ucapan terima kasih pada struk.
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                {/* Header Text */}
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-foreground/80">
                      Receipt Header (Teks Pembuka Sebelum Pesanan)
                    </label>
                    <span className="text-[0.68rem] text-muted-foreground font-mono">
                      {(form.receipt_header || "").length} karakter
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    className="mt-1.5 w-full rounded-xl border border-input bg-card p-3 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    placeholder="cth. Selamat datang di Kebab's Choice! Nikmati sajian kebab autentik kami."
                    value={form.receipt_header}
                    onChange={(e) => setForm({ ...form, receipt_header: e.target.value })}
                    disabled={!canEdit}
                  />
                  <span className="text-[0.68rem] text-muted-foreground mt-0.5 block">
                    Dicetak sebelum rincian daftar menu pesanan.
                  </span>
                </div>

                {/* Footer Text */}
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-foreground/80">
                      Receipt Footer (Teks Penutup Setelah Total)
                    </label>
                    <span className="text-[0.68rem] text-muted-foreground font-mono">
                      {(form.receipt_footer || "").length} karakter
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    className="mt-1.5 w-full rounded-xl border border-input bg-card p-3 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    placeholder="cth. Terima kasih atas kunjungan Anda. Kritik & Saran: wa.me/0859106660608"
                    value={form.receipt_footer}
                    onChange={(e) => setForm({ ...form, receipt_footer: e.target.value })}
                    disabled={!canEdit}
                  />
                  <span className="text-[0.68rem] text-muted-foreground mt-0.5 block">
                    Dicetak di bagian paling bawah struk setelah total pembayaran.
                  </span>
                </div>
              </div>
            </div>

            {/* CARD 2b: Mode Cetak & Ukuran Elemen Struk (px) */}
            <div className="rounded-2xl border border-border bg-card p-3 shadow-soft space-y-5 sm:rounded-[2rem] sm:p-6">
              <div className="flex items-center gap-2.5 border-b border-border pb-3.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Sliders className="size-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-bold">2b. Mode Cetak & Ukuran Elemen (px)</h2>
                  <p className="text-xs text-muted-foreground">
                    Pilihan mode kecepatan vs presisi serta kontrol piksel (px) setiap elemen struk.
                  </p>
                </div>
              </div>

              <div className="space-y-5">
                {/* Mode Cetak Thermal Hybrid */}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-foreground/80 block">
                    Pilihan Mode Cetak Printer Thermal
                  </label>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() =>
                        setForm({
                          ...form,
                          print_mode: "wysiwyg_image",
                          thermal_print_style: "modern",
                        })
                      }
                      className={cn(
                        "text-left p-3.5 rounded-2xl border transition-all cursor-pointer relative",
                        (form.thermal_print_style ?? (form.print_mode === "fast_text" ? "fast" : "modern")) === "modern"
                          ? "border-primary bg-primary/5 text-foreground ring-1 ring-primary shadow-xs"
                          : "border-border bg-muted/10 hover:bg-muted/30 text-muted-foreground",
                      )}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                          <Sparkles className="size-3.5 text-primary" />
                          Presisi WYSIWYG (Gambar)
                        </span>
                        <span className="text-[0.65rem] font-bold px-1.5 py-0.5 rounded-md bg-primary/15 text-primary">
                          Presisi Penuh
                        </span>
                      </div>
                      <p className="text-[0.7rem] text-muted-foreground leading-relaxed">
                        Cetak 100% identik piksel-demi-piksel dengan Live Preview. Mendukung semua ukuran px bebas (~1.5–2.5 dtk).
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() =>
                        setForm({
                          ...form,
                          print_mode: "fast_text",
                          thermal_print_style: "fast",
                        })
                      }
                      className={cn(
                        "text-left p-3.5 rounded-2xl border transition-all cursor-pointer relative",
                        (form.thermal_print_style ?? (form.print_mode === "fast_text" ? "fast" : "modern")) === "fast"
                          ? "border-primary bg-primary/5 text-foreground ring-1 ring-primary shadow-xs"
                          : "border-border bg-muted/10 hover:bg-muted/30 text-muted-foreground",
                      )}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                          <Zap className="size-3.5 text-primary" />
                          Cepat (Teks ESC/POS)
                        </span>
                        <span className="text-[0.65rem] font-bold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          Super Cepat
                        </span>
                      </div>
                      <p className="text-[0.7rem] text-muted-foreground leading-relaxed">
                        Cetak teks murni super cepat (~0.5 dtk) untuk jam sibuk kasir. Preset font bawaan printer + ukuran logo &amp; QR px.
                      </p>
                    </button>
                  </div>

                  {(form.thermal_print_style ?? (form.print_mode === "fast_text" ? "fast" : "modern")) === "fast" && (
                    <div className="rounded-xl border border-border/80 bg-muted/30 p-2.5 space-y-2.5">
                      <div className="text-[0.7rem] text-muted-foreground leading-relaxed flex items-start gap-2">
                        <Info className="size-3.5 text-primary shrink-0 mt-0.5" />
                        <span className="font-semibold text-foreground">Mode Cepat</span> — font bawaan ESC/POS. Ukuran teks otomatis mengikuti preset Mode Cepat (Normal/Besar). Untuk ukuran teks per bagian (px), gunakan Mode Presisi.
                      </div>
                      <div>
                        <p className="text-xs font-bold text-foreground mb-1.5" data-testid="receipt-menu-text-size">Ukuran Teks Menu Pesanan</p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, menu_text_size: "normal" })}
                            className={`h-9 rounded-lg border text-xs font-bold ${(form.menu_text_size || "normal") === "normal" ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-foreground"}`}
                          >
                            Normal
                          </button>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, menu_text_size: "large" })}
                            className={`h-9 rounded-lg border text-xs font-bold ${form.menu_text_size === "large" ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-foreground"}`}
                          >
                            Besar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>


                {showModern58SizePresets ? (
                  <div className="rounded-xl border border-border/80 bg-primary/5 p-3 space-y-3">
                    <div>
                      <p className="text-xs font-bold text-foreground mb-1">Ukuran Struk 58mm (Modern)</p>
                      <p className="text-[0.68rem] text-muted-foreground leading-relaxed">
                        Pilih Sedang atau Besar. Hanya nama pesanan &amp; TOTAL yang dicetak tebal; preview langsung
                        mengikuti.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          setForm({
                            ...form,
                            thermal_font_scale: 100,
                            thermal_font_weight: "normal",
                          })
                        }
                        className={cn(
                          "h-10 rounded-lg border text-xs font-bold",
                          normalizeThermalFontScale(form.thermal_font_scale ?? 100) === 100
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-card text-muted-foreground",
                        )}
                      >
                        Sedang (Default)
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          setForm({
                            ...form,
                            thermal_font_scale: 120,
                            thermal_font_weight: "normal",
                          })
                        }
                        className={cn(
                          "h-10 rounded-lg border text-xs font-bold",
                          normalizeThermalFontScale(form.thermal_font_scale ?? 100) === 120
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-card text-muted-foreground",
                        )}
                      >
                        Besar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-border/80 bg-primary/5 p-3 space-y-4">
                    <div>
                      <p className="text-xs font-bold text-foreground mb-1">Gaya Font Thermal 58mm (Modern)</p>
                      <p className="text-[0.68rem] text-muted-foreground leading-relaxed">
                        Sans-serif kanvas 384px untuk cetak Bluetooth/USB. Mode Cepat memakai font ROM ESC/POS printer.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setForm({ ...form, thermal_font_weight: "bold" })}
                        className={cn(
                          "h-9 rounded-lg border text-xs font-bold",
                          (form.thermal_font_weight ?? "bold") === "bold"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-card text-muted-foreground",
                        )}
                      >
                        Tebal (Default)
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setForm({ ...form, thermal_font_weight: "normal" })}
                        className={cn(
                          "h-9 rounded-lg border text-xs font-bold",
                          form.thermal_font_weight === "normal"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-card text-muted-foreground",
                        )}
                      >
                        Normal
                      </button>
                    </div>
                  </div>
                )}

                {/* Editor Ukuran Elemen Struk (px) Header */}
                <div className="border-t border-border pt-4">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold text-foreground">Editor Ukuran Elemen Struk (px)</span>
                    <button
                      type="button"
                      onClick={() => {
                        // v2.0.121: di Mode Cepat hanya reset ukuran logo/QR; nilai px teks tersimpan dibiarkan.
                        const textPxDefaults = showTextPxControls
                          ? {
                              store_name_px: 20,
                              header_info_px: 12,
                              meta_text_px: 11,
                              item_text_px: 13,
                              total_text_px: 16,
                              footer_text_px: 11,
                            }
                          : {};
                        setForm({
                          ...form,
                          ...textPxDefaults,
                          logo_width_px: form.paper_size === "80mm" ? 200 : 150,
                          qr_size_px: 150,
                          logo_size: "md",
                          store_name_size: "lg",
                          header_font_size: "sm",
                          body_font_size: "md",
                          footer_font_size: "sm",
                        });
                        toast.success("Ukuran elemen berhasil direset ke default.");
                      }}
                      disabled={!canEdit}
                      className="flex items-center gap-1.5 text-[0.72rem] text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                    >
                      <RotateCcw className="size-3" />
                      <span>Reset Ukuran Default</span>
                    </button>
                  </div>

                  {/* Sliders Grid */}
                  <div className="space-y-3.5">
                    {/* Lebar Logo */}
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                        <span className="text-foreground/90">Lebar Logo Struk</span>
                        <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                          {form.logo_width_px || (form.paper_size === "80mm" ? 200 : 150)} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={form.paper_size === "80mm" ? 100 : 80}
                        max={form.paper_size === "80mm" ? 360 : 260}
                        step={5}
                        value={form.logo_width_px || (form.paper_size === "80mm" ? 200 : 150)}
                        onChange={(e) => setForm({ ...form, logo_width_px: Number(e.target.value) })}
                        disabled={!canEdit}
                        className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                      />
                      <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                        <span>{form.paper_size === "80mm" ? "100 px (Kecil)" : "80 px (Kecil)"}</span>
                        <span>{form.paper_size === "80mm" ? "360 px (Besar)" : "260 px (Besar)"}</span>
                      </div>
                    </div>

                    {/* Bentuk Logo */}
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="text-xs font-semibold text-foreground/90 mb-2">Bentuk Logo Struk</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {([
                          ["square", "Kotak"],
                          ["rounded", "Rounded"],
                          ["circle", "Bulat"],
                        ] as const).map(([value, label]) => {
                          const selected = (form.logo_shape || "square") === value;
                          return (
                            <button
                              key={value}
                              type="button"
                              disabled={!canEdit}
                              onClick={() => setForm({ ...form, logo_shape: value })}
                              className={`rounded-xl border px-2 py-2 text-[0.7rem] font-bold transition-colors ${selected ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground"}`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Judul / Nama Toko — hanya Mode Presisi (v2.0.121) */}
                    {showTextPxControls && (
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                        <span className="text-foreground/90">Nama Toko / Judul</span>
                        <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                          {form.store_name_px || 20} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={14}
                        max={32}
                        step={1}
                        value={form.store_name_px || 20}
                        onChange={(e) => setForm({ ...form, store_name_px: Number(e.target.value) })}
                        disabled={!canEdit}
                        className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                      />
                      <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                        <span>14 px</span>
                        <span>Default: 20 px</span>
                        <span>32 px</span>
                      </div>
                    </div>
                    )}

                    {/* Info Header / Cabang / Alamat — hanya Mode Presisi (v2.0.121) */}
                    {showTextPxControls && (
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                        <span className="text-foreground/90">Info Header / Cabang / Alamat / Telp</span>
                        <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                          {form.header_info_px || 12} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={9}
                        max={18}
                        step={1}
                        value={form.header_info_px || 12}
                        onChange={(e) => setForm({ ...form, header_info_px: Number(e.target.value) })}
                        disabled={!canEdit}
                        className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                      />
                      <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                        <span>9 px</span>
                        <span>Default: 12 px</span>
                        <span>18 px</span>
                      </div>
                    </div>
                    )}

                    {/* Metadata Pesanan — hanya Mode Presisi (v2.0.121) */}
                    {showTextPxControls && (
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                        <span className="text-foreground/90">Metadata Pesanan (No, Waktu, Kasir, dsb)</span>
                        <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                          {form.meta_text_px || 11} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={9}
                        max={16}
                        step={1}
                        value={form.meta_text_px || 11}
                        onChange={(e) => setForm({ ...form, meta_text_px: Number(e.target.value) })}
                        disabled={!canEdit}
                        className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                      />
                      <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                        <span>9 px</span>
                        <span>Default: 11 px</span>
                        <span>16 px</span>
                      </div>
                    </div>
                    )}

                    {/* Daftar Menu — hanya Mode Presisi (v2.0.121) */}
                    {showTextPxControls && (
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                        <span className="text-foreground/90">Daftar Menu &amp; Ringkasan Subtotal</span>
                        <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                          {form.item_text_px || 13} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={20}
                        step={1}
                        value={form.item_text_px || 13}
                        onChange={(e) => setForm({ ...form, item_text_px: Number(e.target.value) })}
                        disabled={!canEdit}
                        className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                      />
                      <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                        <span>10 px</span>
                        <span>Default: 13 px</span>
                        <span>20 px</span>
                      </div>
                    </div>
                    )}

                    {/* Baris Total Tagihan — hanya Mode Presisi (v2.0.121) */}
                    {showTextPxControls && (
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                        <span className="text-foreground/90">Baris Total Tagihan</span>
                        <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                          {form.total_text_px || 16} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={12}
                        max={24}
                        step={1}
                        value={form.total_text_px || 16}
                        onChange={(e) => setForm({ ...form, total_text_px: Number(e.target.value) })}
                        disabled={!canEdit}
                        className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                      />
                      <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                        <span>12 px</span>
                        <span>Default: 16 px</span>
                        <span>24 px</span>
                      </div>
                    </div>
                    )}

                    {/* Teks Footer — hanya Mode Presisi (v2.0.121) */}
                    {showTextPxControls && (
                    <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                      <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                        <span className="text-foreground/90">Teks Footer (Pesan Penutup)</span>
                        <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                          {form.footer_text_px || 11} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={9}
                        max={16}
                        step={1}
                        value={form.footer_text_px || 11}
                        onChange={(e) => setForm({ ...form, footer_text_px: Number(e.target.value) })}
                        disabled={!canEdit}
                        className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                      />
                      <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                        <span>9 px</span>
                        <span>Default: 11 px</span>
                        <span>16 px</span>
                      </div>
                    </div>
                    )}

                    {/* Ukuran QR (jika QR aktif) */}
                    {form.show_qr && (
                      <div className="rounded-xl border border-input/80 bg-muted/15 p-3">
                        <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                          <span className="text-foreground/90">Ukuran QR Code</span>
                          <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md text-[0.7rem]">
                            {form.qr_size_px || 150} px
                          </span>
                        </div>
                        <input
                          type="range"
                          min={100}
                          max={240}
                          step={5}
                          value={form.qr_size_px || 150}
                          onChange={(e) => setForm({ ...form, qr_size_px: Number(e.target.value) })}
                          disabled={!canEdit}
                          className="w-full accent-primary cursor-pointer h-1.5 bg-muted rounded-lg"
                        />
                        <div className="flex justify-between text-[0.65rem] text-muted-foreground mt-1">
                          <span>100 px</span>
                          <span>Default: 150 px</span>
                          <span>240 px</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* QR Code Section */}
                <div className="border-t border-border pt-4 space-y-3">
                  <div className="flex items-center gap-2 mb-2">
                    <QrCode className="size-4 text-primary" />
                    <span className="text-xs font-bold text-foreground">QR Code Bawah Struk</span>
                  </div>

                  <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                    <input
                      type="checkbox"
                      checked={Boolean(form.show_qr)}
                      onChange={(e) => setForm({ ...form, show_qr: e.target.checked })}
                      disabled={!canEdit}
                      className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                    />
                    <div>
                      <span className="text-xs font-bold text-foreground block">
                        Tampilkan QR Code di Struk
                      </span>
                      <span className="text-[0.68rem] text-muted-foreground">
                        QR code asli dicetak di bagian bawah struk (Instagram, Google Maps, WA, dll).
                      </span>
                    </div>
                  </label>

                  {form.show_qr && (
                    <div className="space-y-3 pl-1">
                      <div>
                        <label className="text-xs font-bold text-foreground/80">
                          URL / Teks QR Code <span className="text-destructive">*</span>
                        </label>
                        <Input
                          className="mt-1.5 rounded-xl font-mono text-xs"
                          placeholder="cth. https://instagram.com/kebabschoice"
                          value={form.qr_url || ""}
                          onChange={(e) => setForm({ ...form, qr_url: e.target.value })}
                          disabled={!canEdit}
                        />
                      </div>
                      <div>
                        <label className="text-xs font-bold text-foreground/80">
                          Label di Bawah QR (Opsional)
                        </label>
                        <Input
                          className="mt-1.5 rounded-xl text-xs"
                          placeholder='cth. Follow IG @kebabschoice'
                          value={form.qr_label || ""}
                          onChange={(e) => setForm({ ...form, qr_label: e.target.value })}
                          disabled={!canEdit}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* CARD 3: Display Options */}
            <div className="rounded-2xl border border-border bg-card p-3 shadow-soft space-y-4 sm:rounded-[2rem] sm:p-6">
              <div className="flex items-center gap-2.5 border-b border-border pb-3.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Sliders className="size-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-bold">3. Opsi Tampilan Struk (Display Settings)</h2>
                  <p className="text-xs text-muted-foreground">
                    Aktifkan atau nonaktifkan elemen informasi yang ingin ditampilkan pada struk
                    kasir.
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {/* Toggle 1: Nama Toko */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_business_name !== false}
                    onChange={(e) => setForm({ ...form, show_business_name: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Nama Toko
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Menampilkan nama toko di bagian header struk.
                    </span>
                  </div>
                </label>

                {/* Toggle 2: Logo Struk */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_logo !== false}
                    onChange={(e) => setForm({ ...form, show_logo: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Logo Struk
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Mencetak logo di bagian atas header struk kasir.
                    </span>
                  </div>
                </label>

                {/* Toggle 3: Alamat */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_address !== false}
                    onChange={(e) => setForm({ ...form, show_address: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Alamat
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Menampilkan lokasi cabang/gerai pada struk.
                    </span>
                  </div>
                </label>

                {/* Toggle 4: Telepon */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_phone !== false}
                    onChange={(e) => setForm({ ...form, show_phone: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Nomor Telepon
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Menampilkan kontak WhatsApp / CS di struk.
                    </span>
                  </div>
                </label>

                {/* Toggle 5: Kasir */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_cashier !== false}
                    onChange={(e) => setForm({ ...form, show_cashier: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Nama Kasir
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Mencantumkan nama staf kasir bertugas.
                    </span>
                  </div>
                </label>

                {/* Toggle 6: Antrean & Ojol */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_queue !== false}
                    onChange={(e) => setForm({ ...form, show_queue: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Antrean / Kode Ojol
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Banner nomor antrean atau kode pesanan ojek online.
                    </span>
                  </div>
                </label>

                {/* Toggle 7: Pajak */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_tax !== false}
                    onChange={(e) => setForm({ ...form, show_tax: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Pajak (Tax / PB1)
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Merinci besaran pajak pada ringkasan subtotal.
                    </span>
                  </div>
                </label>

                {/* Toggle 8: Diskon */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={form.show_discount !== false}
                    onChange={(e) => setForm({ ...form, show_discount: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Potongan Diskon
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Mencantumkan baris potongan harga promosi.
                    </span>
                  </div>
                </label>

                {/* Toggle 9: Footer */}
                <label className="flex items-start gap-3 rounded-2xl border border-border bg-muted/20 p-3.5 cursor-pointer hover:bg-muted/40 transition-colors sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={form.show_footer !== false}
                    onChange={(e) => setForm({ ...form, show_footer: e.target.checked })}
                    disabled={!canEdit}
                    className="mt-0.5 size-4 rounded accent-primary cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      Tampilkan Footer Struk (Pesan Penutup)
                    </span>
                    <span className="text-[0.68rem] text-muted-foreground">
                      Mencetak ucapan terima kasih / kritik & saran di bagian bawah struk.
                    </span>
                  </div>
                </label>
              </div>

              {canEdit && (
                <div className="pt-2 flex justify-end">
                  <Button
                    onClick={() => handleSave()}
                    disabled={submitting}
                    className="rounded-xl font-bold shadow-brand gap-2"
                  >
                    {submitting ? (
                      <RefreshCw className="size-4 animate-spin" />
                    ) : (
                      <Save className="size-4" />
                    )}
                    <span>Simpan Konfigurasi Struk</span>
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Card 4: Live Receipt Thermal Preview (5 Cols) */}
          <div className="lg:col-span-5">
            <div className="lg:sticky lg:top-24 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Printer className="size-4 text-primary" />
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Live Thermal Receipt Preview
                  </span>
                </div>
                <span className="text-[0.68rem] font-mono bg-muted px-2 py-0.5 rounded-full text-muted-foreground font-bold">
                  {form.paper_size || "58mm"} POS
                </span>
              </div>

              {/* Thermal Paper Container — uses unified ReceiptPaperView */}
              <ReceiptPaperView
                id="pos-printable-receipt"
                data={{
                  orderNumber: "ORD-2026-0928",
                  createdAt: "2026-09-28T15:30:00+07:00",
                  orderType: "dine_in",
                  tableNumber: "5",
                  cashierName: "Kasir Utama (Budi)",
                  paymentMethod: "QRIS",
                  customerName: "Pelanggan Setia",
                  queueNumber: "A-12",
                  outletName: selectedOutletId
                    ? outlets.find((o) => o.id === selectedOutletId)?.name
                    : undefined,
                  items: previewItems.map((it) => ({
                    name: it.name,
                    variantName: it.variantName,
                    quantity: it.qty,
                    qty: it.qty,
                    price: it.price,
                    unit_base_price: it.unit_base_price,
                    selected_modifiers: it.selected_modifiers,
                    selected_addons: it.selected_addons,
                    subtotal: it.total,
                  })),
                  subtotal,
                  total: subtotal,
                  cashTendered: 20000,
                  cashReceived: 20000,
                  change: 20000 - subtotal,
                  changeAmount: 20000 - subtotal,
                }}
                settings={{
                  ...form,
                  store_name: form.store_name ?? "",
                  logo_url: form.logo_url || businessLogo || null,
                }}
                fallbackLogo={businessLogo}
              />

              {/* Quick simulation helper */}
              <div className="rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium">
                  <Printer className="size-3.5 text-primary" />
                  Struk siap dihubungkan ke printer thermal USB & Bluetooth.
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs font-bold text-primary hover:bg-primary/10 rounded-lg"
                  onClick={() =>
                    toast.success("Simulasi cetak struk: Perintah berhasil dikirim ke printer POS!")
                  }
                >
                  Tes Cetak
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
