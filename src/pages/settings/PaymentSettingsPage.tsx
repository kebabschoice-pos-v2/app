import { useState, useEffect, useMemo, useCallback } from "react";
import {
  CreditCard,
  Banknote,
  QrCode,
  Building,
  Upload,
  Trash2,
  ScanLine,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Save,
  ShieldCheck,
  Store,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { isActiveOutletRow } from "@/lib/owner-agenda";
import { OUTLETS_LIST_WITH_SETTINGS_SELECT, mapOutletRowFromDb } from "@/lib/outlet-db-schema";
import {
  applyQrisConversionMode,
  convertStaticQrisToDynamic,
  getQrisMerchantName,
  isTemporaryDynamicQrisPayload,
  normalizeQrisConversionMode,
  normalizeQrisPayload,
  validateQrisPayload,
  type QrisConversionMode,
} from "@/lib/qris-emv";
import {
  isLegacyPrimaryQrisOutlet,
  mergeOutletQrisIntoSettings,
  removeOutletQrisCache,
  resolveHqOutletQrisPrefill,
  resolveOutletQris,
  saveOutletQrisCache,
  saveSharedNonQrisPaymentToggles,
  type OutletQrisConfig,
} from "@/lib/outlet-qris";
import {
  clearOutletQrisMerchantSnapshot,
  saveQrisMerchantSnapshot,
} from "@/lib/qris-offline-cache";

const FOREST_NOIR = {
  primary: "#007D10",
  deep: "#01420F",
  ink: "#02060E",
  white: "#FFFFFF",
  soft: "#ECF7EE",
  gradient: "linear-gradient(135deg, #007D10 0%, #01420F 55%, #02060E 100%)",
} as const;

const QRIS_MODE_OPTIONS: Array<{
  value: QrisConversionMode;
  title: string;
  badge: string;
  description: string;
}> = [
  {
    value: "static_with_amount",
    title: "Kompatibel ShopeePay (010211 + Nominal)",
    badge: "Disarankan Shopee Partner",
    description:
      "Pertahankan tag statis 010211 + sisipkan tag 54 nominal + hitung ulang CRC16 agar tidak ditolak server acquirer sebagai pesanan kedaluwarsa.",
  },
  {
    value: "static_raw",
    title: "QRIS Statis Murni (Tanpa Modifikasi)",
    badge: "100% Semua E-Wallet & Bank",
    description:
      "Tampilkan gambar/payload QRIS Statis asli apa adanya tanpa ubah tag apa pun. Pelanggan ketik nominal sesuai tagihan kasir.",
  },
  {
    value: "dynamic_010212",
    title: "Nominal Otomatis Dinamis (010212)",
    badge: "EMVCo Dynamic",
    description:
      "Ubah tag 010211 menjadi 010212 + sisipkan tag 54 nominal + CRC16 baru (gunakan bila penyedia QRIS toko menerima konversi dinamis lokal).",
  },
];

interface OutletRowItem {
  id: string;
  business_id: string | null;
  name: string;
  code: string;
  address?: string | null;
  status?: string | null;
  active?: boolean | null;
  is_active?: boolean | null;
  settings: Record<string, any>;
}

interface BranchQrisDraft {
  qrisEnabled: boolean;
  qrisMerchantName: string;
  qrisNmid: string;
  qrisStaticImageUrl: string;
  qrisStaticPayload: string;
  qrisConversionMode: QrisConversionMode;
  isLegacyPrefill: boolean;
  dirty: boolean;
}

function emptyDraft(): BranchQrisDraft {
  return {
    qrisEnabled: true,
    qrisMerchantName: "",
    qrisNmid: "",
    qrisStaticImageUrl: "",
    qrisStaticPayload: "",
    qrisConversionMode: "static_with_amount",
    isLegacyPrefill: false,
    dirty: false,
  };
}

function draftFromOutlet(
  outlet: OutletRowItem,
  localLegacySettings: Record<string, any> | null,
): BranchQrisDraft {
  const prefill = resolveHqOutletQrisPrefill({
    outlet,
    localLegacySettings,
  });
  if (!prefill.config) {
    return {
      ...emptyDraft(),
      qrisEnabled: prefill.status === "disabled" ? false : true,
      isLegacyPrefill: prefill.isLegacyPrefill,
    };
  }
  return {
    qrisEnabled: prefill.config.enabled,
    qrisMerchantName: prefill.config.merchant_name,
    qrisNmid: prefill.config.nmid,
    qrisStaticImageUrl: prefill.config.image_url,
    qrisStaticPayload: prefill.config.payload,
    qrisConversionMode: normalizeQrisConversionMode(
      prefill.config.conversion_mode,
      "static_with_amount",
    ),
    isLegacyPrefill: prefill.isLegacyPrefill,
    dirty: false,
  };
}

/**
 * Resize large uploaded QRIS photos/screenshots so they fit cleanly in localStorage (<5MB limit)
 * and Supabase JSONB `outlets.settings` while keeping QR modules crisp.
 */
async function compressQrImageDataUrl(rawDataUrl: string, maxDim = 720): Promise<string> {
  if (typeof document === "undefined" || rawDataUrl.length < 180_000) {
    return rawDataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL("image/jpeg", 0.88);
        resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

function readLocalLegacyPaymentSettings(): Record<string, any> | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const saved = localStorage.getItem("kebabschoicepos_payment_settings");
    if (!saved) return null;
    const parsed = JSON.parse(saved);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, any>)
      : null;
  } catch {
    return null;
  }
}

export function PaymentSettingsPage() {
  const [cashEnabled, setCashEnabled] = useState(true);
  const [cardEnabled, setCardEnabled] = useState(true);
  const [transferEnabled, setTransferEnabled] = useState(false);
  const [bankName, setBankName] = useState("BCA");
  const [accountNumber, setAccountNumber] = useState("1234567890");
  const [accountHolder, setAccountHolder] = useState("PT Kebabs Choice POS");

  const [outlets, setOutlets] = useState<OutletRowItem[]>([]);
  const [selectedOutletId, setSelectedOutletId] = useState<string>("");
  const [draftsByOutletId, setDraftsByOutletId] = useState<Record<string, BranchQrisDraft>>({});
  const [isLoadingOutlets, setIsLoadingOutlets] = useState(true);
  const [isDecodingQris, setIsDecodingQris] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const selectedOutlet = useMemo(
    () => outlets.find((o) => o.id === selectedOutletId) || null,
    [outlets, selectedOutletId],
  );

  const activeDraft = useMemo<BranchQrisDraft>(() => {
    if (!selectedOutletId) return emptyDraft();
    return draftsByOutletId[selectedOutletId] || emptyDraft();
  }, [draftsByOutletId, selectedOutletId]);

  const {
    qrisEnabled,
    qrisMerchantName,
    qrisNmid,
    qrisStaticImageUrl,
    qrisStaticPayload,
    qrisConversionMode,
  } = activeDraft;

  const updateSelectedDraft = useCallback(
    (patch: Partial<BranchQrisDraft>) => {
      if (!selectedOutletId) return;
      setDraftsByOutletId((prev) => {
        const current = prev[selectedOutletId] || emptyDraft();
        return {
          ...prev,
          [selectedOutletId]: {
            ...current,
            ...patch,
            dirty: patch.dirty ?? true,
          },
        };
      });
    },
    [selectedOutletId],
  );

  const branchStatuses = useMemo(() => {
    const map = new Map<
      string,
      {
        status: "configured" | "not_configured" | "disabled";
        isLegacy: boolean;
        label: string;
      }
    >();
    for (const out of outlets) {
      const resolved = resolveOutletQris({
        outlet: out,
        outletId: out.id,
        outletName: out.name,
      });
      const isLegacy = resolved.source === "outlet_legacy_fields";
      const label =
        resolved.status === "configured"
          ? "QRIS Terpasang"
          : resolved.status === "disabled"
            ? "Nonaktif"
            : "Belum Diatur";
      map.set(out.id, { status: resolved.status, isLegacy, label });
    }
    return map;
  }, [outlets]);

  const configuredCount = useMemo(() => {
    let count = 0;
    for (const info of branchStatuses.values()) {
      if (info.status === "configured") count += 1;
    }
    return count;
  }, [branchStatuses]);

  const cleanNormalizedPayload = useMemo(
    () => normalizeQrisPayload(qrisStaticPayload),
    [qrisStaticPayload],
  );

  const isTempDynamicPayload = useMemo(
    () => isTemporaryDynamicQrisPayload(cleanNormalizedPayload),
    [cleanNormalizedPayload],
  );

  const payloadCheck = useMemo(() => {
    if (!cleanNormalizedPayload) return null;
    const validation = validateQrisPayload(cleanNormalizedPayload);
    let sample = "";
    if (validation.ok) {
      try {
        sample =
          qrisConversionMode === "dynamic_010212"
            ? convertStaticQrisToDynamic(cleanNormalizedPayload, 10000)
            : applyQrisConversionMode(cleanNormalizedPayload, 10000, qrisConversionMode);
      } catch {
        sample = "";
      }
    }
    return { ...validation, sample };
  }, [cleanNormalizedPayload, qrisConversionMode]);

  useEffect(() => {
    let cancelled = false;

    async function loadSettings() {
      setIsLoadingOutlets(true);
      try {
        const localLegacy = readLocalLegacyPaymentSettings();
        if (localLegacy) {
          if (typeof localLegacy.cashEnabled === "boolean") {
            setCashEnabled(localLegacy.cashEnabled);
          }
          if (typeof localLegacy.cardEnabled === "boolean") {
            setCardEnabled(localLegacy.cardEnabled);
          }
          if (typeof localLegacy.transferEnabled === "boolean") {
            setTransferEnabled(localLegacy.transferEnabled);
          }
          if (typeof localLegacy.bankName === "string" && localLegacy.bankName) {
            setBankName(localLegacy.bankName);
          }
          if (typeof localLegacy.accountNumber === "string" && localLegacy.accountNumber) {
            setAccountNumber(localLegacy.accountNumber);
          }
          if (typeof localLegacy.accountHolder === "string" && localLegacy.accountHolder) {
            setAccountHolder(localLegacy.accountHolder);
          }
        }

        const activeBizId =
          typeof window !== "undefined"
            ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
            : "";

        let outletsQuery = supabase
          .from("outlets")
          .select(OUTLETS_LIST_WITH_SETTINGS_SELECT);
        if (activeBizId) {
          outletsQuery = outletsQuery.eq("business_id", activeBizId);
        }
        const { data: rawOutlets, error: outletsErr } = await outletsQuery.order("name", {
          ascending: true,
        });
        if (outletsErr) {
          console.error("[PaymentSettingsPage] Gagal memuat outlet:", outletsErr);
        }
        if (cancelled) return;

        const activeOutlets: OutletRowItem[] = (Array.isArray(rawOutlets) ? rawOutlets : [])
          .map((raw: any) => mapOutletRowFromDb(raw))
          .filter((o: any) => o?.id && isActiveOutletRow(o))
          .map((o: any) => ({
            id: String(o.id),
            business_id: o.business_id ? String(o.business_id) : null,
            name: String(o.name || o.outlet_name || "Cabang").trim(),
            code: String(o.code || "").trim(),
            address: o.address ? String(o.address) : null,
            status: o.status ? String(o.status) : null,
            active: typeof o.active === "boolean" ? o.active : null,
            is_active: typeof o.is_active === "boolean" ? o.is_active : null,
            settings:
              o.settings && typeof o.settings === "object" && !Array.isArray(o.settings)
                ? (o.settings as Record<string, any>)
                : {},
          }))
          .sort((a, b) => {
            const aPrimary = isLegacyPrimaryQrisOutlet(a) ? 0 : 1;
            const bPrimary = isLegacyPrimaryQrisOutlet(b) ? 0 : 1;
            if (aPrimary !== bPrimary) return aPrimary - bPrimary;
            return a.name.localeCompare(b.name, "id");
          });

        setOutlets(activeOutlets);

        if (activeOutlets.length > 0) {
          const preferredOutlet =
            activeOutlets.find((o) => isLegacyPrimaryQrisOutlet(o)) || activeOutlets[0]!;
          setSelectedOutletId((prev) =>
            prev && activeOutlets.some((o) => o.id === prev) ? prev : preferredOutlet.id,
          );

          const initialDrafts: Record<string, BranchQrisDraft> = {};
          for (const out of activeOutlets) {
            initialDrafts[out.id] = draftFromOutlet(out, localLegacy);
          }
          setDraftsByOutletId(initialDrafts);

          // Shared non-QRIS payment toggles come from the preferred outlet if set
          const paySource =
            activeOutlets.find((o) => o.settings?.payment_settings)?.settings?.payment_settings ||
            null;
          if (paySource && typeof paySource === "object") {
            if (typeof paySource.cashEnabled === "boolean") setCashEnabled(paySource.cashEnabled);
            if (typeof paySource.cardEnabled === "boolean") setCardEnabled(paySource.cardEnabled);
            if (typeof paySource.transferEnabled === "boolean") {
              setTransferEnabled(paySource.transferEnabled);
            }
            if (typeof paySource.bankName === "string" && paySource.bankName) {
              setBankName(paySource.bankName);
            }
            if (typeof paySource.accountNumber === "string" && paySource.accountNumber) {
              setAccountNumber(paySource.accountNumber);
            }
            if (typeof paySource.accountHolder === "string" && paySource.accountHolder) {
              setAccountHolder(paySource.accountHolder);
            }
          }
        }
      } catch (e) {
        console.error("[PaymentSettingsPage] Load error:", e);
      } finally {
        if (!cancelled) setIsLoadingOutlets(false);
      }
    }

    void loadSettings();
    return () => {
      cancelled = true;
    };
  }, []);

  const tryAutoDecodeQris = async (imageSrc: string) => {
    setIsDecodingQris(true);
    try {
      const { decodeQrFromImage } = await import("@/lib/qr-tools");
      const decoded = normalizeQrisPayload(await decodeQrFromImage(imageSrc));
      const parsedName = decoded ? getQrisMerchantName(decoded) : "";
      const namePatch =
        parsedName && !qrisMerchantName.trim() ? { qrisMerchantName: parsedName } : {};

      if (decoded && isTemporaryDynamicQrisPayload(decoded)) {
        updateSelectedDraft({ qrisStaticPayload: decoded, ...namePatch });
        toast.warning(
          "QR ini adalah QR Dinamis sementara (kedaluwarsa dalam 20 menit). Gunakan QRIS Statis permanen (000201010211...).",
        );
      } else if (decoded && validateQrisPayload(decoded).ok) {
        updateSelectedDraft({ qrisStaticPayload: decoded, ...namePatch });
        toast.success("Payload QRIS Statis berhasil dibaca otomatis dari gambar", {
          description: `Klik Simpan Perubahan untuk menerapkan ke cabang ${selectedOutlet?.name || "ini"}.`,
        });
      } else if (decoded) {
        updateSelectedDraft({ qrisStaticPayload: decoded, ...namePatch });
        toast.warning("QR terbaca, tetapi struktur QRIS tidak standar. Periksa kembali teksnya.");
      } else {
        toast.info(
          "Payload teks tidak terbaca otomatis dari gambar — Anda tetap bisa menyimpan gambar QRIS atau menempel teks manual.",
        );
      }
    } catch (err) {
      console.warn("[QRIS] Auto-decode gagal:", err);
      toast.info(
        "Payload teks tidak terbaca otomatis — gambar QRIS tetap siap disimpan (klik Simpan Perubahan).",
      );
    } finally {
      setIsDecodingQris(false);
    }
  };

  const handleUploadQrisImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Pilih file gambar (PNG / JPG / WEBP) untuk QRIS Statis.");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const rawResult = typeof reader.result === "string" ? reader.result : "";
      if (!rawResult) return;
      void tryAutoDecodeQris(rawResult);
      const optimized = await compressQrImageDataUrl(rawResult);
      updateSelectedDraft({ qrisStaticImageUrl: optimized });
      toast.success("Gambar QRIS siap disimpan — klik Simpan Perubahan.");
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handlePayloadChange = (rawValue: string) => {
    const normalized = normalizeQrisPayload(rawValue);
    const parsedName = normalized && validateQrisPayload(normalized).ok
      ? getQrisMerchantName(normalized)
      : "";
    updateSelectedDraft({
      qrisStaticPayload: rawValue,
      ...(parsedName && !qrisMerchantName.trim() ? { qrisMerchantName: parsedName } : {}),
    });
  };

  const handleSelectMode = (nextMode: QrisConversionMode) => {
    updateSelectedDraft({ qrisConversionMode: nextMode });
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (!selectedOutlet) {
      toast.error("Pilih cabang terlebih dahulu sebelum menyimpan pengaturan QRIS.");
      return;
    }

    setIsSaving(true);
    try {
      const cleanPayload = normalizeQrisPayload(qrisStaticPayload);
      const trimmedNmid = qrisNmid.trim();
      const trimmedImageUrl = qrisStaticImageUrl.trim();
      const parsedMerchantFromPayload = cleanPayload ? getQrisMerchantName(cleanPayload) : "";
      const trimmedMerchantName = qrisMerchantName.trim() || parsedMerchantFromPayload;

      // NMID 100% opsional! Hanya validasi struktur TLV jika user mengisi teks payload QRIS.
      if (cleanPayload && !validateQrisPayload(cleanPayload).ok) {
        const validationErr = validateQrisPayload(cleanPayload).error;
        toast.error("Payload Teks QRIS tidak valid", {
          description: `${validationErr || "Periksa format teks QRIS"} Kosongkan kolom teks jika hanya ingin memakai gambar QRIS Statis.`,
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const sharedPaymentSettings = {
        cashEnabled,
        cardEnabled,
        transferEnabled,
        bankName,
        accountNumber,
        accountHolder,
      };

      // Simpan non-QRIS toggles secara global tanpa pernah menyimpan QRIS global.
      saveSharedNonQrisPaymentToggles(sharedPaymentSettings);

      // Ambil settings terbaru milik cabang yang DIPILIH saja agar key lain (outlet_login_account, receipt, dll.) tidak tertimpa.
      let freshSettings: Record<string, any> = selectedOutlet.settings || {};
      const { data: freshRow, error: fetchErr } = await supabase
        .from("outlets")
        .select("id, settings")
        .eq("id", selectedOutlet.id)
        .maybeSingle();

      if (fetchErr) {
        throw new Error(fetchErr.message || "Gagal membaca data terbaru cabang");
      }
      if (freshRow?.settings && typeof freshRow.settings === "object" && !Array.isArray(freshRow.settings)) {
        freshSettings = freshRow.settings as Record<string, any>;
      }

      const mergedSettings = mergeOutletQrisIntoSettings(freshSettings, {
        enabled: qrisEnabled,
        payload: cleanPayload,
        raw_qris: cleanPayload,
        merchant_name: trimmedMerchantName,
        nmid: trimmedNmid,
        image_url: trimmedImageUrl,
        conversion_mode: qrisConversionMode,
        updated_at: nowIso,
        sharedPaymentSettings,
      });

      const { error: updErr } = await supabase
        .from("outlets")
        .update({ settings: mergedSettings as any })
        .eq("id", selectedOutlet.id);

      if (updErr) {
        throw new Error(updErr.message || "Gagal menyimpan QRIS cabang ke database");
      }

      // Sinkronkan cache lokal strictly scoped untuk outlet ini saja.
      const savedQris = mergedSettings.qris as OutletQrisConfig;
      const hasMaterial = Boolean(savedQris.payload || savedQris.image_url || savedQris.nmid);
      if (savedQris.enabled && hasMaterial) {
        saveOutletQrisCache(selectedOutlet.id, savedQris);
        saveQrisMerchantSnapshot(
          {
            qrisNmid: savedQris.nmid,
            qrisMerchantName: savedQris.merchant_name,
            staticPayload: savedQris.payload,
            staticImageUrl: savedQris.image_url,
            conversionMode: savedQris.conversion_mode,
            city: "JAKARTA",
          },
          {
            businessId: selectedOutlet.business_id,
            outletId: selectedOutlet.id,
          },
        );
      } else {
        removeOutletQrisCache(selectedOutlet.id);
        clearOutletQrisMerchantSnapshot(selectedOutlet.id, selectedOutlet.business_id);
      }

      // Perbarui state UI untuk cabang ini saja (cabang lain tidak tersentuh).
      setOutlets((prev) =>
        prev.map((out) =>
          out.id === selectedOutlet.id ? { ...out, settings: mergedSettings } : out,
        ),
      );
      setDraftsByOutletId((prev) => ({
        ...prev,
        [selectedOutlet.id]: {
          qrisEnabled: savedQris.enabled,
          qrisMerchantName: savedQris.merchant_name,
          qrisNmid: savedQris.nmid,
          qrisStaticImageUrl: savedQris.image_url,
          qrisStaticPayload: savedQris.payload,
          qrisConversionMode: savedQris.conversion_mode,
          isLegacyPrefill: false,
          dirty: false,
        },
      }));

      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("storage"));
        window.dispatchEvent(
          new CustomEvent("payment:updated", { detail: { outletId: selectedOutlet.id } }),
        );
      }

      const activeModeLabel =
        QRIS_MODE_OPTIONS.find((m) => m.value === savedQris.conversion_mode)?.title ||
        savedQris.conversion_mode;

      toast.success("Perubahan pengaturan pembayaran berhasil disimpan!", {
        description: `Tersimpan khusus untuk cabang ${selectedOutlet.name} • Mode QRIS: ${activeModeLabel}.`,
      });
    } catch (err: any) {
      console.error("[PaymentSettingsPage] Save error:", err);
      toast.error("Gagal menyimpan pengaturan pembayaran cabang", {
        description: err?.message || "Periksa koneksi internet lalu coba lagi.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const selectedStatus = selectedOutlet ? branchStatuses.get(selectedOutlet.id) : null;

  return (
    <div className="space-y-6 w-full max-w-none">
      <div className="rounded-[2rem] border border-border bg-card/82 p-6 shadow-soft backdrop-blur-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black tracking-normal">Metode Pembayaran</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Atur opsi metode pembayaran yang tersedia di POS kasir: Tunai, QRIS per cabang, Kartu
            Debit/Kredit, dan Transfer Bank.
          </p>
        </div>
        <Button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="rounded-2xl font-bold shadow-brand gap-2 shrink-0 cursor-pointer"
        >
          {isSaving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          <span>{isSaving ? "Menyimpan..." : "Simpan Perubahan"}</span>
        </Button>
      </div>

      <div className="grid gap-6">
        {/* Tunai / Cash */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700">
                <Banknote className="size-5" />
              </div>
              <div>
                <h2 className="text-base font-bold">Uang Tunai (Cash)</h2>
                <p className="text-xs text-muted-foreground">
                  Pembayaran tunai langsung dengan kalkulasi uang kembali kasir.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={cashEnabled}
                onChange={(e) => setCashEnabled(e.target.checked)}
                className="size-4 accent-primary rounded"
              />
              <span className="text-sm font-bold">{cashEnabled ? "Aktif" : "Nonaktif"}</span>
            </label>
          </div>
        </div>

        {/* QRIS Per Cabang (Forest Noir UI) */}
        <div
          className="rounded-2xl border bg-card shadow-soft overflow-hidden"
          style={{ borderColor: "rgba(1, 66, 15, 0.22)" }}
        >
          {/* Forest Noir Header + Branch Selector Tabs */}
          <div
            className="p-5 sm:p-6 space-y-4 text-white"
            style={{ background: FOREST_NOIR.gradient }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-xl border border-white/25 bg-white/12 text-white shrink-0">
                  <QrCode className="size-5" />
                </div>
                <div>
                  <h2 className="text-base font-black tracking-tight text-white">
                    QRIS Standar Nasional (Per Cabang)
                  </h2>
                  <p className="text-xs text-white/80">
                    Setiap cabang memiliki rekening QRIS terpisah agar pembayaran tidak pernah salah
                    tujuan.
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-full border border-white/25 bg-white/12 px-3 py-1 text-[11px] font-bold text-white whitespace-nowrap">
                <Store className="size-3.5" />
                {isLoadingOutlets
                  ? "Memuat cabang..."
                  : `${configuredCount} dari ${outlets.length} cabang terpasang`}
              </span>
            </div>

            {isLoadingOutlets ? (
              <div className="flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2.5 text-xs text-white/90">
                <Loader2 className="size-4 animate-spin" />
                <span>Memuat daftar cabang aktif...</span>
              </div>
            ) : outlets.length === 0 ? (
              <div className="rounded-xl border border-white/20 bg-white/10 px-3.5 py-2.5 text-xs text-white/90">
                Belum ada cabang aktif yang ditemukan. Tambahkan cabang di HQ → Cabang terlebih
                dahulu.
              </div>
            ) : (
              <div
                role="tablist"
                aria-label="Pilih cabang untuk konfigurasi QRIS"
                className="flex flex-wrap gap-2"
              >
                {outlets.map((out) => {
                  const isSelected = out.id === selectedOutletId;
                  const statusInfo = branchStatuses.get(out.id);
                  const draft = draftsByOutletId[out.id];
                  const isConfigured = statusInfo?.status === "configured";
                  const isDisabled = statusInfo?.status === "disabled";

                  return (
                    <button
                      key={out.id}
                      role="tab"
                      aria-selected={isSelected}
                      type="button"
                      onClick={() => setSelectedOutletId(out.id)}
                      className="flex flex-col items-start gap-1 rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer min-w-[190px]"
                      style={
                        isSelected
                          ? {
                              backgroundColor: FOREST_NOIR.white,
                              color: FOREST_NOIR.ink,
                              borderColor: FOREST_NOIR.white,
                              boxShadow: "0 6px 18px rgba(2, 6, 14, 0.28)",
                            }
                          : {
                              backgroundColor: "rgba(255, 255, 255, 0.1)",
                              color: FOREST_NOIR.white,
                              borderColor: "rgba(255, 255, 255, 0.25)",
                            }
                      }
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-xs font-black leading-tight truncate">
                          {out.name}
                        </span>
                        {out.code && (
                          <span
                            className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold shrink-0"
                            style={
                              isSelected
                                ? {
                                    backgroundColor: "rgba(2, 6, 14, 0.08)",
                                    color: FOREST_NOIR.ink,
                                  }
                                : {
                                    backgroundColor: "rgba(255, 255, 255, 0.18)",
                                    color: FOREST_NOIR.white,
                                  }
                            }
                          >
                            {out.code}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold border"
                          style={
                            isConfigured
                              ? isSelected
                                ? {
                                    backgroundColor: FOREST_NOIR.soft,
                                    color: FOREST_NOIR.deep,
                                    borderColor: "rgba(0, 125, 16, 0.3)",
                                  }
                                : {
                                    backgroundColor: "rgba(0, 125, 16, 0.45)",
                                    color: FOREST_NOIR.white,
                                    borderColor: "rgba(255, 255, 255, 0.35)",
                                  }
                              : isDisabled
                                ? isSelected
                                  ? {
                                      backgroundColor: "rgba(2, 6, 14, 0.08)",
                                      color: FOREST_NOIR.ink,
                                      borderColor: "rgba(2, 6, 14, 0.2)",
                                    }
                                  : {
                                      backgroundColor: "rgba(2, 6, 14, 0.35)",
                                      color: "rgba(255, 255, 255, 0.85)",
                                      borderColor: "rgba(255, 255, 255, 0.22)",
                                    }
                                : isSelected
                                  ? {
                                      backgroundColor: "#F8FAFC",
                                      color: "rgba(2, 6, 14, 0.68)",
                                      borderColor: "rgba(2, 6, 14, 0.18)",
                                    }
                                  : {
                                      backgroundColor: "rgba(2, 6, 14, 0.25)",
                                      color: "rgba(255, 255, 255, 0.82)",
                                      borderColor: "rgba(255, 255, 255, 0.22)",
                                    }
                          }
                        >
                          {statusInfo?.label || "Belum Diatur"}
                        </span>
                        {draft?.dirty && (
                          <span
                            className="text-[10px] font-bold"
                            style={{
                              color: isSelected ? FOREST_NOIR.primary : "rgba(255,255,255,0.9)",
                            }}
                          >
                            Belum Disimpan
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Branch QRIS Form */}
          {selectedOutlet && (
            <div className="p-6 space-y-4 bg-white text-[#02060E]">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#01420F]/15">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-black text-[#02060E]">
                      Konfigurasi QRIS: {selectedOutlet.name}
                    </h3>
                    {selectedOutlet.code && (
                      <span className="rounded border border-[#01420F]/20 bg-[#ECF7EE] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#01420F]">
                        {selectedOutlet.code}
                      </span>
                    )}
                    <span
                      className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                      style={
                        selectedStatus?.status === "configured"
                          ? {
                              backgroundColor: FOREST_NOIR.soft,
                              color: FOREST_NOIR.deep,
                              borderColor: "rgba(0, 125, 16, 0.3)",
                            }
                          : {
                              backgroundColor: "#F8FAFC",
                              color: "rgba(2, 6, 14, 0.7)",
                              borderColor: "rgba(2, 6, 14, 0.2)",
                            }
                      }
                    >
                      {selectedStatus?.label || "Belum Diatur"}
                    </span>
                  </div>
                  <p className="text-xs text-[#02060E]/65">
                    Menyimpan perubahan hanya memperbarui cabang{" "}
                    <strong className="text-[#02060E]">{selectedOutlet.name}</strong> dan tidak
                    memengaruhi cabang lain.
                  </p>
                </div>

                <label className="flex items-center gap-2 cursor-pointer rounded-xl border border-[#01420F]/20 bg-[#ECF7EE]/60 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={qrisEnabled}
                    onChange={(e) => updateSelectedDraft({ qrisEnabled: e.target.checked })}
                    className="size-4 accent-[#007D10] rounded"
                  />
                  <span className="text-xs font-black text-[#01420F]">
                    {qrisEnabled ? "QRIS Cabang Aktif" : "QRIS Cabang Nonaktif"}
                  </span>
                </label>
              </div>

              {activeDraft.isLegacyPrefill && (
                <div
                  className="flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs"
                  style={{
                    backgroundColor: FOREST_NOIR.soft,
                    borderColor: "rgba(0, 125, 16, 0.28)",
                    color: FOREST_NOIR.deep,
                  }}
                >
                  <Info className="size-4 mt-0.5 shrink-0" />
                  <span>
                    Data di bawah dimuat dari pengaturan lama sebagai pratinjau untuk{" "}
                    <strong>{selectedOutlet.name}</strong>. Klik <strong>Simpan Perubahan</strong>{" "}
                    untuk menyimpannya secara permanen khusus ke cabang ini. Data tidak disalin
                    otomatis ke cabang lain.
                  </span>
                </div>
              )}

              {!activeDraft.isLegacyPrefill &&
                selectedStatus?.status === "not_configured" &&
                !qrisStaticImageUrl &&
                !qrisStaticPayload &&
                !qrisNmid && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#02060E]/15 bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#02060E]/80">
                    <Info className="size-4 mt-0.5 shrink-0 text-[#01420F]" />
                    <span>
                      QRIS untuk cabang <strong>{selectedOutlet.name}</strong> belum diatur. Unggah
                      gambar QRIS Statis, tempel payload QRIS, atau isi NMID resmi cabang ini lalu
                      klik <strong>Simpan Perubahan</strong>.
                    </span>
                  </div>
                )}

              {qrisEnabled && (
                <div className="pt-2 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="text-xs font-bold text-[#02060E]/85">
                      Nama Merchant QRIS
                    </label>
                    <Input
                      className="mt-1.5 rounded-xl bg-white border-[#01420F]/25 text-[#02060E]"
                      value={qrisMerchantName}
                      onChange={(e) => updateSelectedDraft({ qrisMerchantName: e.target.value })}
                      placeholder={`cth. Kebab's Choice ${selectedOutlet.name}`}
                    />
                    <p className="mt-1.5 text-[11px] text-[#02060E]/60">
                      Ditampilkan di modal checkout POS cabang ini agar kasir mudah memastikan
                      rekening tujuan benar. Otomatis terisi dari payload bila kosong.
                    </p>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-[#02060E]/85">
                      National Merchant ID (NMID) — Opsional
                    </label>
                    <Input
                      className="mt-1.5 rounded-xl bg-white border-[#01420F]/25 text-[#02060E]"
                      value={qrisNmid}
                      onChange={(e) => updateSelectedDraft({ qrisNmid: e.target.value })}
                      placeholder="Opsional (kosongkan jika memakai QRIS Statis / Shopee Partner)"
                    />
                    <p className="mt-1.5 text-[11px] text-[#02060E]/60">
                      NMID bersifat opsional. Jika memakai QRIS Statis toko / Shopee Partner,
                      biarkan kosong lalu unggah gambar atau tempel teks QRIS Statis di bawah.
                    </p>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold text-[#02060E]/85">
                      Gambar QRIS Statis Resmi Cabang {selectedOutlet.name} (Opsional)
                    </label>
                    <div className="mt-1.5 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#01420F]/25 bg-[#ECF7EE] hover:bg-[#007D10]/15 px-3 text-xs font-bold text-[#01420F] cursor-pointer transition-colors">
                          <Upload className="size-3.5 text-[#007D10]" />
                          <span>
                            {qrisStaticImageUrl ? "Ganti Gambar QRIS" : "Unggah Gambar QRIS Statis"}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleUploadQrisImage}
                            className="sr-only"
                          />
                        </label>
                        {qrisStaticImageUrl && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => updateSelectedDraft({ qrisStaticImageUrl: "" })}
                            className="h-9 rounded-xl text-xs font-bold text-destructive hover:text-destructive gap-1 border-destructive/30 bg-white"
                          >
                            <Trash2 className="size-3.5" />
                            <span>Hapus</span>
                          </Button>
                        )}
                      </div>
                      {qrisStaticImageUrl ? (
                        <div className="flex items-center gap-3 rounded-xl border border-[#01420F]/20 bg-[#F8FAFC] p-2.5">
                          <img
                            src={qrisStaticImageUrl}
                            alt={`Pratinjau QRIS Statis ${selectedOutlet.name}`}
                            className="size-20 rounded-lg border border-[#01420F]/15 bg-white object-contain p-1 shrink-0"
                          />
                          <div className="text-xs space-y-1">
                            <p className="font-bold text-[#02060E]">Gambar QRIS Statis Siap</p>
                            <p className="text-[#02060E]/65">
                              Digunakan khusus pada cabang <strong>{selectedOutlet.name}</strong>{" "}
                              saat memilih mode <strong>QRIS Statis Murni</strong> atau sebagai
                              cadangan otomatis di `/pos`.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-[#02060E]/60">
                          Unggah foto/poster QRIS Statis permanen khusus cabang{" "}
                          <strong>{selectedOutlet.name}</strong>.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Pilihan Mode QRIS Toko (Anti-Kedaluwarsa ShopeePay) */}
                  <div className="sm:col-span-2 space-y-2.5 rounded-xl border border-[#01420F]/18 bg-[#F8FAFC] p-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="size-4 text-[#007D10]" />
                        <span className="text-xs font-black text-[#02060E]">Mode QRIS Toko</span>
                      </div>
                      <span className="text-[11px] text-[#02060E]/65">
                        Jika muncul kendala di e-wallet tertentu, beralih ke{" "}
                        <strong>QRIS Statis Murni</strong> dalam 1 klik.
                      </span>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-3">
                      {QRIS_MODE_OPTIONS.map((opt) => {
                        const selected = qrisConversionMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => handleSelectMode(opt.value)}
                            className="flex flex-col items-start justify-between rounded-xl border p-3 text-left transition-all cursor-pointer"
                            style={
                              selected
                                ? {
                                    borderColor: FOREST_NOIR.primary,
                                    backgroundColor: FOREST_NOIR.soft,
                                  }
                                : {
                                    borderColor: "rgba(2, 6, 14, 0.14)",
                                    backgroundColor: FOREST_NOIR.white,
                                  }
                            }
                          >
                            <div className="space-y-1 w-full">
                              <div className="flex items-center justify-between gap-1.5">
                                <span
                                  className="rounded-full px-2 py-0.5 text-[10px] font-black"
                                  style={{
                                    backgroundColor: selected
                                      ? FOREST_NOIR.primary
                                      : "rgba(1, 66, 15, 0.1)",
                                    color: selected ? FOREST_NOIR.white : FOREST_NOIR.deep,
                                  }}
                                >
                                  {opt.badge}
                                </span>
                                {selected && (
                                  <CheckCircle2 className="size-4 text-[#007D10] shrink-0" />
                                )}
                              </div>
                              <p className="text-xs font-black text-[#02060E] pt-1">{opt.title}</p>
                              <p className="text-[11px] leading-relaxed text-[#02060E]/68">
                                {opt.description}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Payload Teks QRIS Statis -> QRIS dengan nominal otomatis */}
                  <div className="sm:col-span-2 space-y-2 rounded-xl border border-[#01420F]/22 bg-[#ECF7EE]/55 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="qris-static-payload"
                        className="text-xs font-bold text-[#02060E]/85"
                      >
                        Payload Teks QRIS Statis (Untuk Nominal Otomatis)
                      </label>
                      <div className="flex items-center gap-1.5">
                        {qrisStaticImageUrl && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isDecodingQris}
                            onClick={() => void tryAutoDecodeQris(qrisStaticImageUrl)}
                            className="h-8 rounded-lg text-xs font-bold gap-1 bg-white border-[#01420F]/25 text-[#01420F]"
                          >
                            {isDecodingQris ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <ScanLine className="size-3.5" />
                            )}
                            <span>Baca dari Gambar</span>
                          </Button>
                        )}
                        {qrisStaticPayload && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => updateSelectedDraft({ qrisStaticPayload: "" })}
                            className="h-8 rounded-lg text-xs font-bold text-destructive hover:text-destructive"
                          >
                            Kosongkan
                          </Button>
                        )}
                      </div>
                    </div>
                    <textarea
                      id="qris-static-payload"
                      value={qrisStaticPayload}
                      onChange={(e) => handlePayloadChange(e.target.value)}
                      rows={3}
                      spellCheck={false}
                      placeholder="00020101021126...5802ID59...6304XXXX (otomatis terisi saat gambar QRIS Statis diunggah, atau tempel manual)"
                      className="w-full rounded-xl border border-[#01420F]/25 bg-white px-3 py-2 font-mono text-[11px] leading-5 text-[#02060E] break-all focus:outline-none focus:ring-1 focus:ring-[#007D10]"
                    />

                    {/* Peringatan Wajib jika user memasukkan QR Dinamis Sementara (000201010212...) */}
                    {isTempDynamicPayload && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-bold text-rose-800"
                      >
                        <AlertTriangle className="size-4 mt-0.5 shrink-0 text-rose-700" />
                        <span>
                          QR ini adalah QR Dinamis sementara (kedaluwarsa dalam 20 menit). Gunakan
                          QRIS Statis permanen (000201010211...).
                        </span>
                      </div>
                    )}

                    {payloadCheck ? (
                      payloadCheck.ok ? (
                        <div className="flex items-start gap-1.5 text-[11px] text-[#01420F]">
                          <CheckCircle2 className="size-3.5 mt-0.5 shrink-0 text-[#007D10]" />
                          <span>
                            Payload QRIS valid
                            {payloadCheck.merchantName ? ` • ${payloadCheck.merchantName}` : ""}
                            {payloadCheck.merchantCity ? ` (${payloadCheck.merchantCity})` : ""}
                            {payloadCheck.isStatic
                              ? " • Statis Permanen (010211)"
                              : payloadCheck.isDynamic
                                ? " • Dinamis (010212)"
                                : ""}
                            {payloadCheck.crcValid ? " • CRC OK" : " • CRC akan dihitung ulang"}.
                            Mode aktif:{" "}
                            <strong>
                              {qrisConversionMode === "static_with_amount"
                                ? "010211 + Tag 54 Nominal (Kompatibel ShopeePay)"
                                : qrisConversionMode === "static_raw"
                                  ? "QRIS Statis Murni (Tanpa Modifikasi)"
                                  : "Dinamis 010212 + Tag 54 Nominal"}
                            </strong>
                            .
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-start gap-1.5 text-[11px] text-rose-700">
                          <AlertTriangle className="size-3.5 mt-0.5 shrink-0" />
                          <span>{payloadCheck.error}</span>
                        </div>
                      )
                    ) : (
                      <p className="text-[11px] text-[#02060E]/65">
                        Gunakan QRIS Statis permanen cabang{" "}
                        <strong>{selectedOutlet.name}</strong> (berawalan{" "}
                        <code>000201010211...</code>, bukan menu Buat QR Nominal sementara). Klik{" "}
                        <strong>Simpan Perubahan</strong> setelah mengatur.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Kartu EDC / Debit & Kredit */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-muted text-foreground/75">
                <CreditCard className="size-5" />
              </div>
              <div>
                <h2 className="text-base font-bold">Kartu Debit & Kredit (EDC)</h2>
                <p className="text-xs text-muted-foreground">
                  Pembayaran menggunakan mesin gesek EDC fisik.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={cardEnabled}
                onChange={(e) => setCardEnabled(e.target.checked)}
                className="size-4 accent-primary rounded"
              />
              <span className="text-sm font-bold">{cardEnabled ? "Aktif" : "Nonaktif"}</span>
            </label>
          </div>
        </div>

        {/* Transfer Bank */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-muted text-foreground/75">
                <Building className="size-5" />
              </div>
              <div>
                <h2 className="text-base font-bold">Transfer Bank Manual</h2>
                <p className="text-xs text-muted-foreground">
                  Transfer rekening langsung untuk pesanan katering / pre-order.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={transferEnabled}
                onChange={(e) => setTransferEnabled(e.target.checked)}
                className="size-4 accent-primary rounded"
              />
              <span className="text-sm font-bold">{transferEnabled ? "Aktif" : "Nonaktif"}</span>
            </label>
          </div>

          {transferEnabled && (
            <div className="pt-3 border-t border-border grid gap-4 sm:grid-cols-3">
              <div>
                <label className="text-xs font-bold text-foreground/80">Nama Bank</label>
                <Input
                  className="mt-1.5 rounded-xl"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="BCA / Mandiri"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-foreground/80">Nomor Rekening</label>
                <Input
                  className="mt-1.5 rounded-xl"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="1234567890"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-foreground/80">Atas Nama Rekening</label>
                <Input
                  className="mt-1.5 rounded-xl"
                  value={accountHolder}
                  onChange={(e) => setAccountHolder(e.target.value)}
                  placeholder="PT Usaha Kebab"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end pt-2">
          <Button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="rounded-2xl font-bold shadow-brand gap-2 cursor-pointer"
          >
            {isSaving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            <span>{isSaving ? "Menyimpan..." : "Simpan Perubahan"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
