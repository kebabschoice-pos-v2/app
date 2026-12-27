import { supabase } from "@/integrations/supabase/client";
import { invalidateCache, readCache, writeCache } from "@/lib/query-cache";
import { resolveCurrentBusinessIds } from "./outlet.service";
import {
  type ReceiptSettings,
  type ReceiptSettingsInput,
  type ReceiptPrintMode,
  cacheReceiptSettingsLocally,
  getActiveReceiptSettings,
} from "../lib/receipt-settings-cache.ts";
import { isJsonResponse, resolveApiUrl, tryParseApiJson } from "../lib/api-url.ts";
import {
  normalizeLogoShape,
  normalizeReceiptPrintMode,
} from "../lib/receipt-normalize.ts";
import { withAsyncTimeout } from "@/lib/async-timeout";

/** Strict per-step network budget for saving receipt settings (ms). */
export const RECEIPT_SAVE_STEP_TIMEOUT_MS = 9000;
/** Bounded wait for background receipt-settings refreshes before falling back to cache. */
export const RECEIPT_SETTINGS_ACTIVE_TIMEOUT_MS = 2000;

function withTimeout<T>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> {
  return withAsyncTimeout(promise, ms, label);
}

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** fetch() bounded by AbortController + timeout so a stalled endpoint can never hang. */
async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  ms: number,
  label: string,
): Promise<Response> {
  let controller: AbortController | undefined;
  try {
    controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
  } catch {
    controller = undefined;
  }
  const request = fetch(input, controller ? { ...init, signal: controller.signal } : init);
  try {
    return await withTimeout(request, ms, label);
  } catch (err) {
    try {
      controller?.abort();
    } catch {}
    throw err;
  }
}

export * from "../lib/receipt-settings-cache.ts";

/**
 * Resolves the POS branch outlet row and its authoritative parent `business_id` from `outlets`
 * so POS branch / terminal accounts (e.g. outlet_login_email) NEVER fall back to an empty
 * or unrelated personal business_id.
 */
export async function resolvePosOutletReceiptContext(
  explicitBusinessId?: string,
  explicitOutletId?: string | null,
): Promise<{
  parentBusinessId?: string;
  resolvedOutletId: string | null;
  outletRow: any | null;
}> {
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rawOut = explicitOutletId ? String(explicitOutletId).trim() : "";
  const isExplicitHqMode =
    explicitOutletId === null ||
    rawOut === "all" ||
    rawOut === "hq" ||
    rawOut.toLowerCase() === "null";

  let resolvedOutletId: string | null =
    !isExplicitHqMode && rawOut && rawOut !== "default" ? rawOut : null;
  let outletRow: any | null = null;
  let parentBusinessId: string | undefined =
    explicitBusinessId && uuidRe.test(explicitBusinessId) ? explicitBusinessId : undefined;

  try {
    // 1. Jika outlet_id cabang spesifik diberikan, ambil langsung baris outlets dan business_id induknya
    if (resolvedOutletId && uuidRe.test(resolvedOutletId)) {
      const { data: directOutlet } = await supabase
        .from("outlets")
        .select("id, name, business_id, address, phone, settings")
        .eq("id", resolvedOutletId)
        .maybeSingle();

      if (directOutlet) {
        outletRow = directOutlet;
        if (directOutlet.business_id && uuidRe.test(directOutlet.business_id)) {
          parentBusinessId = directOutlet.business_id;
        }
      }
    }

    // 2. Jika belum ada outletRow dan bukan mode editor HQ eksplisit (explicitOutletId === undefined),
    //    periksa apakah pemanggil adalah akun terminal POS cabang / kasir
    if (!outletRow && explicitOutletId === undefined) {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData?.session?.user;
      if (user?.id) {
        const emailLower = (user.email || "").trim().toLowerCase();
        const { data: ownedCheck } = await supabase
          .from("businesses")
          .select("id")
          .eq("owner_id", user.id)
          .limit(1);

        const isOwner = Boolean(ownedCheck && ownedCheck.length > 0);
        if (!isOwner) {
          const storedOutId =
            typeof window !== "undefined"
              ? localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
                localStorage.getItem("kebabschoicepos_active_outlet_id")
              : null;

          if (storedOutId && uuidRe.test(storedOutId)) {
            const { data: storedOutlet } = await supabase
              .from("outlets")
              .select("id, name, business_id, address, phone, settings")
              .eq("id", storedOutId)
              .maybeSingle();
            if (storedOutlet) {
              outletRow = storedOutlet;
              resolvedOutletId = storedOutlet.id;
              if (storedOutlet.business_id && uuidRe.test(storedOutlet.business_id)) {
                parentBusinessId = storedOutlet.business_id;
              }
            }
          }

          if (!outletRow) {
            const { data: allOutlets } = await supabase
              .from("outlets")
              .select("id, name, business_id, address, phone, settings")
              .limit(100);
            const matched = (allOutlets || []).find((o: any) => {
              const s = o?.settings;
              if (!s || typeof s !== "object") return false;
              if (
                emailLower &&
                ((s.outlet_login_email &&
                  String(s.outlet_login_email).trim().toLowerCase() === emailLower) ||
                  (s.outlet_login_account?.email &&
                    String(s.outlet_login_account.email).trim().toLowerCase() === emailLower))
              ) {
                return true;
              }
              if (
                s.outlet_login_account?.user_id === user.id ||
                s.manager_user_id === user.id ||
                (Array.isArray(s.assigned_staff_ids) && s.assigned_staff_ids.includes(user.id))
              ) {
                return true;
              }
              return false;
            });
            if (matched) {
              outletRow = matched;
              resolvedOutletId = matched.id;
              if (matched.business_id && uuidRe.test(matched.business_id)) {
                parentBusinessId = matched.business_id;
              }
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn("[receipt.service] resolvePosOutletReceiptContext warning:", err);
  }

  return { parentBusinessId, resolvedOutletId, outletRow };
}

/**
 * Helper to resolve active business ID and all affiliated business IDs
 */
async function resolveActiveBusinessId(
  explicitBusinessId?: string,
  explicitOutletId?: string | null,
): Promise<{
  id: string;
  allIds: string[];
  name: string;
  logo: string | null;
  address: string | null;
  phone: string | null;
}> {
  const { primaryId, allIds } = await resolveCurrentBusinessIds(explicitBusinessId, explicitOutletId);

  let effectivePrimaryId = primaryId;
  if (typeof window !== "undefined") {
    const storedBiz = localStorage.getItem("kebabschoicepos_active_business_id");
    if (storedBiz && allIds.includes(storedBiz)) {
      effectivePrimaryId = storedBiz;
    }
  }

  const candidateIds = allIds.length > 0 ? allIds : [effectivePrimaryId || "default"];

  const { data: busList } = await supabase
    .from("businesses")
    .select("id, name, logo, address, phone")
    .in("id", candidateIds)
    .order("created_at", { ascending: true });

  const primaryBus =
    busList?.find((b) => b.id === effectivePrimaryId) ||
    busList?.[0] || {
      id: effectivePrimaryId || "default",
      name: "Kebab's Choice",
      logo: null,
      address: null,
      phone: null,
    };

  return {
    id: primaryBus.id,
    allIds: candidateIds,
    name: primaryBus.name,
    logo: primaryBus.logo,
    address: primaryBus.address,
    phone: primaryBus.phone,
  };
}

/**
 * Get Receipt Settings for a business or specific outlet
 * Filters strictly by business_id and synchronizes both receipt_settings and outlets.settings.receipt
 */
export async function getReceiptSettings(
  businessId?: string,
  outletId?: string | null,
  options: { forceRefresh?: boolean } = {},
): Promise<ReceiptSettings> {
  try {
    // Pastikan akun POS cabang mengambil business_id induk dari baris outlets milik cabang tersebut
    const posCtx = await resolvePosOutletReceiptContext(businessId, outletId);
    const effectiveInputOutletId =
      outletId !== undefined ? outletId : posCtx.resolvedOutletId;
    const activeBus = await resolveActiveBusinessId(
      posCtx.parentBusinessId || businessId,
      effectiveInputOutletId,
    );
    const targetBusinessId = posCtx.parentBusinessId || activeBus.id;
    const allBizIds = Array.from(
      new Set([targetBusinessId, ...activeBus.allIds].filter((id) => id && id !== "default")),
    );
    if (allBizIds.length === 0) allBizIds.push(targetBusinessId || "default");

    const isHqMode =
      !effectiveInputOutletId ||
      effectiveInputOutletId === "all" ||
      effectiveInputOutletId === "hq" ||
      String(effectiveInputOutletId).trim() === "" ||
      String(effectiveInputOutletId).trim().toLowerCase() === "null";
    const targetOutletId = isHqMode ? null : String(effectiveInputOutletId).trim();

    // Default template fallback values
    const defaultSettings: ReceiptSettings = {
      business_id: targetBusinessId,
      outlet_id: targetOutletId,
      store_name: activeBus.name || "Kebab's Choice",
      business_name: activeBus.name || "Kebab's Choice",
      receipt_header: "Selamat datang di Kebab's Choice! Nikmati sajian kebab autentik kami.",
      receipt_footer: "Terima kasih atas kunjungan Anda. Kritik & Saran: wa.me/0859106660608",
      logo_url: activeBus.logo || null,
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
      logo_shape: "square",
      logo_width_px: 150,
      store_name_px: 20,
      header_info_px: 12,
      meta_text_px: 11,
      item_text_px: 16,
      total_text_px: 20,
      footer_text_px: 11,
      qr_size_px: 150,
      feed_lines: 2,
      auto_print_receipt: false,
      auto_print: false,
      address: activeBus.address || "Jl. Kebabs Raya No. 1, Jakarta",
      phone: activeBus.phone || "0859-1066-60608",
      updated_at: new Date(0).toISOString(),
    };

    // Method 1: Fetch via authenticated server API route (resolved to Vercel prod on native APK)
    {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;

        const url = `/api/receipt-settings?businessId=${encodeURIComponent(targetBusinessId)}${
          targetOutletId ? `&outletId=${encodeURIComponent(targetOutletId)}` : ""
        }`;

        const res = await fetch(resolveApiUrl(url), {
          cache: options.forceRefresh ? "no-store" : "default",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });

        const json = res.ok ? await tryParseApiJson(res) : null;
        if (res.ok && json) {
          if (json.success && json.data) {
            const merged: ReceiptSettings = {
              ...defaultSettings,
              ...json.data,
              business_id: targetBusinessId,
              outlet_id: targetOutletId,
              business_name: activeBus.name || defaultSettings.business_name,
              store_name: json.data.store_name?.trim() || activeBus.name || defaultSettings.store_name,
              show_business_name: json.data.show_business_name !== false,
              show_logo: json.data.show_logo !== false,
              show_address: json.data.show_address !== false,
              show_phone: json.data.show_phone !== false,
              show_cashier: json.data.show_cashier !== false,
              show_queue: json.data.show_queue !== false,
              show_tax: json.data.show_tax !== false,
              show_discount: json.data.show_discount !== false,
              show_footer: json.data.show_footer !== false,
              paper_size: json.data.paper_size === "80mm" ? "80mm" : "58mm",
              font_size: ["sm", "md", "lg"].includes(json.data.font_size) ? json.data.font_size : "md",
              logo_size: ["sm", "md", "lg"].includes(json.data.logo_size) ? json.data.logo_size : "md",
              header_font_size: ["sm", "md"].includes(json.data.header_font_size)
                ? json.data.header_font_size
                : "sm",
              body_font_size: ["sm", "md", "lg"].includes(json.data.body_font_size)
                ? json.data.body_font_size
                : (json.data.font_size || "md"),
              footer_font_size: ["sm", "md"].includes(json.data.footer_font_size)
                ? json.data.footer_font_size
                : "sm",
              store_name_size: ["md", "lg"].includes(json.data.store_name_size)
                ? json.data.store_name_size
                : "lg",
              show_qr: Boolean(json.data.show_qr),
              qr_url: typeof json.data.qr_url === "string" ? json.data.qr_url : "",
              qr_label: typeof json.data.qr_label === "string" ? json.data.qr_label : "",
              print_mode: normalizeReceiptPrintMode(json.data.print_mode),
              logo_shape: normalizeLogoShape(json.data.logo_shape),
              logo_width_px: Number.isFinite(Number(json.data.logo_width_px))
                ? Number(json.data.logo_width_px)
                : (json.data.paper_size === "80mm" ? 200 : 150),
              store_name_px: Number.isFinite(Number(json.data.store_name_px)) ? Number(json.data.store_name_px) : 20,
              header_info_px: Number.isFinite(Number(json.data.header_info_px)) ? Number(json.data.header_info_px) : 12,
              meta_text_px: Number.isFinite(Number(json.data.meta_text_px)) ? Number(json.data.meta_text_px) : 11,
              item_text_px: Number.isFinite(Number(json.data.item_text_px)) ? Number(json.data.item_text_px) : 13,
              total_text_px: Number.isFinite(Number(json.data.total_text_px)) ? Number(json.data.total_text_px) : 16,
              footer_text_px: Number.isFinite(Number(json.data.footer_text_px)) ? Number(json.data.footer_text_px) : 11,
              qr_size_px: Number.isFinite(Number(json.data.qr_size_px)) ? Number(json.data.qr_size_px) : 150,
              feed_lines: Number.isFinite(Number(json.data.feed_lines))
                ? Math.max(0, Math.min(6, Math.floor(Number(json.data.feed_lines))))
                : 2,
              auto_print_receipt: Boolean(
                json.data.auto_print_receipt ?? json.data.auto_print ?? false,
              ),
              auto_print: Boolean(json.data.auto_print_receipt ?? json.data.auto_print ?? false),
            };
            console.log("RECEIPT FETCH TABLE:", json.sourceTable || "receipt_settings");
            console.log("DATABASE RESPONSE:", merged);
            cacheReceiptSettingsLocally(merged);
            return merged;
          }
        }
      } catch (apiErr) {
        console.warn("[receipt.service] API fetch route fallback to client query:", apiErr);
      }
    }

    // Method 2: Direct Client Fallback querying BOTH receipt_settings and outlets.settings.receipt
    //
    // Rilis 2.0.48: seluruh blok fallback di-cache 5 menit. Dulu fungsi ini
    // dipanggil ulang setiap `loadSnapshot` (yang dipicu event order/menu),
    // dan tiap panggilan menarik receipt_settings + outlets.settings penuh.
    const receiptFallbackKey = `receipt-settings:${allBizIds.join(",")}:${targetOutletId || "hq"}`;
    if (!options.forceRefresh) {
      const cachedFallback = readCache<ReceiptSettings | null>(receiptFallbackKey);
      if (cachedFallback) return cachedFallback;
    }
    // Always query with .in("business_id", allBizIds) so multi-business / membership setups never miss rows!
    let rsData: any = null;
    try {
      if (targetOutletId) {
        const { data: branchData } = await supabase
          .from("receipt_settings" as any)
          .select("*")
          .in("business_id", allBizIds)
          .eq("outlet_id", targetOutletId)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        const { data: hqData } = await supabase
          .from("receipt_settings" as any)
          .select("*")
          .in("business_id", allBizIds)
          .is("outlet_id", null)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (branchData && hqData) {
          const branchTime = (branchData as any).updated_at ? new Date((branchData as any).updated_at).getTime() : 0;
          const hqTime = (hqData as any).updated_at ? new Date((hqData as any).updated_at).getTime() : 0;
          // If HQ default was updated more recently than branch row, HQ default wins
          rsData = hqTime > branchTime ? hqData : branchData;
        } else {
          rsData = branchData || hqData;
        }
      } else {
        const { data: hqData } = await supabase
          .from("receipt_settings" as any)
          .select("*")
          .in("business_id", allBizIds)
          .is("outlet_id", null)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        rsData = hqData;
      }

      if (!rsData) {
        const { data: latestData } = await supabase
          .from("receipt_settings" as any)
          .select("*")
          .in("business_id", allBizIds)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (latestData) rsData = latestData;
      }
    } catch {
      // ignore
    }

    let outletSettings: any = posCtx.outletRow ? (posCtx.outletRow.settings as any)?.receipt || null : null;
    let outletAddress = posCtx.outletRow?.address || activeBus.address || null;
    let outletPhone = posCtx.outletRow?.phone || activeBus.phone || null;
    try {
      if (!outletSettings && targetOutletId) {
        const { data: outletData } = await supabase
          .from("outlets")
          .select("id, name, address, phone, settings")
          .eq("id", targetOutletId)
          .maybeSingle();
        if (outletData) {
          outletSettings = (outletData.settings as any)?.receipt || null;
          if (outletData.address) outletAddress = outletData.address;
          if (outletData.phone) outletPhone = outletData.phone;
        }
      } else if (!outletSettings && !targetOutletId) {
        const { data: outlets } = await supabase
          .from("outlets")
          .select("id, name, address, phone, settings")
          .in("business_id", allBizIds)
          .order("updated_at", { ascending: false })
          .limit(10);
        const withReceipt = (outlets || []).find((o: any) => Boolean((o?.settings as any)?.receipt));
        const chosenOutlet = withReceipt || outlets?.[0];
        if (chosenOutlet) {
          outletSettings = (chosenOutlet.settings as any)?.receipt || null;
          if (chosenOutlet.address) outletAddress = chosenOutlet.address;
          if (chosenOutlet.phone) outletPhone = chosenOutlet.phone;
        }
      }
    } catch {
      // ignore
    }

    // Jika sedang offline / gagal baca DB sehingga baik rsData maupun outletSettings kosong,
    // pertahankan cache non-default yang sudah ada di localStorage (jangan timpa dengan default basi!)
    if (!rsData && !outletSettings && typeof window !== "undefined") {
      const existingCached = getActiveReceiptSettings(targetBusinessId, targetOutletId);
      if (
        existingCached &&
        existingCached.updated_at &&
        new Date(existingCached.updated_at).getTime() > 0 &&
        (existingCached.business_id === targetBusinessId || existingCached.logo_url || existingCached.show_qr)
      ) {
        return existingCached;
      }
    }

    const rsTime = rsData?.updated_at ? new Date(rsData.updated_at).getTime() : 0;
    const outTime = outletSettings?.updated_at ? new Date(outletSettings.updated_at).getTime() : 0;

    const primary = rsTime >= outTime ? (rsData || outletSettings) : (outletSettings || rsData);
    const secondary = rsTime >= outTime ? outletSettings : rsData;
    const sourceTable = rsTime >= outTime && rsData ? "receipt_settings" : "outlets.settings";

    const merged: ReceiptSettings = {
      ...defaultSettings,
      ...(secondary || {}),
      ...(primary || {}),
      business_id: targetBusinessId,
      outlet_id: targetOutletId,
      business_name: activeBus.name || defaultSettings.business_name,
      store_name:
        primary?.store_name != null || secondary?.store_name != null
          ? (primary?.store_name ?? secondary?.store_name ?? "").trim()
          : activeBus.name || defaultSettings.store_name,
      address:
        primary?.address ?? secondary?.address ?? outletAddress ?? defaultSettings.address,
      phone:
        primary?.phone ?? secondary?.phone ?? outletPhone ?? defaultSettings.phone,
      show_business_name:
        (primary?.show_business_name ?? secondary?.show_business_name) !== false,
      show_logo: (primary?.show_logo ?? secondary?.show_logo) !== false,
      show_address: (primary?.show_address ?? secondary?.show_address) !== false,
      show_phone: (primary?.show_phone ?? secondary?.show_phone) !== false,
      show_cashier: (primary?.show_cashier ?? secondary?.show_cashier) !== false,
      show_queue: (primary?.show_queue ?? secondary?.show_queue) !== false,
      show_tax: (primary?.show_tax ?? secondary?.show_tax) !== false,
      show_discount: (primary?.show_discount ?? secondary?.show_discount) !== false,
      show_footer: (primary?.show_footer ?? secondary?.show_footer) !== false,
      paper_size:
        (primary?.paper_size || secondary?.paper_size) === "80mm" ? "80mm" : "58mm",
      font_size: ["sm", "md", "lg"].includes(primary?.font_size || secondary?.font_size)
        ? (primary?.font_size || secondary?.font_size)
        : "md",
      logo_size: ["sm", "md", "lg"].includes(primary?.logo_size || secondary?.logo_size)
        ? (primary?.logo_size || secondary?.logo_size)
        : "md",
      header_font_size: ["sm", "md"].includes(
        primary?.header_font_size || secondary?.header_font_size,
      )
        ? (primary?.header_font_size || secondary?.header_font_size)
        : "sm",
      body_font_size: ["sm", "md", "lg"].includes(
        primary?.body_font_size || secondary?.body_font_size,
      )
        ? (primary?.body_font_size || secondary?.body_font_size)
        : (primary?.font_size || secondary?.font_size || "md"),
      footer_font_size: ["sm", "md"].includes(
        primary?.footer_font_size || secondary?.footer_font_size,
      )
        ? (primary?.footer_font_size || secondary?.footer_font_size)
        : "sm",
      store_name_size: ["md", "lg"].includes(
        primary?.store_name_size || secondary?.store_name_size,
      )
        ? (primary?.store_name_size || secondary?.store_name_size)
        : "lg",
      show_qr: Boolean(primary?.show_qr ?? secondary?.show_qr),
      qr_url: typeof (primary?.qr_url ?? secondary?.qr_url) === "string"
        ? (primary?.qr_url ?? secondary?.qr_url).trim()
        : "",
      qr_label: typeof (primary?.qr_label ?? secondary?.qr_label) === "string"
        ? (primary?.qr_label ?? secondary?.qr_label).trim()
        : "",
      print_mode: normalizeReceiptPrintMode(primary?.print_mode || secondary?.print_mode),
      logo_shape: normalizeLogoShape(primary?.logo_shape ?? secondary?.logo_shape),
      logo_width_px: Number.isFinite(Number(primary?.logo_width_px ?? secondary?.logo_width_px))
        ? Number(primary?.logo_width_px ?? secondary?.logo_width_px)
        : ((primary?.paper_size || secondary?.paper_size) === "80mm" ? 200 : 150),
      store_name_px: Number.isFinite(Number(primary?.store_name_px ?? secondary?.store_name_px))
        ? Number(primary?.store_name_px ?? secondary?.store_name_px)
        : 20,
      header_info_px: Number.isFinite(Number(primary?.header_info_px ?? secondary?.header_info_px))
        ? Number(primary?.header_info_px ?? secondary?.header_info_px)
        : 12,
      meta_text_px: Number.isFinite(Number(primary?.meta_text_px ?? secondary?.meta_text_px))
        ? Number(primary?.meta_text_px ?? secondary?.meta_text_px)
        : 11,
      item_text_px: Number.isFinite(Number(primary?.item_text_px ?? secondary?.item_text_px))
        ? Number(primary?.item_text_px ?? secondary?.item_text_px)
        : 13,
      total_text_px: Number.isFinite(Number(primary?.total_text_px ?? secondary?.total_text_px))
        ? Number(primary?.total_text_px ?? secondary?.total_text_px)
        : 16,
      footer_text_px: Number.isFinite(Number(primary?.footer_text_px ?? secondary?.footer_text_px))
        ? Number(primary?.footer_text_px ?? secondary?.footer_text_px)
        : 11,
      qr_size_px: Number.isFinite(Number(primary?.qr_size_px ?? secondary?.qr_size_px))
        ? Number(primary?.qr_size_px ?? secondary?.qr_size_px)
        : 150,
      feed_lines: Number.isFinite(Number(primary?.feed_lines ?? secondary?.feed_lines))
        ? Math.max(0, Math.min(6, Math.floor(Number(primary?.feed_lines ?? secondary?.feed_lines))))
        : 2,
      auto_print_receipt: Boolean(
        primary?.auto_print_receipt ??
          secondary?.auto_print_receipt ??
          primary?.auto_print ??
          secondary?.auto_print ??
          (posCtx.outletRow?.settings as any)?.printer_settings?.auto_print_receipt ??
          false,
      ),
      auto_print: Boolean(
        primary?.auto_print_receipt ??
          secondary?.auto_print_receipt ??
          primary?.auto_print ??
          secondary?.auto_print ??
          (posCtx.outletRow?.settings as any)?.printer_settings?.auto_print_receipt ??
          false,
      ),
      updated_at: primary?.updated_at || secondary?.updated_at || new Date().toISOString(),
    };

    // Simpan hasil ke cache in-memory 5 menit: `getReceiptSettings` dipanggil
    // ulang setiap snapshot refresh / cetak struk, dan tanpa cache tiap
    // panggilan menarik receipt_settings + outlets.settings penuh.
    writeCache(receiptFallbackKey, merged, 5 * 60 * 1000);
    cacheReceiptSettingsLocally(merged);
    if (targetOutletId) {
      // Simpan juga di key HQ bisnis induk bila belum ada agar fallback bisnis selalu sinkron
      try {
        cacheReceiptSettingsLocally({ ...merged, outlet_id: targetOutletId });
      } catch {}
    }
    return merged;
  } catch (err) {
    console.error("[receipt.service] getReceiptSettings error:", err);
    throw err;
  }
}

const activeReceiptSettingsInflight = new Map<string, Promise<ReceiptSettings>>();

/** Bound a receipt-settings refresh to `RECEIPT_SETTINGS_ACTIVE_TIMEOUT_MS`, falling back to cache. */
function boundReceiptSettingsRefresh(
  work: Promise<ReceiptSettings>,
  fallback: ReceiptSettings,
  onTimeout?: () => void,
): Promise<ReceiptSettings> {
  return new Promise<ReceiptSettings>((resolve) => {
    let settled = false;
    const finish = (value: ReceiptSettings) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      console.warn(
        `[receipt.service] loadActiveReceiptSettings timeout ${RECEIPT_SETTINGS_ACTIVE_TIMEOUT_MS}ms — memakai cache lokal`,
      );
      onTimeout?.();
      finish(fallback);
    }, RECEIPT_SETTINGS_ACTIVE_TIMEOUT_MS);

    work.then(
      (settings) => finish(settings),
      (err) => {
        console.warn("[receipt.service] loadActiveReceiptSettings gagal — memakai cache lokal:", err);
        finish(fallback);
      },
    );
  });
}

/**
 * Load Active Receipt Settings from Supabase and sync to localStorage cache & printer settings.
 *
 * v2.0.120: NEVER blocks longer than RECEIPT_SETTINGS_ACTIVE_TIMEOUT_MS. Offline returns the
 * local cache immediately; a slow/hung network resolves with the cache while the request keeps
 * running in the background to refresh the cache for the next render.
 */
export async function loadActiveReceiptSettings(
  businessId?: string,
  outletId?: string | null,
): Promise<ReceiptSettings> {
  const key = `${businessId || "auto"}:${outletId ?? "hq"}`;
  const cached = getActiveReceiptSettings(businessId, outletId);

  // Offline: serve the local cache immediately — never wait on the network.
  if (isBrowserOffline()) {
    return cached;
  }

  // Any caller sharing an in-flight refresh still gets the bounded promise.
  const existing = activeReceiptSettingsInflight.get(key);
  if (existing) return existing;

  const work = (async () => {
    const settings = await getReceiptSettings(businessId, outletId, { forceRefresh: true });
    cacheReceiptSettingsLocally(settings);
    return settings;
  })();

  const bounded = boundReceiptSettingsRefresh(work, cached, () => {
    if (activeReceiptSettingsInflight.get(key) === bounded) {
      activeReceiptSettingsInflight.delete(key);
    }
  });
  activeReceiptSettingsInflight.set(key, bounded);

  try {
    return await bounded;
  } finally {
    if (activeReceiptSettingsInflight.get(key) === bounded) {
      activeReceiptSettingsInflight.delete(key);
    }
  }
}

/**
 * Update Receipt Settings for a business or specific outlet
 * Filters strictly by business_id. In HQ Default mode, overwrites all branch rows in
 * receipt_settings and outlets.settings.receipt.
 */
export async function updateReceiptSettings(
  payload: Partial<ReceiptSettingsInput>,
): Promise<ReceiptSettings> {
  try {
    // v2.0.120: setiap langkah jaringan dibatasi RECEIPT_SAVE_STEP_TIMEOUT_MS agar
    // tombol "Simpan Pengaturan" tidak pernah tertahan di "Menyimpan...".
    let activeBus: Awaited<ReturnType<typeof resolveActiveBusinessId>>;
    try {
      activeBus = await withTimeout(
        resolveActiveBusinessId(payload.business_id),
        RECEIPT_SAVE_STEP_TIMEOUT_MS,
        "Memuat data bisnis",
      );
    } catch (busErr) {
      console.warn(
        "[receipt.service] resolveActiveBusinessId timeout/gagal — memakai business_id lokal:",
        busErr,
      );
      const fallbackBizId =
        typeof payload.business_id === "string" && payload.business_id.trim()
          ? payload.business_id.trim()
          : typeof window !== "undefined"
            ? localStorage.getItem("kebabschoicepos_active_business_id") || "default"
            : "default";
      activeBus = {
        id: fallbackBizId,
        allIds: [fallbackBizId],
        name: "",
        logo: null,
        address: null,
        phone: null,
      };
    }
    const targetBusinessId = activeBus.id;
    const allBizIds = activeBus.allIds;
    const rawOutletId = payload.outlet_id;
    const isHqMode =
      !rawOutletId ||
      rawOutletId === "all" ||
      rawOutletId === "hq" ||
      String(rawOutletId).trim() === "" ||
      String(rawOutletId).trim().toLowerCase() === "null";
    const targetOutletId = isHqMode ? null : String(rawOutletId).trim();

    const resolvedPhone =
      typeof payload.phone === "string" ? payload.phone.trim() : (activeBus.phone || null);
    const resolvedAddress =
      typeof payload.address === "string" ? payload.address.trim() : (activeBus.address || null);
    const cleanPayload = {
      store_name:
        typeof payload.store_name === "string"
          ? payload.store_name.trim()
          : activeBus.name || "",
      receipt_header: typeof payload.receipt_header === "string" ? payload.receipt_header.trim() : "",
      receipt_footer: typeof payload.receipt_footer === "string" ? payload.receipt_footer.trim() : "",
      logo_url: payload.logo_url ?? null,
      show_business_name: payload.show_business_name !== false,
      show_logo: payload.show_logo !== false,
      show_address: payload.show_address !== false,
      show_phone: payload.show_phone !== false,
      show_cashier: payload.show_cashier !== false,
      show_queue: payload.show_queue !== false,
      show_tax: payload.show_tax !== false,
      show_discount: payload.show_discount !== false,
      show_footer: payload.show_footer !== false,
      paper_size: payload.paper_size === "80mm" ? "80mm" : "58mm",
      font_size: payload.font_size || "md",
      logo_size: payload.logo_size || "md",
      header_font_size: payload.header_font_size || "sm",
      body_font_size: payload.body_font_size || "md",
      footer_font_size: payload.footer_font_size || "sm",
      store_name_size: payload.store_name_size || "lg",
      show_qr: Boolean(payload.show_qr),
      qr_url: typeof payload.qr_url === "string" ? payload.qr_url.trim() : "",
      qr_label: typeof payload.qr_label === "string" ? payload.qr_label.trim() : "",
      print_mode: normalizeReceiptPrintMode(payload.print_mode) as ReceiptPrintMode,
      thermal_print_style: (payload.thermal_print_style === "fast" ? "fast" : "modern") as
        | "modern"
        | "fast",
      thermal_font_weight: (payload.thermal_font_weight === "normal" ? "normal" : "bold") as
        | "bold"
        | "normal",
      thermal_font_scale: Number.isFinite(Number(payload.thermal_font_scale)) ? Math.max(80, Math.min(140, Math.round(Number(payload.thermal_font_scale) / 5) * 5)) : 100,
      logo_shape: normalizeLogoShape(payload.logo_shape),
      logo_width_px: Number.isFinite(Number(payload.logo_width_px))
        ? Math.round(Number(payload.logo_width_px))
        : (payload.paper_size === "80mm" ? 200 : 150),
      store_name_px: Number.isFinite(Number(payload.store_name_px))
        ? Math.round(Number(payload.store_name_px))
        : 20,
      header_info_px: Number.isFinite(Number(payload.header_info_px))
        ? Math.round(Number(payload.header_info_px))
        : 12,
      meta_text_px: Number.isFinite(Number(payload.meta_text_px))
        ? Math.round(Number(payload.meta_text_px))
        : 11,
      item_text_px: Number.isFinite(Number(payload.item_text_px))
        ? Math.round(Number(payload.item_text_px))
        : 13,
      total_text_px: Number.isFinite(Number(payload.total_text_px))
        ? Math.round(Number(payload.total_text_px))
        : 16,
      footer_text_px: Number.isFinite(Number(payload.footer_text_px))
        ? Math.round(Number(payload.footer_text_px))
        : 11,
      qr_size_px: Number.isFinite(Number(payload.qr_size_px))
        ? Math.round(Number(payload.qr_size_px))
        : 150,
      feed_lines: Number.isFinite(Number(payload.feed_lines))
        ? Math.max(0, Math.min(6, Math.floor(Number(payload.feed_lines))))
        : 2,
      updated_at: new Date().toISOString(),
    };
    const resolvedAutoPrint = Boolean(payload.auto_print_receipt ?? payload.auto_print ?? false);
    const cleanJsonPayload = {
      ...cleanPayload,
      phone: resolvedPhone,
      address: resolvedAddress,
      auto_print_receipt: resolvedAutoPrint,
      auto_print: resolvedAutoPrint,
    };

    console.log("RECEIPT SAVE PAYLOAD:", cleanJsonPayload);

    // Method 1: Save via authenticated server API route
    let apiSavedToTable = false;
    let clientSavedToTable = false;
    let lastApiError: string | null = null;
    let lastClientError: string | null = null;
    try {
      const { data: sessionData } = await withTimeout(
        Promise.resolve(supabase.auth.getSession()),
        RECEIPT_SAVE_STEP_TIMEOUT_MS,
        "Membaca sesi login",
      );
      const token = sessionData?.session?.access_token;

      if (token) {
        const res = await fetchWithTimeout(
          resolveApiUrl("/api/receipt-settings"),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              business_id: targetBusinessId,
              outlet_id: targetOutletId,
              ...cleanJsonPayload,
            }),
          },
          RECEIPT_SAVE_STEP_TIMEOUT_MS,
          "Menyimpan pengaturan struk ke server",
        );
        const responseJson = isJsonResponse(res)
          ? await withTimeout(
              tryParseApiJson(res),
              RECEIPT_SAVE_STEP_TIMEOUT_MS,
              "Membaca respons server",
            ).catch(() => null)
          : null;
        apiSavedToTable =
          res.ok &&
          responseJson?.success === true &&
          responseJson?.savedToTable === true;
        if (!apiSavedToTable) {
          lastApiError =
            typeof responseJson?.error === "string"
              ? responseJson.error
              : `HTTP ${res.status}`;
          console.warn("[receipt.service] API save route status:", res.status, lastApiError);
        }
      }
    } catch (apiErr) {
      lastApiError = apiErr instanceof Error ? apiErr.message : String(apiErr);
      console.warn("[receipt.service] API save route fallback to client query:", apiErr);
    }

    // Method 1b: Direct client persistence to `receipt_settings` table
    const findExistingClientRow = async (targetRowOutletId: string | null) => {
      let query = supabase
        .from("receipt_settings" as any)
        .select("id")
        .eq("business_id", targetBusinessId);

      if (targetRowOutletId === null) {
        query = query.is("outlet_id", null);
      } else {
        query = query.eq("outlet_id", targetRowOutletId);
      }

      const { data: rows, error: lookupErr } = (await withTimeout(
        Promise.resolve(query.order("updated_at", { ascending: false }).limit(1)),
        RECEIPT_SAVE_STEP_TIMEOUT_MS,
        "Membaca konfigurasi struk",
      )) as {
        data: any[] | null;
        error: any;
      };
      if (lookupErr) throw new Error(`Gagal membaca konfigurasi struk: ${lookupErr.message}`);
      return rows?.[0] || null;
    };

    const updateClientReceiptRow = async (rowId: string, targetRowOutletId: string | null) => {
      const { error: updateErr } = await withTimeout(
        Promise.resolve(
          supabase
            .from("receipt_settings" as any)
            .update({ ...cleanPayload, outlet_id: targetRowOutletId })
            .eq("id", rowId),
        ),
        RECEIPT_SAVE_STEP_TIMEOUT_MS,
        "Memperbarui receipt_settings",
      );

      if (updateErr) {
        console.warn("[receipt.service] Update error, retrying without feed_lines / base fallback:", updateErr);
        const { feed_lines, ...withoutFeed } = cleanPayload;
        const { error: retryErr } = await withTimeout(
          Promise.resolve(
            supabase
              .from("receipt_settings" as any)
              .update({ ...withoutFeed, outlet_id: targetRowOutletId })
              .eq("id", rowId),
          ),
          RECEIPT_SAVE_STEP_TIMEOUT_MS,
          "Memperbarui receipt_settings (fallback)",
        );

        if (retryErr) {
          throw new Error(`Gagal menyimpan pengaturan struk lengkap: ${retryErr.message}`);
        }
      }
    };

    const persistClientReceiptSettings = async (targetRowOutletId: string | null) => {
      const existingRow = await findExistingClientRow(targetRowOutletId);

      if (existingRow?.id) {
        await updateClientReceiptRow(existingRow.id, targetRowOutletId);
      } else {
        const { error: insertErr } = await withTimeout(
          Promise.resolve(
            supabase
              .from("receipt_settings" as any)
              .insert({
                business_id: targetBusinessId,
                outlet_id: targetRowOutletId,
                ...cleanPayload,
              }),
          ),
          RECEIPT_SAVE_STEP_TIMEOUT_MS,
          "Menyimpan receipt_settings",
        );

        if (insertErr) {
          if (insertErr.code === "23505") {
            const racedRow = await findExistingClientRow(targetRowOutletId);
            if (racedRow?.id) {
              await updateClientReceiptRow(racedRow.id, targetRowOutletId);
              return;
            }
          }
          console.warn("[receipt.service] Insert error, retrying without feed_lines / base fallback:", insertErr);
          const { feed_lines, ...withoutFeed } = cleanPayload;
          const { error: retryInsertErr } = await withTimeout(
            Promise.resolve(
              supabase
                .from("receipt_settings" as any)
                .insert({
                  business_id: targetBusinessId,
                  outlet_id: targetRowOutletId,
                  ...withoutFeed,
                }),
            ),
            RECEIPT_SAVE_STEP_TIMEOUT_MS,
            "Menyimpan receipt_settings (fallback)",
          );

          if (retryInsertErr) {
            throw new Error(
              `Gagal menyimpan pengaturan struk lengkap: ${retryInsertErr.message}`,
            );
          }
        }
      }
    };

    if (isHqMode) {
      // 1. Upsert HQ row (outlet_id IS NULL)
      try {
        await persistClientReceiptSettings(null);
        clientSavedToTable = true;
      } catch (err) {
        lastClientError = err instanceof Error ? err.message : String(err);
        console.warn("[receipt.service] Failed to persist HQ row:", err);
      }

      // 2. Overwrite all branch rows in receipt_settings across all associated businesses
      try {
        const { error: updateBranchErr } = await withTimeout(
          Promise.resolve(
            supabase
              .from("receipt_settings" as any)
              .update(cleanPayload)
              .in("business_id", allBizIds),
          ),
          RECEIPT_SAVE_STEP_TIMEOUT_MS,
          "Menyimpan pengaturan struk cabang",
        );

        if (updateBranchErr) {
          console.warn("[receipt.service] Update branches error, retrying without feed_lines / base fallback:", updateBranchErr);
          const { feed_lines, ...withoutFeed } = cleanPayload;
          const { error: retryBranchErr } = await withTimeout(
            Promise.resolve(
              supabase
                .from("receipt_settings" as any)
                .update(withoutFeed)
                .in("business_id", allBizIds),
            ),
            RECEIPT_SAVE_STEP_TIMEOUT_MS,
            "Menyimpan pengaturan struk cabang (fallback)",
          );

          if (retryBranchErr) {
            const baseCols = {
              store_name: cleanPayload.store_name,
              receipt_header: cleanPayload.receipt_header,
              receipt_footer: cleanPayload.receipt_footer,
              logo_url: cleanPayload.logo_url,
              show_business_name: cleanPayload.show_business_name,
              show_logo: cleanPayload.show_logo,
              show_address: cleanPayload.show_address,
              show_phone: cleanPayload.show_phone,
              show_cashier: cleanPayload.show_cashier,
              show_queue: cleanPayload.show_queue,
              show_tax: cleanPayload.show_tax,
              show_discount: cleanPayload.show_discount,
              show_footer: cleanPayload.show_footer,
              paper_size: cleanPayload.paper_size,
              font_size: cleanPayload.font_size,
              updated_at: cleanPayload.updated_at,
            };
            await withTimeout(
              Promise.resolve(
                supabase
                  .from("receipt_settings" as any)
                  .update(baseCols)
                  .in("business_id", allBizIds),
              ),
              RECEIPT_SAVE_STEP_TIMEOUT_MS,
              "Menyimpan pengaturan struk cabang (dasar)",
            );
          }
        }
      } catch (err) {
        console.warn("[receipt.service] Failed to overwrite branch rows in receipt_settings:", err);
      }

      // 3. Overwrite outlets.settings.receipt on ALL outlets across all associated businesses
      try {
        const { data: outlets } = await withTimeout(
          Promise.resolve(
            supabase
              .from("outlets")
              .select("id, settings")
              .in("business_id", allBizIds),
          ),
          RECEIPT_SAVE_STEP_TIMEOUT_MS,
          "Memuat daftar outlet",
        );

        if (outlets && outlets.length > 0) {
          for (const o of outlets) {
            const existingSettings = (o.settings as any) || {};
              await withTimeout(
                Promise.resolve(
                  supabase
                    .from("outlets")
                    .update({
                      settings: {
                        ...existingSettings,
                        receipt: cleanJsonPayload,
                        printer_settings: {
                          ...(existingSettings?.printer_settings || {}),
                          storeName: cleanPayload.store_name,
                          branchAddress: cleanJsonPayload.address || "",
                          footerMessage: cleanPayload.receipt_footer,
                          paperSize: cleanPayload.paper_size || "58mm",
                          auto_print_receipt: resolvedAutoPrint,
                          autoPrint: resolvedAutoPrint,
                        },
                      },
                      address: cleanJsonPayload.address || existingSettings?.address,
                      phone: cleanJsonPayload.phone || existingSettings?.phone,
                    })
                    .eq("id", o.id),
                ),
                RECEIPT_SAVE_STEP_TIMEOUT_MS,
                "Memperbarui outlet",
              );
          }
        }
      } catch (outletErr) {
        console.warn("[receipt.service] Failed to overwrite all outlets.settings.receipt:", outletErr);
      }
    } else {
      // Branch-specific mode
      try {
        await persistClientReceiptSettings(targetOutletId);
        clientSavedToTable = true;
      } catch (err) {
        lastClientError = err instanceof Error ? err.message : String(err);
        console.warn("[receipt.service] Failed to persist branch row:", err);
      }

      try {
        const { data: curOutlet } = await withTimeout(
          Promise.resolve(
            supabase
              .from("outlets")
              .select("settings")
              .eq("id", targetOutletId as string)
              .eq("business_id", targetBusinessId)
              .maybeSingle(),
          ),
          RECEIPT_SAVE_STEP_TIMEOUT_MS,
          "Memuat outlet cabang",
        );

        const existingSettings = (curOutlet?.settings as any) || {};
        await withTimeout(
          Promise.resolve(
            supabase
              .from("outlets")
              .update({
                settings: {
                  ...existingSettings,
                  receipt: cleanJsonPayload,
                  printer_settings: {
                    ...(existingSettings?.printer_settings || {}),
                    storeName: cleanPayload.store_name,
                    branchAddress: cleanJsonPayload.address || "",
                    footerMessage: cleanPayload.receipt_footer,
                    paperSize: cleanPayload.paper_size || "58mm",
                    auto_print_receipt: resolvedAutoPrint,
                    autoPrint: resolvedAutoPrint,
                  },
                },
                address: cleanJsonPayload.address || existingSettings?.address,
                phone: cleanJsonPayload.phone || existingSettings?.phone,
              })
              .eq("id", targetOutletId as string)
              .eq("business_id", targetBusinessId),
          ),
          RECEIPT_SAVE_STEP_TIMEOUT_MS,
          "Memperbarui outlet cabang",
        );
      } catch (outletErr) {
        console.warn("[receipt.service] Failed to update outlet:", outletErr);
      }
    }

    if (!apiSavedToTable && !clientSavedToTable) {
      const detail = lastClientError || lastApiError;
      throw new Error(
        detail
          ? `Pengaturan struk tidak tersimpan ke database: ${detail}`
          : "Pengaturan struk tidak tersimpan ke database. Periksa koneksi, migrasi database, dan izin akun.",
      );
    }

    console.log("DATABASE RESPONSE:", "SUCCESS", cleanJsonPayload);

    const saved: ReceiptSettings = {
      ...cleanJsonPayload,
      print_mode: cleanPayload.print_mode as ReceiptPrintMode,
      thermal_print_style: cleanPayload.thermal_print_style,
      thermal_font_weight: cleanPayload.thermal_font_weight,
      thermal_font_scale: cleanPayload.thermal_font_scale,
      paper_size: cleanPayload.paper_size as "58mm" | "80mm",
      business_id: targetBusinessId,
      outlet_id: targetOutletId,
      business_name: activeBus.name,
      address: cleanJsonPayload.address || undefined,
      phone: cleanJsonPayload.phone || undefined,
    };
    // Setting struk disimpan → cache in-memory `getReceiptSettings` dibuang agar
    // pembacaan berikutnya mengambil nilai baru, bukan nilai 5 menit lalu.
    invalidateCache("receipt-settings:");
    cacheReceiptSettingsLocally(saved);
    return saved;
  } catch (err) {
    console.error("[receipt.service] updateReceiptSettings error:", err);
    throw err;
  }
}

/**
 * Upload Receipt Logo to Supabase Storage
 * Target path structure: business-assets/{business_id}/receipts/{filename}
 */
export async function uploadReceiptLogo(file: File, businessId?: string): Promise<string> {
  const activeBus = await resolveActiveBusinessId(businessId);
  const targetBusinessId = activeBus.id;

  const validTypes = ["image/jpeg", "image/png", "image/webp", "image/svg+xml"];
  if (!validTypes.includes(file.type)) {
    throw new Error("Format file tidak didukung. Harap gunakan format PNG, JPG, WEBP, atau SVG.");
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Ukuran file logo struk maksimal 5MB.");
  }

  const { data: authData } = await supabase.auth.getUser();
  const userId = authData?.user?.id || "anonymous";

  const rawExt = file.name.split(".").pop() || "png";
  const fileExt = rawExt.toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
  const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${fileExt}`;
  const filePath = `${targetBusinessId}/receipts/${fileName}`;

  console.log("UPLOAD LOGO START:");
  console.log("UPLOAD PATH:", filePath);
  console.log("BUCKET:", "business-assets");
  console.log("USER ID:", userId);
  console.log("BUSINESS ID:", targetBusinessId);

  // Method 1: Authenticated API endpoint via server admin (bypasses storage RLS safely)
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;

    if (token) {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("businessId", targetBusinessId);
      formData.append("folder", "receipts");

      const res = await fetch(resolveApiUrl("/api/upload-logo"), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const json = await tryParseApiJson(res);
      if (res.ok && json?.publicUrl) {
        console.log("STORAGE RESPONSE: SUCCESS", json.publicUrl);
        return json.publicUrl;
      } else {
        console.warn(
          "[uploadReceiptLogo] API route returned error, falling back to direct storage client:",
          json || res.status,
        );
      }
    }
  } catch (apiErr) {
    console.warn(
      "[uploadReceiptLogo] API route request failed, falling back to direct client storage:",
      apiErr,
    );
  }

  // Method 2: Direct Supabase Storage client
  const { error: uploadError } = await supabase.storage
    .from("business-assets")
    .upload(filePath, file, {
      contentType: file.type || "image/png",
      cacheControl: "3600",
      upsert: true,
    });

  if (uploadError) {
    console.error("STORAGE RESPONSE: ERROR", uploadError);
    throw new Error(`Gagal mengunggah logo struk: ${uploadError.message}`);
  }

  const { data: publicUrlData } = supabase.storage.from("business-assets").getPublicUrl(filePath);

  console.log("STORAGE RESPONSE: SUCCESS", publicUrlData.publicUrl);
  return publicUrlData.publicUrl;
}
