import { supabase } from "@/integrations/supabase/client";
import { QRIS_FALLBACK_POLL_INTERVAL_MS } from "@/lib/egress-budget";
import {
  QRIS_API_TIMEOUT_MS,
  buildOfflineQrisResponse,
  clearOutletQrisMerchantSnapshot,
  getQrisMerchantSnapshot,
  isQrisOffline,
  saveQrisMerchantSnapshot,
  type QrisMerchantSnapshot,
} from "@/lib/qris-offline-cache";
import {
  formatOutletQrisDisabledMessage,
  formatOutletQrisNotConfiguredMessage,
  outletQrisConfigToPaySettings,
  readOutletQrisCache,
  removeOutletQrisCache,
  resolveOutletQris,
  saveOutletQrisCache,
} from "@/lib/outlet-qris";
import {
  assertQrisLedgerWritten,
  buildQrisInsertPayload,
  buildQrisSettlementUpdate,
  isUnknownColumnError,
  readQrisPaymentTime,
} from "@/lib/qris-schema";
import {
  applyQrisConversionMode,
  computeCrc16Ccitt,
  convertStaticQrisToDynamic,
  convertStaticQrisWithAmount,
  formatTLV,
  isTemporaryDynamicQrisPayload,
  normalizeQrisConversionMode,
  normalizeQrisPayload,
  validateQrisPayload,
  type QrisConversionMode,
} from "@/lib/qris-emv";

// EMVCo helpers live in a dependency-free module (shared by POS UI + integration tests).
export {
  applyQrisConversionMode,
  computeCrc16Ccitt,
  convertStaticQrisToDynamic,
  convertStaticQrisWithAmount,
  formatTLV,
  isTemporaryDynamicQrisPayload,
  normalizeQrisConversionMode,
  normalizeQrisPayload,
  validateQrisPayload,
  verifyQrisCrc,
  parseEmvTlv,
  type QrisConversionMode,
} from "@/lib/qris-emv";

export interface QrisTransaction {
  id?: string;
  business_id: string;
  outlet_id?: string | null;
  order_id?: string | null;
  order_number: string;
  external_reference_id: string;
  amount: number;
  qris_payload: string;
  status: "PENDING" | "PAID" | "EXPIRED" | "FAILED";
  customer_name?: string | null;
  payment_time?: string | null;
  settlement_reference?: string | null;
  metadata?: any;
  created_at?: string;
  updated_at?: string;
}

export interface QrisTransactionResponse {
  external_reference_id: string;
  qris_payload: string;
  amount: number;
  order_number: string;
  status: "PENDING" | "PAID" | "EXPIRED" | "FAILED";
  expires_at: string;
  merchant_name: string;
  qr_svg?: string;
  /** "static" = QRIS Statis Resmi Toko (konfirmasi kasir), "dynamic" = payload per transaksi */
  mode?: "dynamic" | "static";
  /** Tampilan gambar QRIS statis milik toko (jika diunggah Owner) */
  qr_image_url?: string;
  /**
   * true = payload statis toko sudah disisipi tag 54 nominal + CRC16 baru
   * (`dynamic_010212` atau `static_with_amount`), sehingga nominal langsung terisi saat di-scan.
   */
  auto_amount?: boolean;
  /** Mode konversi QRIS toko (`dynamic_010212` | `static_with_amount` | `static_raw`) */
  conversion_mode?: QrisConversionMode;
  /** NMID merchant aktif (bila dikonfigurasi) */
  nmid?: string;
  /** ID & nama outlet sumber konfigurasi QRIS */
  outlet_id?: string | null;
  outlet_name?: string;
}

/**
 * Thrown when QRIS cannot be generated because the merchant has no valid
 * official configuration (no real NMID and no official static QRIS).
 */
export class QrisConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QrisConfigurationError";
  }
}

export interface StaticQrisSettings {
  payload: string;
  imageUrl: string;
  merchantName: string;
  conversionMode: QrisConversionMode;
}

function isProductionRuntime(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.NODE_ENV === "production") return true;
  } catch {
    /* ignore */
  }
  try {
    if (import.meta.env?.PROD === true) return true;
  } catch {
    /* ignore */
  }
  return false;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuidLike(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** Sample/placeholder NMIDs shipped by older builds — never treated as real configuration. */
const PLACEHOLDER_NMIDS = new Set(["ID1020023456789", "ID1020304050607"]);

/**
 * Returns a valid merchant NMID, or null when nothing valid is configured.
 * Never substitutes a fabricated NMID.
 */
export function normalizeNmid(value: unknown): string | null {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return null;
  if (PLACEHOLDER_NMIDS.has(raw)) return null;
  if (!/^[A-Z0-9]{6,32}$/.test(raw)) return null;
  return raw;
}

/**
 * Resolve payment/QRIS settings strictly for one outlet row.
 * Prioritizes `outlets.settings.qris`; falls back to legacy fields on the SAME outlet row.
 */
function resolveOutletPaySettings(
  settings: any,
  outletId?: string | null,
  outletName?: string | null,
): any | null {
  if (!settings || typeof settings !== "object") return null;
  const resolved = resolveOutletQris({
    outletId: outletId || null,
    outletName: outletName || null,
    settings,
  });
  const basePay =
    settings.payment_settings && typeof settings.payment_settings === "object"
      ? settings.payment_settings
      : {};
  const mappedQris = outletQrisConfigToPaySettings(resolved.config, resolved.status);

  if (resolved.status === "disabled") {
    return {
      ...basePay,
      qrisEnabled: false,
      __qrisResolutionStatus: "disabled",
      __qrisOutletName: resolved.outletName,
      __qrisWarning: resolved.warningMessage,
    };
  }
  if (resolved.status === "configured" && mappedQris) {
    return {
      ...basePay,
      ...mappedQris,
      __qrisResolutionStatus: "configured",
      __qrisOutletName: resolved.outletName,
      __qrisSource: resolved.source,
    };
  }
  return {
    ...basePay,
    qrisNmid: "",
    qris_nmid: "",
    nmid: "",
    qrisMerchantName: "",
    qrisStaticImageUrl: "",
    qris_static_image_url: "",
    staticQrisImageUrl: "",
    qrisStaticPayload: "",
    qris_static_payload: "",
    __qrisResolutionStatus: "not_configured",
    __qrisOutletName: resolved.outletName,
    __qrisWarning: resolved.warningMessage,
  };
}

/**
 * Bounds any QRIS server read to `QRIS_API_TIMEOUT_MS` (2000 ms). When the server is slow
 * or offline, the caller receives the local snapshot fallback and the QRIS is generated
 * 100% on-device instead of making the cashier wait.
 */
function withQrisTimeout<T>(promise: Promise<T>, fallback: T, label: string): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => {
      console.warn(`[QRIS] ${label} timeout ${QRIS_API_TIMEOUT_MS}ms; memakai konfigurasi QRIS lokal`);
      finish(fallback);
    }, QRIS_API_TIMEOUT_MS);
    Promise.resolve(promise).then(
      (value) => finish(value === undefined || value === null ? fallback : value),
      (err) => {
        console.warn(`[QRIS] ${label} gagal; memakai konfigurasi QRIS lokal:`, err);
        finish(fallback);
      },
    );
  });
}

/** Convert the cached merchant snapshot into the legacy outlet payment_settings shape. */
function snapshotToPaymentSettings(snapshot: QrisMerchantSnapshot | null): any | null {
  if (!snapshot) return null;
  const merged: Record<string, any> = {};
  if (snapshot.nmid) {
    merged.qrisNmid = snapshot.nmid;
    merged.qris_nmid = snapshot.nmid;
    merged.nmid = snapshot.nmid;
  }
  if (snapshot.staticPayload) {
    merged.qrisStaticPayload = snapshot.staticPayload;
    merged.qris_static_payload = snapshot.staticPayload;
  }
  if (snapshot.staticImageUrl) {
    merged.qrisStaticImageUrl = snapshot.staticImageUrl;
    merged.qris_static_image_url = snapshot.staticImageUrl;
  }
  merged.qris_conversion_mode = snapshot.conversionMode;
  merged.qrisConversionMode = snapshot.conversionMode;
  merged.qrisMerchantName = snapshot.merchantName;
  return merged;
}

async function loadOutletPaymentSettingsFromDb(
  outletId?: string | null,
  _businessId?: string | null,
): Promise<{
  found: boolean;
  outletName: string;
  settings: any | null;
}> {
  const cleanOutletId =
    outletId && outletId !== "all" && outletId !== "default" ? String(outletId).trim() : "";
  if (!cleanOutletId) {
    return { found: false, outletName: "", settings: null };
  }
  try {
    const { data } = await (supabase.from("outlets" as any) as any)
      .select("id, name, settings")
      .eq("id", cleanOutletId)
      .maybeSingle();
    if (!data) {
      return { found: false, outletName: "", settings: null };
    }
    const outletName = String(data.name || "").trim();
    return {
      found: true,
      outletName,
      settings: resolveOutletPaySettings(data.settings, cleanOutletId, outletName),
    };
  } catch (err) {
    console.warn("[QRIS] Gagal membaca payment_settings outlet:", err);
    return { found: false, outletName: "", settings: null };
  }
}

function readCachedOutletPaySettings(
  outletId?: string | null,
  businessId?: string | null,
): any | null {
  const cleanOutletId =
    outletId && outletId !== "all" && outletId !== "default" ? String(outletId).trim() : "";
  if (cleanOutletId) {
    const cachedCfg = readOutletQrisCache(cleanOutletId);
    if (cachedCfg) {
      const status = cachedCfg.enabled ? "configured" : "disabled";
      return outletQrisConfigToPaySettings(cachedCfg, status);
    }
  }
  return snapshotToPaymentSettings(getQrisMerchantSnapshot(outletId, businessId));
}

async function loadOutletPaymentSettings(
  outletId?: string | null,
  businessId?: string | null,
): Promise<{ fromDb: boolean; settings: any | null }> {
  // Offline: never touch the network; serve ONLY the active outlet's cached snapshot.
  if (isQrisOffline()) {
    return { fromDb: false, settings: readCachedOutletPaySettings(outletId, businessId) };
  }
  const dbRes = await withQrisTimeout(
    loadOutletPaymentSettingsFromDb(outletId, businessId),
    { found: false, outletName: "", settings: null },
    "Baca pengaturan QRIS outlet",
  );
  if (dbRes.found) {
    return { fromDb: true, settings: dbRes.settings };
  }
  // Server slow / failed -> cached snapshot strictly for THIS outlet.
  return { fromDb: false, settings: readCachedOutletPaySettings(outletId, businessId) };
}

export function extractStaticQris(cfg: any): StaticQrisSettings | null {
  if (!cfg) return null;
  if (cfg.qrisStaticEnabled === false) return null;
  const payload = normalizeQrisPayload(
    cfg.qrisStaticPayload ||
      cfg.staticQrisPayload ||
      cfg.static_qris_payload ||
      cfg.qris_static_payload ||
      "",
  );
  const imageUrl = String(
    cfg.qrisStaticImageUrl ||
      cfg.staticQrisImageUrl ||
      cfg.static_qris_image_url ||
      cfg.qris_static_image_url ||
      cfg.qrisImageUrl ||
      cfg.qris_image_url ||
      "",
  ).trim();
  if (!payload && !imageUrl) return null;
  if (String(cfg.qrisMode || cfg.qris_mode || "").toLowerCase() === "nmid_only") return null;
  const conversionMode = normalizeQrisConversionMode(
    cfg.qris_conversion_mode || cfg.qrisConversionMode,
    "static_with_amount",
  );
  return {
    payload,
    imageUrl,
    merchantName: String(cfg.qrisMerchantName || cfg.merchantName || "").trim(),
    conversionMode,
  };
}

/** Device-level payment settings saved from the outlet payment settings screen. */
function loadLocalPaymentSettings(): any | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem("kebabschoicepos_payment_settings");
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.warn("[QRIS] Gagal membaca payment settings lokal:", err);
    return null;
  }
}

/**
 * Resolves the merchant's OFFICIAL static QRIS strictly for the given `outletId`.
 * Returns null when that outlet has not configured one — never falls back to another branch
 * or global `kebabschoicepos_payment_settings`.
 */
export async function loadStaticQrisSettings(
  outletId?: string | null,
): Promise<StaticQrisSettings | null> {
  const { settings } = await loadOutletPaymentSettings(outletId);
  if (settings?.__qrisResolutionStatus === "disabled" || settings?.qrisEnabled === false) {
    return null;
  }
  const fromOutlet = extractStaticQris(settings);
  if (fromOutlet) return fromOutlet;

  const cleanOutletId =
    outletId && outletId !== "all" && outletId !== "default" ? String(outletId).trim() : "";
  if (cleanOutletId) return null;
  return extractStaticQris(loadLocalPaymentSettings());
}

/**
 * Persist a QRIS row with the production-safe column set, falling back to the
 * core columns when the server still rejects an alignment column (42703 /
 * PGRST204). Before this existed, every insert silently failed and
 * `qris_transactions` stayed empty even for payments that had already settled.
 */
async function insertQrisRow(
  row: Record<string, unknown>,
  nowIso: string,
): Promise<{ ok: boolean; error?: string }> {
  const full = buildQrisInsertPayload(row, "full", nowIso);
  const first = await supabase.from("qris_transactions" as any).insert(full as any);
  if (!first.error) return { ok: true };

  if (!isUnknownColumnError(first.error)) {
    return { ok: false, error: first.error.message };
  }

  // Schema still behind the alignment migration: retry with columns that have
  // existed since 20261022100000 so the audit trail is never lost.
  const core = buildQrisInsertPayload(row, "core", nowIso);
  const retry = await supabase.from("qris_transactions" as any).insert(core as any);
  if (!retry.error) return { ok: true };

  return { ok: false, error: `${first.error.message} | fallback: ${retry.error.message}` };
}

/**
 * Audit trail for a cashier-confirmed static QRIS payment.
 *
 * PENTING: kegagalan menulis ledger TIDAK boleh ditelan. Sebelum ini fungsi
 * hanya `console.warn`, sementara pemanggilnya tetap menjalankan
 * `setQrisStatus("PAID")` + `toast.success` — kasir melihat "dikonfirmasi"
 * padahal tidak ada baris di `qris_transactions` (uang masuk, catatan hilang).
 *
 * Sekarang fungsi melempar `QrisLedgerError` bila kedua percobaan insert gagal,
 * sehingga `try/catch` pemanggil menyala dan kasir diberi tahu. Pesanannya
 * sendiri sudah tersimpan di `sales_orders`; hanya ledger QRIS yang gagal.
 */
export async function logStaticQrisConfirmation(params: {
  businessId: string;
  outletId?: string | null;
  orderNumber: string;
  amount: number;
  referenceId?: string | null;
  confirmedBy?: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  const reference = params.referenceId || `QRIS-STATIC-${Date.now()}`;
  const settlementReference = `CASHIER-${Date.now()}`;
  if (isQrisOffline()) {
    loadFallbackStore();
    persistFallbackTx({
      business_id: params.businessId,
      outlet_id: params.outletId || null,
      order_number: params.orderNumber,
      external_reference_id: reference,
      amount: params.amount,
      qris_payload: "STATIC_QRIS_OFFICIAL",
      status: "PAID",
      payment_time: now,
      settlement_reference: settlementReference,
      metadata: {
        mode: "static",
        source: "cashier_confirmation_offline",
        confirmed_by: params.confirmedBy || null,
        merchant_name: null,
      },
      created_at: now,
      updated_at: now,
    });
    return;
  }
  const result = await insertQrisRow(
    {
      business_id: params.businessId,
      outlet_id: params.outletId || null,
      order_number: params.orderNumber,
      external_reference_id: reference,
      amount: params.amount,
      qris_payload: "STATIC_QRIS_OFFICIAL",
      status: "PAID",
      payment_time: now,
      paid_at: now,
      settlement_reference: `CASHIER-${Date.now()}`,
      metadata: {
        mode: "static",
        source: "cashier_confirmation",
        confirmed_by: params.confirmedBy || null,
        merchant_name: null,
      },
      created_at: now,
      updated_at: now,
    },
    now,
  );

  if (!result.ok) {
    console.error("[QRIS] Gagal mencatat konfirmasi QRIS statis:", result.error);
    assertQrisLedgerWritten(result, { orderNumber: params.orderNumber });
  }
}

// In-memory & fallback cache for offline resilience and integration tests
const inMemoryQrisStore = new Map<string, QrisTransaction>();
const LOCAL_STORAGE_QRIS_KEY = "kebabschoicepos_qris_transactions";

function loadFallbackStore(): void {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(LOCAL_STORAGE_QRIS_KEY);
      if (raw) {
        const list: QrisTransaction[] = JSON.parse(raw);
        list.forEach((tx) => inMemoryQrisStore.set(tx.external_reference_id, tx));
      }
    }
  } catch {}
}

function persistFallbackTx(tx: QrisTransaction): void {
  inMemoryQrisStore.set(tx.external_reference_id, tx);
  try {
    if (typeof localStorage !== "undefined") {
      const list = Array.from(inMemoryQrisStore.values()).slice(-50);
      localStorage.setItem(LOCAL_STORAGE_QRIS_KEY, JSON.stringify(list));
    }
  } catch {}
}

/**
 * Build the per-transaction QRIS payload from the store's static QRIS according to `conversionMode`:
 * - `dynamic_010212`: `010211` -> `010212` + tag `54` nominal + CRC16-CCITT recalculated
 * - `static_with_amount`: keep `010211` + tag `54` nominal + CRC16-CCITT recalculated (ShopeePay safe)
 * - `static_raw`: returns `""` so callers render the untouched static QR image / raw static payload
 */
export function buildAutoAmountQrisPayload(
  staticPayload: string,
  amount: number,
  conversionMode: QrisConversionMode = "dynamic_010212",
): string {
  if (conversionMode === "static_raw") return "";
  const clean = normalizeQrisPayload(staticPayload);
  if (!clean || !(Number(amount) > 0)) return "";
  const check = validateQrisPayload(clean);
  if (!check.ok) return "";
  try {
    return applyQrisConversionMode(clean, amount, conversionMode);
  } catch (err) {
    console.warn("[QRIS] Gagal konversi QRIS nominal otomatis:", err);
    return "";
  }
}

/**
 * Generate authentic Indonesian Dynamic QRIS string compliant with ASPI / Bank Indonesia standards
 */
export function generateQrisPayload(params: {
  amount: number;
  orderNumber: string;
  merchantName?: string;
  nmid: string;
  city?: string;
}): string {
  const merchantName = (params.merchantName || "KEBABS CHOICE").toUpperCase().slice(0, 25);
  const city = (params.city || "JAKARTA").toUpperCase().slice(0, 15);
  const nmid = normalizeNmid(params.nmid);
  if (!nmid) {
    throw new QrisConfigurationError(
      "NMID QRIS merchant belum diatur atau tidak valid. Atur NMID resmi di Pengaturan Pembayaran outlet.",
    );
  }
  const amountStr = Math.round(params.amount).toString();

  // 1. Tag 00: Payload Format Indicator
  let payload = formatTLV("00", "01");

  // 2. Tag 01: Point of Initiation Method -> '12' indicates Dynamic QR (Single Transaction)
  payload += formatTLV("01", "12");

  // 3. Tag 51: Merchant Account Information (NMID)
  const nmidValue =
    formatTLV("00", "ID.CO.QRIS.WWW") +
    formatTLV("01", nmid) +
    formatTLV("02", "0204UME");
  payload += formatTLV("51", nmidValue);

  // 4. Tag 52: Merchant Category Code (5812: Eating places & Restaurants)
  payload += formatTLV("52", "5812");

  // 5. Tag 53: Transaction Currency (360 = IDR)
  payload += formatTLV("53", "360");

  // 6. Tag 54: Transaction Amount
  payload += formatTLV("54", amountStr);

  // 7. Tag 58: Country Code (ID)
  payload += formatTLV("58", "ID");

  // 8. Tag 59: Merchant Name
  payload += formatTLV("59", merchantName);

  // 9. Tag 60: Merchant City
  payload += formatTLV("60", city);

  // 10. Tag 61: Postal Code (Optional)
  payload += formatTLV("61", "12340");

  // 11. Tag 62: Additional Data Field (Invoice / Reference ID)
  const addData =
    formatTLV("01", params.orderNumber.slice(0, 25)) +
    formatTLV("07", "POS01");
  payload += formatTLV("62", addData);

  // 12. Tag 63: CRC16 Checksum
  const stringToSign = payload + "6304";
  const crc = computeCrc16Ccitt(stringToSign);

  return `${stringToSign}${crc}`;
}

/**
 * Generate a dynamic QRIS transaction record and payload
 */
export async function generateDynamicQris(params: {
  businessId: string;
  outletId?: string | null;
  orderId?: string | null;
  orderNumber: string;
  amount: number;
  customerName?: string | null;
  merchantName?: string;
  city?: string;
  metadata?: any;
}): Promise<QrisTransactionResponse> {
  loadFallbackStore();

  const timestamp = Date.now();
  const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  const expiresAt = new Date(timestamp + 15 * 60 * 1000).toISOString(); // 15 mins expiry

  const offlineNow = isQrisOffline();
  const cleanOutletId =
    params.outletId && params.outletId !== "all" && params.outletId !== "default"
      ? String(params.outletId).trim()
      : "";
  const { fromDb, settings: outletSettings } = await loadOutletPaymentSettings(
    params.outletId,
    params.businessId,
  );
  const localSettings = cleanOutletId ? null : loadLocalPaymentSettings();
  const resolvedOutletName = String(
    outletSettings?.__qrisOutletName || params.merchantName || "",
  ).trim();
  const configuredMerchantName = String(
    outletSettings?.qrisMerchantName || localSettings?.qrisMerchantName || "",
  ).trim();
  const merchantName = configuredMerchantName || params.merchantName || "KEBABS CHOICE";
  const resolvedNmid = normalizeNmid(
    outletSettings?.qrisNmid ??
      outletSettings?.qris_nmid ??
      outletSettings?.nmid ??
      localSettings?.qrisNmid ??
      localSettings?.qris_nmid ??
      localSettings?.nmid,
  );

  // Explicit disabled / not_configured status returned by DB for this specific outlet:
  // immediately evict stale local cache/snapshot so a disabled/unconfigured branch can NEVER
  // render another or old QRIS offline.
  if (cleanOutletId && fromDb && outletSettings?.__qrisResolutionStatus === "disabled") {
    removeOutletQrisCache(cleanOutletId);
    clearOutletQrisMerchantSnapshot(cleanOutletId, params.businessId);
    throw new QrisConfigurationError(
      outletSettings.__qrisWarning || formatOutletQrisDisabledMessage(resolvedOutletName),
    );
  }
  if (cleanOutletId && fromDb && outletSettings?.__qrisResolutionStatus === "not_configured") {
    removeOutletQrisCache(cleanOutletId);
    clearOutletQrisMerchantSnapshot(cleanOutletId, params.businessId);
    throw new QrisConfigurationError(
      outletSettings.__qrisWarning || formatOutletQrisNotConfiguredMessage(resolvedOutletName),
    );
  }

  // Cache ONLY this outlet's confirmed QRIS configuration for offline checkout.
  const outletPayloadForCache = normalizeQrisPayload(
    outletSettings?.qrisStaticPayload ??
      outletSettings?.qris_static_payload ??
      localSettings?.qrisStaticPayload ??
      localSettings?.qris_static_payload,
  );
  const outletImageForCache = String(
    outletSettings?.qrisStaticImageUrl ??
      outletSettings?.qris_static_image_url ??
      localSettings?.qrisStaticImageUrl ??
      localSettings?.qris_static_image_url ??
      "",
  ).trim();
  const outletConversionModeForCache = normalizeQrisConversionMode(
    outletSettings?.qris_conversion_mode ??
      outletSettings?.qrisConversionMode ??
      localSettings?.qris_conversion_mode ??
      localSettings?.qrisConversionMode,
    "static_with_amount",
  );
  if (!offlineNow && fromDb && (outletPayloadForCache || outletImageForCache || resolvedNmid)) {
    try {
      saveQrisMerchantSnapshot(
        {
          qrisNmid: resolvedNmid || "",
          qrisMerchantName: configuredMerchantName || params.merchantName || "",
          staticPayload: outletPayloadForCache,
          staticImageUrl: outletImageForCache,
          conversionMode: outletConversionModeForCache,
        },
        { businessId: params.businessId, outletId: cleanOutletId || null },
      );
      if (cleanOutletId) {
        saveOutletQrisCache(cleanOutletId, {
          enabled: true,
          payload: outletPayloadForCache,
          raw_qris: outletPayloadForCache,
          merchant_name: configuredMerchantName,
          nmid: resolvedNmid || "",
          image_url: outletImageForCache,
          conversion_mode: outletConversionModeForCache,
          mode: outletImageForCache || outletPayloadForCache ? "static" : "dynamic",
          updated_at: new Date().toISOString(),
        });
      }
    } catch (cacheErr) {
      console.warn("[QRIS] Gagal menyimpan snapshot QRIS lokal:", cacheErr);
    }
  }

  // Offline / server unavailable -> generate the QRIS payload 100% locally strictly from THIS outlet's snapshot.
  if (offlineNow) {
    try {
      const offlineRes = buildOfflineQrisResponse({
        businessId: params.businessId,
        outletId: params.outletId,
        orderNumber: params.orderNumber,
        amount: params.amount,
        customerName: params.customerName,
        merchantName: configuredMerchantName || params.merchantName,
        city: params.city,
      });
      if (offlineRes) {
        persistFallbackTx({
          business_id: params.businessId,
          outlet_id: params.outletId || null,
          order_id: params.orderId || null,
          order_number: params.orderNumber,
          external_reference_id: offlineRes.external_reference_id,
          amount: offlineRes.amount,
          qris_payload: offlineRes.qris_payload,
          status: "PENDING",
          customer_name: params.customerName || null,
          metadata: { ...params.metadata, offline_generated: true, merchant_name: offlineRes.merchant_name },
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        return {
          ...offlineRes,
          nmid: resolvedNmid || undefined,
          outlet_id: cleanOutletId || null,
          outlet_name: resolvedOutletName || undefined,
        };
      }
    } catch (offlineErr) {
      console.warn("[QRIS] Gagal membuat QRIS lokal saat offline:", offlineErr);
    }
  }

  // Official static QRIS of THIS outlet (never falls back to another branch or global localStorage).
  // Respects outlets.settings.qris.conversion_mode / outlets.settings.qris_conversion_mode.
  const staticQris = extractStaticQris(outletSettings) || extractStaticQris(localSettings);
  if (staticQris) {
    const conversionMode = normalizeQrisConversionMode(
      outletSettings?.qris_conversion_mode ??
        outletSettings?.qrisConversionMode ??
        localSettings?.qris_conversion_mode ??
        localSettings?.qrisConversionMode ??
        staticQris.conversionMode,
      "static_with_amount",
    );

    if (conversionMode === "static_raw") {
      return {
        external_reference_id: `QRIS-STATIC-${timestamp}-${randomSuffix}`,
        qris_payload: staticQris.payload,
        amount: params.amount,
        order_number: params.orderNumber,
        status: "PENDING",
        expires_at: expiresAt,
        merchant_name: staticQris.merchantName || merchantName,
        mode: "static",
        conversion_mode: "static_raw",
        auto_amount: false,
        qr_image_url: staticQris.imageUrl || undefined,
        nmid: resolvedNmid || undefined,
        outlet_id: cleanOutletId || null,
        outlet_name: resolvedOutletName || undefined,
      };
    }

    const autoAmountPayload = buildAutoAmountQrisPayload(
      staticQris.payload,
      params.amount,
      conversionMode,
    );
    return {
      external_reference_id: `QRIS-STATIC-${timestamp}-${randomSuffix}`,
      qris_payload: autoAmountPayload || staticQris.payload,
      amount: params.amount,
      order_number: params.orderNumber,
      status: "PENDING",
      expires_at: expiresAt,
      merchant_name: staticQris.merchantName || merchantName,
      mode: "static",
      conversion_mode: conversionMode,
      auto_amount: Boolean(autoAmountPayload),
      qr_image_url: autoAmountPayload ? undefined : staticQris.imageUrl || undefined,
      nmid: resolvedNmid || undefined,
      outlet_id: cleanOutletId || null,
      outlet_name: resolvedOutletName || undefined,
    };
  }

  // Dynamic QRIS requires THIS outlet's real NMID. Never substitute a fake one or another branch's NMID.
  const nmid = resolvedNmid;
  if (!nmid) {
    throw new QrisConfigurationError(
      formatOutletQrisNotConfiguredMessage(resolvedOutletName || params.merchantName),
    );
  }

  const externalReferenceId = `QRIS-${timestamp}-${randomSuffix}`;

  const qrisPayload = generateQrisPayload({
    amount: params.amount,
    orderNumber: params.orderNumber,
    merchantName,
    city: params.city || "JAKARTA",
    nmid,
  });

  const txData: QrisTransaction = {
    business_id: params.businessId,
    outlet_id: params.outletId || null,
    order_id: params.orderId || null,
    order_number: params.orderNumber,
    external_reference_id: externalReferenceId,
    amount: params.amount,
    qris_payload: qrisPayload,
    status: "PENDING",
    customer_name: params.customerName || null,
    metadata: {
      ...params.metadata,
      expires_at: expiresAt,
      merchant_name: merchantName,
    },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  // Persist locally first for offline instant access
  persistFallbackTx(txData);

  // Persist to Supabase qris_transactions in the background. Never await this before
  // returning the QR to the cashier: a slow/offline Supabase must not block the QRIS modal.
  // `expires_at` already exists in production; keep it in its own column instead of burying
  // it in `metadata`, so the two do not drift apart again.
  if (!isQrisOffline()) {
    void insertQrisRow({ ...txData, expires_at: expiresAt }, txData.created_at as string)
      .then(({ ok, error }) => {
        if (!ok) console.error("[QRIS] Gagal menyimpan transaksi QRIS ke Supabase:", error);
      })
      .catch((err) => {
        console.error("[QRIS] Gagal menyimpan transaksi QRIS ke Supabase (network):", err);
      });
  }

  return {
    external_reference_id: externalReferenceId,
    qris_payload: qrisPayload,
    amount: params.amount,
    order_number: params.orderNumber,
    status: "PENDING",
    expires_at: expiresAt,
    merchant_name: merchantName,
    nmid,
    outlet_id: cleanOutletId || null,
    outlet_name: resolvedOutletName || undefined,
  };
}

/**
 * Check payment status of a QRIS transaction by external_reference_id
 */
export async function checkQrisPaymentStatus(
  externalReferenceId: string,
): Promise<{
  status: "PENDING" | "PAID" | "EXPIRED" | "FAILED";
  payment_time?: string | null;
  settlement_reference?: string | null;
  amount?: number;
}> {
  loadFallbackStore();

  // Try Supabase first. `payment_time` only exists after the alignment
  // migration, so ask for `paid_at` too and normalise whichever arrived.
  try {
    const first = await supabase
      .from("qris_transactions" as any)
      .select("status, payment_time, settlement_reference, amount, paid_at")
      .eq("external_reference_id", externalReferenceId)
      .maybeSingle();

    let data: any = first.data;
    let error: any = first.error;
    if (error && isUnknownColumnError(error)) {
      const fallback = await supabase
        .from("qris_transactions" as any)
        .select("status, paid_at, amount")
        .eq("external_reference_id", externalReferenceId)
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }

    if (!error && data) {
      const resData = data as any;
      const paymentTime = readQrisPaymentTime(resData);
      // Sync fallback store
      const local = inMemoryQrisStore.get(externalReferenceId);
      if (local && resData.status) {
        local.status = resData.status;
        local.payment_time = paymentTime;
        local.settlement_reference = resData.settlement_reference ?? null;
        persistFallbackTx(local);
      }
      return {
        status: resData.status,
        payment_time: paymentTime,
        settlement_reference: resData.settlement_reference ?? null,
        amount: resData.amount,
      };
    }
  } catch (err) {
    console.warn("[QRIS] Error checking remote status:", err);
  }

  // Fallback to local store
  const local = inMemoryQrisStore.get(externalReferenceId);
  if (local) {
    return {
      status: local.status,
      payment_time: local.payment_time,
      settlement_reference: local.settlement_reference,
      amount: local.amount,
    };
  }

  return { status: "PENDING" };
}

/**
 * Simulate QRIS Payment Settlement (Used for testing and cashier demo mode)
 */
export async function simulateQrisPayment(
  externalReferenceId: string,
  settlementRef?: string,
): Promise<{
  success: boolean;
  status: "PAID";
  message: string;
  settlement_reference: string;
}> {
  loadFallbackStore();
  const now = new Date().toISOString();
  const ref = settlementRef || `SETTLE-${Date.now()}`;

  // Update in local fallback store
  const local = inMemoryQrisStore.get(externalReferenceId);
  if (local) {
    local.status = "PAID";
    local.payment_time = now;
    local.settlement_reference = ref;
    local.updated_at = now;
    persistFallbackTx(local);
  }

  // Update in Supabase. Settlement used to fail silently here because
  // `payment_time` / `settlement_reference` were missing in production.
  try {
    const full = buildQrisSettlementUpdate(now, ref, "full");
    let { error } = await supabase
      .from("qris_transactions" as any)
      .update({ ...full, updated_at: now } as any)
      .eq("external_reference_id", externalReferenceId);

    if (error && isUnknownColumnError(error)) {
      const core = buildQrisSettlementUpdate(now, ref, "core");
      const retry = await supabase
        .from("qris_transactions" as any)
        .update({ ...core, updated_at: now } as any)
        .eq("external_reference_id", externalReferenceId);
      error = retry.error;
    }

    if (error) {
      console.error("[QRIS] Gagal memperbarui status QRIS menjadi PAID:", error.message);
    }

    // If order is linked, update sales_orders to paid
    if (local?.order_number) {
      await supabase
        .from("sales_orders")
        .update({
          status: "paid",
          paid_at: now,
          updated_at: now,
        })
        .eq("order_number", local.order_number);
    }
  } catch (err) {
    console.warn("[QRIS] Simulate error updating Supabase:", err);
  }

  return {
    success: true,
    status: "PAID",
    message: "Pembayaran QRIS berhasil diselesaikan (Auto-Settlement Simuler)",
    settlement_reference: ref,
  };
}

/**
 * Subscribe to realtime status changes of a QRIS transaction using Supabase Realtime + polling fallback
 */
export function subscribeQrisStatus(
  externalReferenceId: string,
  onStatusChange: (
    status: "PENDING" | "PAID" | "EXPIRED" | "FAILED",
    details?: {
      payment_time?: string | null;
      settlement_reference?: string | null;
    },
  ) => void,
): () => void {
  let isUnsubscribed = false;
  let qrisRealtimeHealthy = false;

  // 1. Supabase Realtime Subscription
  const channel = supabase
    .channel(`qris-status-${externalReferenceId}`)
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "qris_transactions",
        filter: `external_reference_id=eq.${externalReferenceId}`,
      },
      (payload) => {
        if (isUnsubscribed) return;
        const newRecord = payload.new as any;
        if (newRecord?.status) {
          onStatusChange(newRecord.status, {
            payment_time: readQrisPaymentTime(newRecord),
            settlement_reference: newRecord.settlement_reference ?? null,
          });
        }
      },
    )
    .subscribe((status) => {
      // Realtime sehat: poller fallback boleh diam sepenuhnya.
      qrisRealtimeHealthy = status === "SUBSCRIBED";
    });

  // 2. Light Polling Fallback — HANYA bila Realtime tidak tersedia/terputus.
  //
  // Rilis 2.0.48: poller 2,5 detik ini menarik satu baris QRIS terus-menerus
  // selama layar pembayaran terbuka (ratusan request per transaksi). Realtime
  // di atas sudah mengirim status yang sama, jadi poller diperlambat ke 10
  // detik dan berhenti total saat layar kasir tidak terlihat.
  const intervalId = setInterval(async () => {
    if (isUnsubscribed) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (qrisRealtimeHealthy) return;
    try {
      const res = await checkQrisPaymentStatus(externalReferenceId);
      if (res.status === "PAID" || res.status === "EXPIRED" || res.status === "FAILED") {
        onStatusChange(res.status, {
          payment_time: res.payment_time,
          settlement_reference: res.settlement_reference,
        });
      }
    } catch {}
  }, QRIS_FALLBACK_POLL_INTERVAL_MS);

  // Return teardown function
  return () => {
    isUnsubscribed = true;
    clearInterval(intervalId);
    supabase.removeChannel(channel).catch(() => {});
  };
}
