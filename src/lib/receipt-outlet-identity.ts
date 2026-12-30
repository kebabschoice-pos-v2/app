import {
  formatReceiptStoreTitle,
  normalizeReceiptHeaderLabel,
} from "./receipt-format.ts";
import type { ReceiptSettings } from "./receipt-settings-cache.ts";
import {
  getReceiptSettingsCacheKey,
  isLegacyFlagshipFallback,
  RECEIPT_SETTINGS_CACHE_PREFIX,
  resolveActivePosOutletName,
} from "./receipt-settings-cache.ts";

export type ReceiptOutletIdentity = {
  outletId: string | null;
  outletName: string;
  storeTitle: string;
  address: string;
  phone: string;
};

function readLocalStorageItem(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

type OutletRowLike = {
  id?: string;
  name?: string;
  outlet_name?: string;
  address?: string | null;
  phone?: string | null;
};

function readJson(key: string): unknown {
  const raw = readLocalStorageItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function resolveOutletId(
  explicitOutletId?: string | null,
  settings?: Partial<ReceiptSettings> | null,
): string | null {
  const fromExplicit =
    explicitOutletId && explicitOutletId !== "all" && explicitOutletId !== "default"
      ? String(explicitOutletId).trim()
      : "";
  if (fromExplicit) return fromExplicit;
  const fromSettings = settings?.outlet_id ? String(settings.outlet_id).trim() : "";
  if (fromSettings && fromSettings !== "all" && fromSettings !== "default") return fromSettings;
  return (
    readLocalStorageItem("kebabschoicepos_active_outlet_id") ||
    readLocalStorageItem("kebabschoicepos_selected_outlet_id")
  );
}

function findOutletRow(outletId: string | null): OutletRowLike | null {
  if (typeof window === "undefined") return null;

  const activeOutlet = readJson("kebabschoicepos_active_outlet") as OutletRowLike | null;
  if (activeOutlet?.id && (!outletId || activeOutlet.id === outletId)) {
    return activeOutlet;
  }

  const swr = readJson("kebabschoicepos_swr_snapshot_v1") as {
    snapshot?: { outlets?: OutletRowLike[]; assignedOutletId?: string };
  } | null;
  const outlets = swr?.snapshot?.outlets;
  if (Array.isArray(outlets) && outlets.length > 0) {
    const matchId = outletId || swr?.snapshot?.assignedOutletId || "";
    if (matchId) {
      const hit = outlets.find((o) => o?.id === matchId);
      if (hit) return hit;
    }
  }

  const legacySnap = readJson("kebabschoicepos_snapshot") as { outlets?: OutletRowLike[] } | null;
  if (Array.isArray(legacySnap?.outlets) && outletId) {
    const hit = legacySnap.outlets.find((o) => o?.id === outletId);
    if (hit) return hit;
  }

  return activeOutlet;
}

/**
 * Header struk wajib mengikuti cabang POS yang sedang login — bukan teks global HQ/cabang lain
 * yang tertinggal di `receipt_settings.store_name` / cache `kebabschoicepos_receipt_settings_active`.
 */
export function resolveReceiptOutletIdentity(input: {
  settings?: Partial<ReceiptSettings> | null;
  businessId?: string | null;
  outletId?: string | null;
  outletNameHint?: string | null;
  /** `payload.storeName` bila receipt_settings belum punya store_name (preview/cetak cepat). */
  storeNameHint?: string | null;
}): ReceiptOutletIdentity {
  const settings = input.settings || {};
  const outletId = resolveOutletId(input.outletId, settings);
  const outletRow = findOutletRow(outletId);

  const rowName = normalizeReceiptHeaderLabel(
    outletRow?.name || outletRow?.outlet_name || "",
  );
  const hintedName = normalizeReceiptHeaderLabel(input.outletNameHint || "");
  const resolvedName =
    resolveActivePosOutletName(hintedName || rowName, outletId) ||
    rowName ||
    hintedName ||
    "";

  const settingsStoreName = normalizeReceiptHeaderLabel(settings.store_name || "");
  const hintedStoreName = normalizeReceiptHeaderLabel(input.storeNameHint || "");
  const brand =
    normalizeReceiptHeaderLabel(settings.business_name || "Kebab's Choice") ||
    "Kebab's Choice";
  const titleBaseFallback = settingsStoreName || hintedStoreName || brand || "Kebab's Choice";

  const rowAddress = normalizeReceiptHeaderLabel(outletRow?.address || "");
  const rowPhone = normalizeReceiptHeaderLabel(outletRow?.phone || "");

  const settingsAddress = normalizeReceiptHeaderLabel(settings.address || "");
  const settingsPhone = normalizeReceiptHeaderLabel(settings.phone || "");

  // Alamat/telepon cabang lain di receipt_settings tidak boleh menimpa outlet aktif.
  const address = rowAddress || settingsAddress;
  const phone = rowPhone || settingsPhone;

  // Baris outlet aktif mengalahkan store_name cache (cegah header cabang lain).
  // Tanpa baris outlet: pakai store_name cache cabang ini (receipt_settings per outlet).
  let storeTitle: string;
  if (rowName) {
    storeTitle = formatReceiptStoreTitle(titleBaseFallback, resolvedName || rowName);
  } else if (settingsStoreName) {
    storeTitle = settingsStoreName;
  } else {
    storeTitle = formatReceiptStoreTitle(hintedStoreName || brand, resolvedName || null);
  }

  return {
    outletId,
    outletName: resolvedName,
    storeTitle,
    address,
    phone,
  };
}

/** Bersihkan cache receipt_settings yang bukan milik cabang aktif (gisiran login / ganti outlet). */
export function purgeReceiptSettingsCachesExcept(input: {
  businessId?: string | null;
  outletId?: string | null;
}): void {
  if (typeof window === "undefined") return;
  const biz = String(input.businessId || localStorage.getItem("kebabschoicepos_active_business_id") || "").trim();
  const outlet = String(
    input.outletId ||
      localStorage.getItem("kebabschoicepos_active_outlet_id") ||
      "",
  ).trim();

  try {
    localStorage.removeItem("kebabschoicepos_receipt_settings_active");
    if (biz && outlet) {
      const keepBranch = getReceiptSettingsCacheKey(biz, outlet);
      const keepHq =
        getReceiptSettingsCacheKey(biz, null) ||
        getReceiptSettingsCacheKey(biz, "default");
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(RECEIPT_SETTINGS_CACHE_PREFIX)) continue;
        if (key === keepBranch || key === keepHq) continue;
        if (!key.includes(`_${biz}_`)) continue;
        localStorage.removeItem(key);
      }
    }
  } catch (err) {
    console.warn("[receipt-outlet-identity] purgeReceiptSettingsCachesExcept:", err);
  }
}

export function outletRowNameLooksStaleVsActive(name?: string | null): boolean {
  const n = normalizeReceiptHeaderLabel(name);
  if (!n) return false;
  return isLegacyFlagshipFallback(n);
}