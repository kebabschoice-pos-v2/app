/**
 * Per-outlet QRIS configuration resolver, safe JSONB merger, and isolated localStorage cache.
 *
 * Pure & dependency-free (imports only `./qris-emv.ts`) so it can be loaded directly by
 * `scripts/test-integration.mjs` as well as HQ (/payment), POS (/pos), and `qris.service.ts`.
 *
 * Design guarantees:
 * 1. An outlet's QRIS ALWAYS comes from that exact outlet (`outlets.settings.qris`, then
 *    legacy QRIS fields on that same outlet row for backward compatibility).
 * 2. NEVER falls back to another branch's QRIS or to the legacy global
 *    `kebabschoicepos_payment_settings` blob at POS checkout.
 * 3. Merging `settings.qris` into `outlets.settings` preserves every unrelated key
 *    (`outlet_login_account`, `receipt`, `tax_settings`, `menu_recipes`, etc.).
 * 4. Every localStorage QRIS cache key is strictly scoped by `outlet_id` and purged on
 *    outlet switch / sign-out.
 */

import {
  getQrisMerchantName,
  normalizeQrisConversionMode,
  normalizeQrisPayload,
  validateQrisPayload,
  type QrisConversionMode,
} from "./qris-emv.ts";

export interface OutletQrisConfig {
  enabled: boolean;
  /** Official static QRIS EMVCo payload (000201010211...). */
  payload: string;
  /** Alias kept in sync with `payload` for interoperability. */
  raw_qris: string;
  merchant_name: string;
  nmid: string;
  image_url: string;
  conversion_mode: QrisConversionMode;
  mode: "static" | "dynamic";
  updated_at: string;
}

export type OutletQrisResolutionStatus = "configured" | "not_configured" | "disabled";

export interface OutletQrisResolution {
  status: OutletQrisResolutionStatus;
  outletId: string | null;
  outletName: string;
  source: "outlet_settings_qris" | "outlet_legacy_fields" | "none";
  config: OutletQrisConfig | null;
  warningMessage: string | null;
}

export interface OutletLikeForQris {
  id?: string | null;
  name?: string | null;
  outlet_name?: string | null;
  code?: string | null;
  city?: string | null;
  settings?: Record<string, any> | null;
}

export const OUTLET_QRIS_CACHE_PREFIX = "kebabschoicepos_outlet_qris_v1_";
export const OUTLET_QRIS_LEGACY_STORAGE_KEY = "kebabschoicepos_payment_settings";
export const OUTLET_QRIS_SNAPSHOT_STORAGE_KEY = "kebabschoicepos_qris_merchant_snapshot_v1";

const MAX_CACHE_IMAGE_CHARS = 350_000;
const PLACEHOLDER_NMIDS = new Set(["ID1020023456789", "ID1020304050607"]);

const LEGACY_QRIS_KEYS = [
  "qrisEnabled",
  "qris_enabled",
  "qrisNmid",
  "qris_nmid",
  "nmid",
  "qrisMerchantName",
  "qris_merchant_name",
  "merchantName",
  "merchant_name",
  "qrisStaticImageUrl",
  "qris_static_image_url",
  "staticQrisImageUrl",
  "static_qris_image_url",
  "qrisImageUrl",
  "qris_image_url",
  "qrisStaticPayload",
  "qris_static_payload",
  "staticQrisPayload",
  "static_qris_payload",
  "raw_qris",
  "qris_mode",
  "qrisMode",
  "qris_conversion_mode",
  "qrisConversionMode",
] as const;

function asPlainObject(value: unknown): Record<string, any> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, any>;
  }
  return {};
}

function firstNonEmptyString(...values: unknown[]): string {
  for (const val of values) {
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return "";
}

function cleanOutletIdValue(outletId?: string | null): string | null {
  const raw = String(outletId || "").trim();
  if (!raw || raw === "all" || raw === "default") return null;
  return raw;
}

export function sanitizeOutletQrisNmid(value: unknown): string {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";
  if (PLACEHOLDER_NMIDS.has(raw)) return "";
  if (!/^[A-Z0-9]{6,32}$/.test(raw)) return "";
  return raw;
}

export function formatOutletQrisNotConfiguredMessage(outletName?: string | null): string {
  const cleanName = String(outletName || "").trim();
  const label = cleanName || "ini";
  return `QRIS untuk cabang ${label} belum diatur. Atur dulu di HQ → Pembayaran.`;
}

export function formatOutletQrisDisabledMessage(outletName?: string | null): string {
  const cleanName = String(outletName || "").trim();
  const label = cleanName || "ini";
  return `QRIS untuk cabang ${label} sedang dinonaktifkan. Aktifkan dulu di HQ → Pembayaran.`;
}

function hasAnyQrisMaterial(cfg: {
  payload?: string;
  image_url?: string;
  nmid?: string;
}): boolean {
  return Boolean(cfg.payload || cfg.image_url || cfg.nmid);
}

function deriveQrisMode(
  payload: string,
  imageUrl: string,
  nmid: string,
  rawMode?: unknown,
): "static" | "dynamic" {
  const lowered = String(rawMode || "").trim().toLowerCase();
  if (lowered === "dynamic" && nmid && !payload && !imageUrl) return "dynamic";
  if (imageUrl || payload) return "static";
  if (nmid) return "dynamic";
  return "static";
}

function deriveMerchantName(rawName: unknown, payload: string): string {
  const explicit = String(rawName || "").trim();
  if (explicit) return explicit;
  if (payload) {
    const parsed = getQrisMerchantName(payload);
    if (parsed) return parsed;
  }
  return "";
}

function buildConfigObject(raw: {
  enabled: boolean;
  payload: string;
  merchant_name: unknown;
  nmid: unknown;
  image_url: unknown;
  conversion_mode: unknown;
  mode?: unknown;
  updated_at?: unknown;
}): OutletQrisConfig {
  const payload = normalizeQrisPayload(raw.payload);
  const imageUrl = String(raw.image_url || "").trim();
  const nmid = sanitizeOutletQrisNmid(raw.nmid);
  const conversionMode = normalizeQrisConversionMode(raw.conversion_mode, "static_with_amount");
  const mode = deriveQrisMode(payload, imageUrl, nmid, raw.mode);
  const merchantName = deriveMerchantName(raw.merchant_name, payload);
  const updatedAt =
    typeof raw.updated_at === "string" && raw.updated_at.trim()
      ? raw.updated_at.trim()
      : "";
  return {
    enabled: Boolean(raw.enabled),
    payload,
    raw_qris: payload,
    merchant_name: merchantName,
    nmid,
    image_url: imageUrl,
    conversion_mode: conversionMode,
    mode,
    updated_at: updatedAt,
  };
}

/**
 * Resolve QRIS configuration strictly for one outlet.
 *
 * If `outlets` is supplied alongside `outletId`, ONLY the outlet whose `id === outletId`
 * is inspected. Another branch's QRIS is NEVER returned.
 */
export function resolveOutletQris(input: {
  outlet?: OutletLikeForQris | null;
  outletId?: string | null;
  outletName?: string | null;
  settings?: Record<string, any> | null;
  outlets?: OutletLikeForQris[] | null;
}): OutletQrisResolution {
  const requestedId = cleanOutletIdValue(input.outletId ?? input.outlet?.id);
  let targetOutlet: OutletLikeForQris | null = null;

  if (input.outlet && (!requestedId || String(input.outlet.id || "").trim() === requestedId)) {
    targetOutlet = input.outlet;
  } else if (requestedId && Array.isArray(input.outlets)) {
    targetOutlet =
      input.outlets.find((o) => String(o?.id || "").trim() === requestedId) || null;
  }

  const outletName = firstNonEmptyString(
    input.outletName,
    targetOutlet?.name,
    targetOutlet?.outlet_name,
  );
  const settings = asPlainObject(input.settings ?? targetOutlet?.settings);

  // Priority 1: Explicit per-outlet `settings.qris` object.
  if (settings.qris && typeof settings.qris === "object" && !Array.isArray(settings.qris)) {
    const qrisObj = settings.qris as Record<string, any>;
    const enabled = qrisObj.enabled !== false;
    const cfg = buildConfigObject({
      enabled,
      payload: firstNonEmptyString(
        qrisObj.payload,
        qrisObj.raw_qris,
        qrisObj.qris_static_payload,
        qrisObj.qrisStaticPayload,
      ),
      merchant_name: firstNonEmptyString(qrisObj.merchant_name, qrisObj.merchantName),
      nmid: qrisObj.nmid ?? qrisObj.qrisNmid,
      image_url: firstNonEmptyString(
        qrisObj.image_url,
        qrisObj.imageUrl,
        qrisObj.qris_static_image_url,
        qrisObj.qrisStaticImageUrl,
      ),
      conversion_mode: qrisObj.conversion_mode ?? qrisObj.conversionMode,
      mode: qrisObj.mode,
      updated_at: qrisObj.updated_at ?? qrisObj.updatedAt,
    });

    if (!enabled) {
      return {
        status: "disabled",
        outletId: requestedId,
        outletName,
        source: "outlet_settings_qris",
        config: cfg,
        warningMessage: formatOutletQrisDisabledMessage(outletName),
      };
    }

    if (hasAnyQrisMaterial(cfg)) {
      return {
        status: "configured",
        outletId: requestedId,
        outletName,
        source: "outlet_settings_qris",
        config: cfg,
        warningMessage: null,
      };
    }

    // `settings.qris` exists but is empty -> explicitly not configured (do not fall through to legacy).
    return {
      status: "not_configured",
      outletId: requestedId,
      outletName,
      source: "outlet_settings_qris",
      config: null,
      warningMessage: formatOutletQrisNotConfiguredMessage(outletName),
    };
  }

  // Priority 2: Legacy QRIS fields stored directly on THIS same outlet row.
  const legacyPay = asPlainObject(settings.payment_settings);
  const hasLegacyPayFields = Object.keys(legacyPay).length > 0;
  const legacyPayload = firstNonEmptyString(
    settings.qris_static_payload,
    settings.raw_qris,
    legacyPay.qris_static_payload,
    legacyPay.qrisStaticPayload,
    legacyPay.staticQrisPayload,
    legacyPay.static_qris_payload,
  );
  const legacyImageUrl = firstNonEmptyString(
    settings.qris_static_image_url,
    legacyPay.qris_static_image_url,
    legacyPay.qrisStaticImageUrl,
    legacyPay.staticQrisImageUrl,
    legacyPay.static_qris_image_url,
    legacyPay.qrisImageUrl,
    legacyPay.qris_image_url,
  );
  const legacyNmid = sanitizeOutletQrisNmid(
    settings.nmid ?? legacyPay.qrisNmid ?? legacyPay.qris_nmid ?? legacyPay.nmid,
  );
  const legacyMerchantName = firstNonEmptyString(
    settings.qris_merchant_name,
    legacyPay.qrisMerchantName,
    legacyPay.merchantName,
    legacyPay.merchant_name,
  );
  const legacyConversionMode =
    settings.qris_conversion_mode ??
    legacyPay.qris_conversion_mode ??
    legacyPay.qrisConversionMode;
  const legacyMode = settings.qris_mode ?? legacyPay.qris_mode ?? legacyPay.qrisMode;
  const legacyEnabled =
    typeof legacyPay.qrisEnabled === "boolean" ? legacyPay.qrisEnabled : true;

  if (hasAnyQrisMaterial({ payload: legacyPayload, image_url: legacyImageUrl, nmid: legacyNmid })) {
    const cfg = buildConfigObject({
      enabled: legacyEnabled,
      payload: legacyPayload,
      merchant_name: legacyMerchantName,
      nmid: legacyNmid,
      image_url: legacyImageUrl,
      conversion_mode: legacyConversionMode,
      mode: legacyMode,
      updated_at: legacyPay.updated_at ?? legacyPay.updatedAt,
    });
    if (!legacyEnabled) {
      return {
        status: "disabled",
        outletId: requestedId,
        outletName,
        source: "outlet_legacy_fields",
        config: cfg,
        warningMessage: formatOutletQrisDisabledMessage(outletName),
      };
    }
    return {
      status: "configured",
      outletId: requestedId,
      outletName,
      source: "outlet_legacy_fields",
      config: cfg,
      warningMessage: null,
    };
  }

  if (hasLegacyPayFields && legacyPay.qrisEnabled === false) {
    return {
      status: "disabled",
      outletId: requestedId,
      outletName,
      source: "outlet_legacy_fields",
      config: null,
      warningMessage: formatOutletQrisDisabledMessage(outletName),
    };
  }

  return {
    status: "not_configured",
    outletId: requestedId,
    outletName,
    source: "none",
    config: null,
    warningMessage: formatOutletQrisNotConfiguredMessage(outletName),
  };
}

/**
 * Identify whether an outlet matches the original legacy primary branch (Pasar Jumat / PJ01)
 * so HQ `/payment` can prefill legacy global settings strictly on that branch without copying
 * them to Segog (SG01) or any new branch.
 */
export function isLegacyPrimaryQrisOutlet(outlet?: OutletLikeForQris | null): boolean {
  if (!outlet) return false;
  const code = String(outlet.code || "").trim().toUpperCase();
  const name = firstNonEmptyString(outlet.name, outlet.outlet_name).toLowerCase();
  if (code === "PJ01" || /^PJ[-_ ]?0*1\b/.test(code)) return true;
  if (/\bpasar\s*jumat\b/i.test(name)) return true;
  return false;
}

/**
 * Build a read-only HQ prefill object for a selected branch in `/payment`.
 * - Branches with `settings.qris` return their own saved config (`isLegacyPrefill: false`).
 * - Branches with legacy fields on their own row return those as `isLegacyPrefill: true`.
 * - ONLY the legacy primary branch (Pasar Jumat / PJ01) may prefill from global
 *   `localLegacySettings` when its own row has no QRIS yet.
 * - Other branches (e.g. Segog / SG01) NEVER inherit PJ01 or global legacy QRIS.
 */
export function resolveHqOutletQrisPrefill(input: {
  outlet: OutletLikeForQris;
  localLegacySettings?: Record<string, any> | null;
}): {
  config: OutletQrisConfig | null;
  status: OutletQrisResolutionStatus;
  isLegacyPrefill: boolean;
} {
  const direct = resolveOutletQris({ outlet: input.outlet });
  if (direct.source === "outlet_settings_qris") {
    return { config: direct.config, status: direct.status, isLegacyPrefill: false };
  }
  if (direct.source === "outlet_legacy_fields" && direct.config) {
    return { config: direct.config, status: direct.status, isLegacyPrefill: true };
  }

  // Only Pasar Jumat / PJ01 may receive global legacy prefill (saved only on explicit Save click).
  if (isLegacyPrimaryQrisOutlet(input.outlet) && input.localLegacySettings) {
    const legacy = asPlainObject(input.localLegacySettings);
    const cfg = buildConfigObject({
      enabled: typeof legacy.qrisEnabled === "boolean" ? legacy.qrisEnabled : true,
      payload: firstNonEmptyString(
        legacy.qris_static_payload,
        legacy.qrisStaticPayload,
        legacy.raw_qris,
      ),
      merchant_name: firstNonEmptyString(
        legacy.qrisMerchantName,
        legacy.merchant_name,
        legacy.merchantName,
      ),
      nmid: legacy.qrisNmid ?? legacy.qris_nmid ?? legacy.nmid,
      image_url: firstNonEmptyString(
        legacy.qris_static_image_url,
        legacy.qrisStaticImageUrl,
        legacy.staticQrisImageUrl,
        legacy.static_qris_image_url,
        legacy.qrisImageUrl,
      ),
      conversion_mode: legacy.qris_conversion_mode ?? legacy.qrisConversionMode,
      mode: legacy.qris_mode ?? legacy.qrisMode,
    });
    if (hasAnyQrisMaterial(cfg)) {
      return {
        config: cfg,
        status: cfg.enabled ? "configured" : "disabled",
        isLegacyPrefill: true,
      };
    }
  }

  return { config: null, status: "not_configured", isLegacyPrefill: false };
}

/**
 * Pure immutable merge of per-outlet QRIS config into `public.outlets.settings`.
 * Preserves ALL unrelated keys (`outlet_login_account`, `receipt`, `tax_settings`,
 * `menu_recipes`, `order_types_config`, etc.) and keeps legacy fields on this outlet
 * row synchronized (`settings.nmid`, `settings.qris_static_*`, `settings.payment_settings`).
 * Note: `settings.receipt.qr_url` is intentionally NOT overwritten because it stores the
 * optional footer promo QR link (e.g. Instagram URL) configured in Receipt Settings.
 */
export function mergeOutletQrisIntoSettings(
  currentSettings: unknown,
  input: {
    enabled: boolean;
    payload?: string | null;
    raw_qris?: string | null;
    merchant_name?: string | null;
    nmid?: string | null;
    image_url?: string | null;
    conversion_mode?: QrisConversionMode | string | null;
    updated_at?: string | null;
    sharedPaymentSettings?: Record<string, any> | null;
  },
): Record<string, any> {
  const safeCurrent = { ...asPlainObject(currentSettings) };
  const prevPay = { ...asPlainObject(safeCurrent.payment_settings) };
  const updatedAt =
    typeof input.updated_at === "string" && input.updated_at.trim()
      ? input.updated_at.trim()
      : new Date().toISOString();

  const qrisConfig = buildConfigObject({
    enabled: input.enabled,
    payload: firstNonEmptyString(input.payload, input.raw_qris),
    merchant_name: input.merchant_name,
    nmid: input.nmid,
    image_url: input.image_url,
    conversion_mode: input.conversion_mode,
    updated_at: updatedAt,
  });

  const sharedPay = asPlainObject(input.sharedPaymentSettings);
  const nextPay: Record<string, any> = {
    ...prevPay,
    ...sharedPay,
    qrisEnabled: qrisConfig.enabled,
    qrisNmid: qrisConfig.nmid,
    nmid: qrisConfig.nmid,
    qrisMerchantName: qrisConfig.merchant_name,
    qrisStaticImageUrl: qrisConfig.image_url,
    qris_static_image_url: qrisConfig.image_url,
    staticQrisImageUrl: qrisConfig.image_url,
    qrisStaticPayload: qrisConfig.payload,
    qris_static_payload: qrisConfig.payload,
    qris_mode: qrisConfig.mode,
    qrisMode: qrisConfig.mode,
    qris_conversion_mode: qrisConfig.conversion_mode,
    qrisConversionMode: qrisConfig.conversion_mode,
  };

  return {
    ...safeCurrent,
    qris: qrisConfig,
    nmid: qrisConfig.nmid,
    qris_static_payload: qrisConfig.payload,
    qris_static_image_url: qrisConfig.image_url,
    qris_conversion_mode: qrisConfig.conversion_mode,
    qris_mode: qrisConfig.mode,
    payment_settings: nextPay,
  };
}

/**
 * Convert an `OutletQrisConfig` into the flat `payment_settings` shape expected by
 * existing `qris.service.ts` helpers (`extractStaticQris`, `normalizeNmid`, etc.).
 */
export function outletQrisConfigToPaySettings(
  config: OutletQrisConfig | null,
  status: OutletQrisResolutionStatus,
): Record<string, any> | null {
  if (!config) {
    if (status === "disabled") return { qrisEnabled: false };
    return null;
  }
  return {
    qrisEnabled: config.enabled,
    qrisNmid: config.nmid,
    qris_nmid: config.nmid,
    nmid: config.nmid,
    qrisMerchantName: config.merchant_name,
    qris_merchant_name: config.merchant_name,
    qrisStaticImageUrl: config.image_url,
    qris_static_image_url: config.image_url,
    staticQrisImageUrl: config.image_url,
    qrisStaticPayload: config.payload,
    qris_static_payload: config.payload,
    qris_mode: config.mode,
    qrisMode: config.mode,
    qris_conversion_mode: config.conversion_mode,
    qrisConversionMode: config.conversion_mode,
  };
}

export function isOutletQrisPayloadUsable(config?: OutletQrisConfig | null): boolean {
  if (!config?.payload) return false;
  return validateQrisPayload(config.payload).ok;
}

// ---------------------------------------------------------------------------
// Outlet-scoped localStorage cache helpers
// ---------------------------------------------------------------------------

function resolveStorage(explicit?: Storage | null): Storage | null {
  if (explicit) return explicit;
  try {
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch {}
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {}
  return null;
}

export function getOutletQrisCacheKey(outletId?: string | null): string | null {
  const clean = cleanOutletIdValue(outletId);
  return clean ? `${OUTLET_QRIS_CACHE_PREFIX}${clean}` : null;
}

export interface StoredOutletQrisCache {
  outletId: string;
  config: OutletQrisConfig;
  cachedAt: string;
}

export function saveOutletQrisCache(
  outletId: string | null | undefined,
  config: OutletQrisConfig | null | undefined,
  storage?: Storage | null,
): boolean {
  const store = resolveStorage(storage);
  const key = getOutletQrisCacheKey(outletId);
  const cleanId = cleanOutletIdValue(outletId);
  if (!store || !key || !cleanId || !config) return false;

  const entry: StoredOutletQrisCache = {
    outletId: cleanId,
    config,
    cachedAt: new Date().toISOString(),
  };

  try {
    store.setItem(key, JSON.stringify(entry));
    return true;
  } catch {
    try {
      const compact: StoredOutletQrisCache = {
        ...entry,
        config: {
          ...config,
          image_url: config.image_url.length > MAX_CACHE_IMAGE_CHARS ? "" : config.image_url,
        },
      };
      store.setItem(key, JSON.stringify(compact));
      return true;
    } catch {
      return false;
    }
  }
}

export function readOutletQrisCache(
  outletId: string | null | undefined,
  storage?: Storage | null,
): OutletQrisConfig | null {
  const store = resolveStorage(storage);
  const key = getOutletQrisCacheKey(outletId);
  const cleanId = cleanOutletIdValue(outletId);
  if (!store || !key || !cleanId) return null;

  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOutletQrisCache>;
    // Extra guard against accidental cross-outlet key copying.
    if (!parsed || String(parsed.outletId || "").trim() !== cleanId || !parsed.config) {
      return null;
    }
    const c = parsed.config;
    return buildConfigObject({
      enabled: c.enabled !== false,
      payload: firstNonEmptyString(c.payload, c.raw_qris),
      merchant_name: c.merchant_name,
      nmid: c.nmid,
      image_url: c.image_url,
      conversion_mode: c.conversion_mode,
      mode: c.mode,
      updated_at: c.updated_at,
    });
  } catch {
    return null;
  }
}

export function removeOutletQrisCache(
  outletId: string | null | undefined,
  storage?: Storage | null,
): void {
  const store = resolveStorage(storage);
  const key = getOutletQrisCacheKey(outletId);
  if (!store || !key) return;
  try {
    store.removeItem(key);
  } catch {}
}

/**
 * Strip QRIS fields from the legacy global `kebabschoicepos_payment_settings` object
 * while keeping non-QRIS payment toggles (cash, card, transfer) intact.
 */
export function stripLegacyGlobalQrisFields(storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const raw = store.getItem(OUTLET_QRIS_LEGACY_STORAGE_KEY);
    if (!raw) return;
    const parsed = asPlainObject(JSON.parse(raw));
    let changed = false;
    for (const k of LEGACY_QRIS_KEYS) {
      if (k in parsed) {
        delete parsed[k];
        changed = true;
      }
    }
    if (changed) {
      store.setItem(OUTLET_QRIS_LEGACY_STORAGE_KEY, JSON.stringify(parsed));
    }
  } catch {}
}

/**
 * Purge all outlet QRIS caches (both `kebabschoicepos_outlet_qris_v1_*` and offline
 * merchant snapshots in `kebabschoicepos_qris_merchant_snapshot_v1`) except for `keepOutletId`.
 * Pass `null` / `undefined` (e.g. on sign-out) to clear all cached outlet QRIS data.
 */
export function purgeOutletQrisCachesExcept(
  keepOutletId?: string | null,
  storage?: Storage | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  const keepId = cleanOutletIdValue(keepOutletId);
  const keepKey = keepId ? getOutletQrisCacheKey(keepId) : null;

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (!k || !k.startsWith(OUTLET_QRIS_CACHE_PREFIX)) continue;
      if (!keepKey || k !== keepKey) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      store.removeItem(k);
    }
  } catch {}

  try {
    const rawSnap = store.getItem(OUTLET_QRIS_SNAPSHOT_STORAGE_KEY);
    if (rawSnap) {
      if (!keepId) {
        store.removeItem(OUTLET_QRIS_SNAPSHOT_STORAGE_KEY);
      } else {
        const parsed = asPlainObject(JSON.parse(rawSnap));
        const byScope = asPlainObject(parsed.byScope);
        const nextByScope: Record<string, any> = {};
        for (const [scopeKey, snap] of Object.entries(byScope)) {
          if (snap && typeof snap === "object" && String((snap as any).outletId || "").trim() === keepId) {
            nextByScope[scopeKey] = snap;
          }
        }
        const activeSnap = parsed.active;
        const nextActive =
          activeSnap &&
          typeof activeSnap === "object" &&
          String((activeSnap as any).outletId || "").trim() === keepId
            ? activeSnap
            : null;
        store.setItem(
          OUTLET_QRIS_SNAPSHOT_STORAGE_KEY,
          JSON.stringify({
            active: nextActive,
            byScope: nextByScope,
            updatedAt: nextActive?.updatedAt ?? parsed.updatedAt ?? new Date().toISOString(),
          }),
        );
      }
    }
  } catch {}

  // Never keep stale QRIS credentials in the legacy global key across branch switches.
  if (!keepId) {
    try {
      store.removeItem(OUTLET_QRIS_LEGACY_STORAGE_KEY);
    } catch {}
  } else {
    stripLegacyGlobalQrisFields(store);
  }
}

/**
 * Persist ONLY non-QRIS payment toggles (cash/card/transfer/bank info) to legacy
 * `kebabschoicepos_payment_settings` without ever writing QRIS credentials globally.
 */
export function saveSharedNonQrisPaymentToggles(
  toggles: {
    cashEnabled?: boolean;
    cardEnabled?: boolean;
    transferEnabled?: boolean;
    bankName?: string;
    accountNumber?: string;
    accountHolder?: string;
  },
  storage?: Storage | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const raw = store.getItem(OUTLET_QRIS_LEGACY_STORAGE_KEY);
    const existing = raw ? asPlainObject(JSON.parse(raw)) : {};
    for (const k of LEGACY_QRIS_KEYS) {
      delete existing[k];
    }
    const next: Record<string, any> = { ...existing };
    if (typeof toggles.cashEnabled === "boolean") next.cashEnabled = toggles.cashEnabled;
    if (typeof toggles.cardEnabled === "boolean") next.cardEnabled = toggles.cardEnabled;
    if (typeof toggles.transferEnabled === "boolean") next.transferEnabled = toggles.transferEnabled;
    if (typeof toggles.bankName === "string") next.bankName = toggles.bankName;
    if (typeof toggles.accountNumber === "string") next.accountNumber = toggles.accountNumber;
    if (typeof toggles.accountHolder === "string") next.accountHolder = toggles.accountHolder;
    store.setItem(OUTLET_QRIS_LEGACY_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}
