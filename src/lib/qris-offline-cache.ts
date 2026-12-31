/**
 * Offline QRIS merchant snapshot + 100% local QRIS payload generator.
 *
 * The POS stores the outlet's QRIS merchant configuration (NMID, merchant name, static
 * QRIS `010211...` string, conversion mode) in localStorage every time it syncs online.
 * When the cashier chooses QRIS while offline — or the server takes longer than
 * `QRIS_API_TIMEOUT_MS` (2000 ms) — the POS builds the dynamic QRIS string locally
 * (`010211` + tag `54` nominal + CRC16) and the QR code is rendered on-device, so the
 * customer can scan the QRIS with the exact amount without any server round-trip.
 *
 * Dependency-free (only `qris-emv.ts`) so it can be unit-tested directly in Node.
 */

import {
  applyQrisConversionMode,
  computeCrc16Ccitt,
  formatTLV,
  normalizeQrisConversionMode,
  normalizeQrisPayload,
  validateQrisPayload,
  type QrisConversionMode,
} from "./qris-emv.ts";

/** Strict upper bound (ms) for any server call before the local QRIS fallback kicks in. */
export const QRIS_API_TIMEOUT_MS = 2000;
export const QRIS_OFFLINE_SNAPSHOT_KEY = "kebabschoicepos_qris_merchant_snapshot_v1";
const MAX_SNAPSHOT_IMAGE_CHARS = 420_000;
const PLACEHOLDER_NMIDS = new Set(["ID1020023456789", "ID1020304050607"]);

export interface QrisMerchantSnapshot {
  nmid: string;
  merchantName: string;
  city: string;
  /** Official static QRIS payload, e.g. `000201010211...6304XXXX`. */
  staticPayload: string;
  staticImageUrl: string;
  conversionMode: QrisConversionMode;
  businessId?: string | null;
  outletId?: string | null;
  updatedAt: string;
}

export interface QrisMerchantSnapshotInput {
  nmid?: unknown;
  qrisNmid?: unknown;
  qris_nmid?: unknown;
  nmid_only?: unknown;
  merchantName?: unknown;
  qrisMerchantName?: unknown;
  merchant_name?: unknown;
  outletName?: unknown;
  city?: unknown;
  staticPayload?: unknown;
  qrisStaticPayload?: unknown;
  qris_static_payload?: unknown;
  static_qris_payload?: unknown;
  staticImageUrl?: unknown;
  qrisStaticImageUrl?: unknown;
  qris_static_image_url?: unknown;
  static_qris_image_url?: unknown;
  conversionMode?: unknown;
  qrisConversionMode?: unknown;
  qris_conversion_mode?: unknown;
  updatedAt?: unknown;
}

export interface OfflineQrisResponse {
  external_reference_id: string;
  qris_payload: string;
  amount: number;
  order_number: string;
  status: "PENDING" | "PAID" | "EXPIRED" | "FAILED";
  expires_at: string;
  merchant_name: string;
  mode?: "dynamic" | "static";
  qr_image_url?: string;
  auto_amount?: boolean;
  conversion_mode?: QrisConversionMode;
}

interface QrisSnapshotStore {
  active: QrisMerchantSnapshot | null;
  byScope: Record<string, QrisMerchantSnapshot>;
  updatedAt?: string;
}

export function isQrisOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch {}
  try {
    if (typeof window !== "undefined" && (window as any).localStorage) {
      return (window as any).localStorage as Storage;
    }
  } catch {}
  return null;
}

export function sanitizeQrisNmid(value: unknown): string {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";
  if (PLACEHOLDER_NMIDS.has(raw)) return "";
  if (!/^[A-Z0-9]{6,32}$/.test(raw)) return "";
  return raw;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function snapshotScopeKey(businessId?: string | null, outletId?: string | null): string {
  return `${businessId || "default"}|${outletId || "default"}`;
}

export function buildQrisMerchantSnapshot(
  input: QrisMerchantSnapshotInput,
  scope: { businessId?: string | null; outletId?: string | null } = {},
): QrisMerchantSnapshot | null {
  if (!input || typeof input !== "object") return null;
  const nmid = sanitizeQrisNmid(
    input.nmid ?? input.qrisNmid ?? input.qris_nmid ?? (input as any).nmid_only,
  );
  const rawPayload = normalizeQrisPayload(
    firstString(
      input.staticPayload,
      input.qrisStaticPayload,
      input.qris_static_payload,
      input.static_qris_payload,
    ),
  );
  const staticPayload = rawPayload && validateQrisPayload(rawPayload).ok ? rawPayload : "";
  const rawImage = firstString(
    input.staticImageUrl,
    input.qrisStaticImageUrl,
    input.qris_static_image_url,
    input.static_qris_image_url,
  );
  const staticImageUrl =
    rawImage && rawImage.length <= MAX_SNAPSHOT_IMAGE_CHARS ? rawImage : "";
  const merchantName =
    firstString(
      input.qrisMerchantName,
      input.merchantName,
      input.merchant_name,
      input.outletName,
    ) || "KEBABS CHOICE";
  const city = firstString(input.city) || "JAKARTA";
  const conversionMode = normalizeQrisConversionMode(
    input.qris_conversion_mode ?? input.qrisConversionMode ?? input.conversionMode,
    "static_with_amount",
  );
  if (!nmid && !staticPayload && !staticImageUrl) return null;
  return {
    nmid,
    merchantName,
    city,
    staticPayload,
    staticImageUrl,
    conversionMode,
    businessId: scope.businessId ?? null,
    outletId: scope.outletId ?? null,
    updatedAt:
      typeof input.updatedAt === "string" && input.updatedAt
        ? input.updatedAt
        : new Date().toISOString(),
  };
}

function readSnapshotStore(): QrisSnapshotStore {
  const storage = getStorage();
  if (!storage) return { active: null, byScope: {} };
  try {
    const raw = storage.getItem(QRIS_OFFLINE_SNAPSHOT_KEY);
    if (!raw) return { active: null, byScope: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { active: null, byScope: {} };
    return {
      active: parsed.active && typeof parsed.active === "object" ? parsed.active : null,
      byScope:
        parsed.byScope && typeof parsed.byScope === "object" && !Array.isArray(parsed.byScope)
          ? parsed.byScope
          : {},
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return { active: null, byScope: {} };
  }
}

function mergeSnapshots(
  previous: QrisMerchantSnapshot | null | undefined,
  next: QrisMerchantSnapshot,
): QrisMerchantSnapshot {
  if (!previous) return next;
  return {
    ...previous,
    ...next,
    nmid: next.nmid || previous.nmid,
    merchantName:
      next.merchantName && next.merchantName !== "KEBABS CHOICE"
        ? next.merchantName
        : previous.merchantName || next.merchantName,
    city: next.city && next.city !== "JAKARTA" ? next.city : previous.city || next.city,
    staticPayload: next.staticPayload || previous.staticPayload,
    staticImageUrl: next.staticImageUrl || previous.staticImageUrl,
    conversionMode: next.conversionMode || previous.conversionMode,
    updatedAt: next.updatedAt,
  };
}

/**
 * Persist the outlet QRIS merchant snapshot whenever POS syncs online.
 * Returns the stored snapshot (merged with any previous values).
 */
export function saveQrisMerchantSnapshot(
  input: QrisMerchantSnapshotInput,
  scope: { businessId?: string | null; outletId?: string | null } = {},
): QrisMerchantSnapshot | null {
  const storage = getStorage();
  if (!storage) return null;
  const scopeKey = snapshotScopeKey(scope.businessId, scope.outletId);
  const store = readSnapshotStore();
  // Never merge from another outlet's `active` snapshot (anti cross-branch QRIS leak).
  const previous = store.byScope[scopeKey] || null;
  const built = buildQrisMerchantSnapshot(input, scope);
  if (!built) return previous;
  const merged = mergeSnapshots(previous, {
    ...built,
    businessId: scope.businessId ?? built.businessId ?? previous?.businessId ?? null,
    outletId: scope.outletId ?? built.outletId ?? previous?.outletId ?? null,
  });
  const nextStore: QrisSnapshotStore = {
    active: merged,
    byScope: { ...store.byScope, [scopeKey]: merged },
    updatedAt: merged.updatedAt,
  };
  try {
    storage.setItem(QRIS_OFFLINE_SNAPSHOT_KEY, JSON.stringify(nextStore));
  } catch (err) {
    // Quota error (large base64 QR image): retry without the image.
    try {
      const compact = { ...merged, staticImageUrl: "" };
      const compactStore: QrisSnapshotStore = {
        active: compact,
        byScope: { ...store.byScope, [scopeKey]: compact },
        updatedAt: compact.updatedAt,
      };
      storage.setItem(QRIS_OFFLINE_SNAPSHOT_KEY, JSON.stringify(compactStore));
      return compact;
    } catch (retryErr) {
      console.warn("[qris-offline-cache] Failed to persist QRIS snapshot:", err || retryErr);
      return previous;
    }
  }
  return merged;
}

function snapshotFromLegacyPaymentSettings(): QrisMerchantSnapshot | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem("kebabschoicepos_payment_settings");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return buildQrisMerchantSnapshot(parsed, {});
  } catch {
    return null;
  }
}

function mergePartialSnapshots(
  primary: QrisMerchantSnapshot | null,
  fallback: QrisMerchantSnapshot | null,
): QrisMerchantSnapshot | null {
  if (!primary) return fallback;
  if (!fallback) return primary;
  return mergeSnapshots(fallback, primary);
}

/**
 * Read the cached QRIS merchant snapshot strictly for an outlet.
 * When a specific `outletId` is supplied, NEVER falls back to another outlet's snapshot,
 * `store.active` from a different outlet, or the global `kebabschoicepos_payment_settings` key.
 */
export function getQrisMerchantSnapshot(
  outletId?: string | null,
  businessId?: string | null,
): QrisMerchantSnapshot | null {
  const store = readSnapshotStore();
  const cleanOutletId = String(outletId || "").trim();
  const hasSpecificOutlet =
    Boolean(cleanOutletId) && cleanOutletId !== "all" && cleanOutletId !== "default";

  if (hasSpecificOutlet) {
    if (businessId) {
      const exactKey = snapshotScopeKey(businessId, cleanOutletId);
      const exact = store.byScope[exactKey];
      if (exact && String(exact.outletId || "").trim() === cleanOutletId) {
        return exact;
      }
    }
    const matches = Object.values(store.byScope).filter(
      (snap) => snap && String(snap.outletId || "").trim() === cleanOutletId,
    );
    if (matches.length > 0) {
      matches.sort(
        (a, b) =>
          (new Date(b.updatedAt || 0).getTime() || 0) -
          (new Date(a.updatedAt || 0).getTime() || 0),
      );
      return matches[0] || null;
    }
    if (store.active && String(store.active.outletId || "").trim() === cleanOutletId) {
      return store.active;
    }
    return null;
  }

  let fromStore: QrisMerchantSnapshot | null = null;
  if (businessId) {
    const exactKey = snapshotScopeKey(businessId, outletId);
    fromStore = store.byScope[exactKey] || null;
  }
  if (!fromStore && store.active && !store.active.outletId) fromStore = store.active;
  return mergePartialSnapshots(fromStore, snapshotFromLegacyPaymentSettings());
}

/**
 * Remove the cached offline QRIS snapshot for a specific outlet (e.g. when its QRIS is
 * cleared or disabled in HQ so stale credentials cannot be served offline).
 */
export function clearOutletQrisMerchantSnapshot(
  outletId?: string | null,
  businessId?: string | null,
): void {
  const storage = getStorage();
  if (!storage) return;
  const cleanOutletId = String(outletId || "").trim();
  if (!cleanOutletId || cleanOutletId === "all" || cleanOutletId === "default") return;
  const store = readSnapshotStore();
  const nextByScope: Record<string, QrisMerchantSnapshot> = {};
  for (const [key, snap] of Object.entries(store.byScope)) {
    const matchesOutlet = String(snap?.outletId || "").trim() === cleanOutletId;
    const matchesBiz =
      !businessId || String(snap?.businessId || "").trim() === String(businessId).trim();
    if (matchesOutlet && matchesBiz) continue;
    nextByScope[key] = snap;
  }
  const activeMatches =
    store.active &&
    String(store.active.outletId || "").trim() === cleanOutletId &&
    (!businessId || String(store.active.businessId || "").trim() === String(businessId).trim());
  try {
    storage.setItem(
      QRIS_OFFLINE_SNAPSHOT_KEY,
      JSON.stringify({
        active: activeMatches ? null : store.active,
        byScope: nextByScope,
        updatedAt: new Date().toISOString(),
      }),
    );
  } catch {}
}

/** Generate an EMVCo dynamic QRIS payload locally from an NMID (no network). */
export function buildLocalDynamicQrisPayload(params: {
  amount: number;
  orderNumber: string;
  nmid: string;
  merchantName?: string;
  city?: string;
}): string {
  const nmid = sanitizeQrisNmid(params.nmid);
  if (!nmid) {
    throw new Error(
      "NMID QRIS merchant belum diatur atau tidak valid. Atur NMID resmi di Pengaturan Pembayaran outlet.",
    );
  }
  const merchantName = (params.merchantName || "KEBABS CHOICE").toUpperCase().slice(0, 25);
  const city = (params.city || "JAKARTA").toUpperCase().slice(0, 15);
  const amountStr = Math.round(Number(params.amount) || 0).toString();
  let payload = formatTLV("00", "01");
  payload += formatTLV("01", "12");
  const nmidValue =
    formatTLV("00", "ID.CO.QRIS.WWW") + formatTLV("01", nmid) + formatTLV("02", "0204UME");
  payload += formatTLV("51", nmidValue);
  payload += formatTLV("52", "5812");
  payload += formatTLV("53", "360");
  payload += formatTLV("54", amountStr);
  payload += formatTLV("58", "ID");
  payload += formatTLV("59", merchantName);
  payload += formatTLV("60", city);
  payload += formatTLV("61", "12340");
  const addData =
    formatTLV("01", String(params.orderNumber || "POS").slice(0, 25)) + formatTLV("07", "POS01");
  payload += formatTLV("62", addData);
  const stringToSign = payload + "6304";
  return `${stringToSign}${computeCrc16Ccitt(stringToSign)}`;
}

export interface BuildOfflineQrisParams {
  businessId: string;
  outletId?: string | null;
  orderNumber: string;
  amount: number;
  customerName?: string | null;
  merchantName?: string;
  city?: string;
}

/**
 * Build a complete QRIS response 100% on-device from the cached merchant snapshot.
 * Never touches the network. Returns null when no QRIS configuration is cached.
 */
export function buildOfflineQrisResponse(
  params: BuildOfflineQrisParams,
): OfflineQrisResponse | null {
  const amount = Math.round(Number(params.amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const snapshot = getQrisMerchantSnapshot(params.outletId, params.businessId);
  if (!snapshot) return null;

  const timestamp = Date.now();
  const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  const expiresAt = new Date(timestamp + 15 * 60 * 1000).toISOString();
  const merchantName = params.merchantName || snapshot.merchantName || "KEBABS CHOICE";
  const city = params.city || snapshot.city || "JAKARTA";

  if (snapshot.staticPayload && validateQrisPayload(snapshot.staticPayload).ok) {
    const conversionMode = normalizeQrisConversionMode(
      snapshot.conversionMode,
      "static_with_amount",
    );
    if (conversionMode === "static_raw") {
      return {
        external_reference_id: `QRIS-OFFLINE-STATIC-${timestamp}-${randomSuffix}`,
        qris_payload: snapshot.staticPayload,
        amount,
        order_number: params.orderNumber,
        status: "PENDING",
        expires_at: expiresAt,
        merchant_name: merchantName,
        mode: "static",
        conversion_mode: "static_raw",
        auto_amount: false,
        qr_image_url: snapshot.staticImageUrl || undefined,
      };
    }
    let payload = "";
    try {
      payload = applyQrisConversionMode(snapshot.staticPayload, amount, conversionMode);
    } catch {
      payload = "";
    }
    if (!payload) return null;
    return {
      external_reference_id: `QRIS-OFFLINE-STATIC-${timestamp}-${randomSuffix}`,
      qris_payload: payload,
      amount,
      order_number: params.orderNumber,
      status: "PENDING",
      expires_at: expiresAt,
      merchant_name: merchantName,
      mode: "static",
      conversion_mode: conversionMode,
      auto_amount: true,
    };
  }

  if (snapshot.staticImageUrl && !snapshot.nmid) {
    // Static QR image only (no payload text): display the cached image untouched.
    return {
      external_reference_id: `QRIS-OFFLINE-STATIC-${timestamp}-${randomSuffix}`,
      qris_payload: "",
      amount,
      order_number: params.orderNumber,
      status: "PENDING",
      expires_at: expiresAt,
      merchant_name: merchantName,
      mode: "static",
      conversion_mode: "static_raw",
      auto_amount: false,
      qr_image_url: snapshot.staticImageUrl,
    };
  }

  const nmid = sanitizeQrisNmid(snapshot.nmid);
  if (!nmid) return null;
  try {
    const payload = buildLocalDynamicQrisPayload({
      amount,
      orderNumber: params.orderNumber,
      nmid,
      merchantName,
      city,
    });
    return {
      external_reference_id: `QRIS-OFFLINE-${timestamp}-${randomSuffix}`,
      qris_payload: payload,
      amount,
      order_number: params.orderNumber,
      status: "PENDING",
      expires_at: expiresAt,
      merchant_name: merchantName,
    };
  } catch {
    return null;
  }
}

/** Clear the cached snapshot (test helper). */
export function clearQrisMerchantSnapshotForTesting(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(QRIS_OFFLINE_SNAPSHOT_KEY);
  } catch {}
}
