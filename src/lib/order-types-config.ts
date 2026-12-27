/**
 * v2.0.133 (Fitur A): Konfigurasi Tipe Pesanan Aktif (Channel POS) per cabang.
 *
 * Modul murni tanpa import lain supaya bisa dipakai di HQ (OutletManagement,
 * outlet.service), POS (KebabsChoicePOSApp), dan tes unit. Disimpan di
 * `outlets.settings.operational.order_types_config` lewat
 * `buildOperationalSettingsPatch` (lihat outlet-operational-config.ts).
 *
 * Aturan:
 * - Bila config belum ada / rusak → fallback SEMUA channel aktif (perilaku lama).
 * - Minimal 1 channel harus aktif; simpan daftar kosong → fallback semua aktif.
 * - Channel yang dinonaktifkan hanya menyembunyikan tombol di POS; transaksi
 *   historis (laporan, dashboard, alokasi dana) tetap ditampilkan apa adanya.
 */
export type OrderTypeKey =
  | "take_away"
  | "dine_in"
  | "delivery"
  | "whatsapp"
  | "gofood"
  | "grabfood"
  | "shopeefood";

export type OrderTypeGroup = "regular" | "ojol";

export interface OrderTypeDefinition {
  key: OrderTypeKey;
  label: string;
  hint: string;
  group: OrderTypeGroup;
  /** true untuk tipe yang lazim dipakai default saat sesi kasir di-reset. */
  preferredDefault?: boolean;
}

export const ORDER_TYPE_DEFINITIONS: readonly OrderTypeDefinition[] = [
  { key: "take_away", label: "Take Away", hint: "Pesanan dibungkus untuk dibawa pulang.", group: "regular", preferredDefault: true },
  { key: "dine_in", label: "Dine In", hint: "Makan di tempat / meja cabang.", group: "regular" },
  { key: "delivery", label: "Delivery", hint: "Diantar langsung oleh kurir cabang.", group: "regular" },
  { key: "whatsapp", label: "WhatsApp", hint: "Pesanan via chat WhatsApp (tagihan / QRIS).", group: "regular" },
  { key: "gofood", label: "GoFood", hint: "Pesanan marketplace GoFood.", group: "ojol" },
  { key: "grabfood", label: "GrabFood", hint: "Pesanan marketplace GrabFood.", group: "ojol" },
  { key: "shopeefood", label: "ShopeeFood", hint: "Pesanan marketplace ShopeeFood.", group: "ojol" },
] as const;

export const ALL_ORDER_TYPE_KEYS: readonly OrderTypeKey[] = ORDER_TYPE_DEFINITIONS.map((d) => d.key);

export const ORDER_TYPE_LABELS: Record<OrderTypeKey, string> = ORDER_TYPE_DEFINITIONS.reduce(
  (acc, d) => {
    acc[d.key] = d.label;
    return acc;
  },
  {} as Record<OrderTypeKey, string>,
);

export interface OrderTypesConfig {
  /** Daftar key channel yang AKTIF, urut sesuai definisi master. */
  enabled: OrderTypeKey[];
}

export interface OrderTypesValidationResult {
  valid: boolean;
  reason?: string;
}

export function createDefaultOrderTypesConfig(): OrderTypesConfig {
  return { enabled: [...ALL_ORDER_TYPE_KEYS] };
}

export const DEFAULT_ORDER_TYPES_CONFIG: OrderTypesConfig = createDefaultOrderTypesConfig();

const KEY_SET = new Set<string>(ALL_ORDER_TYPE_KEYS);

const KEY_ALIASES: Record<string, OrderTypeKey> = {
  takeaway: "take_away",
  "take-away": "take_away",
  "take away": "take_away",
  take_away: "take_away",
  dinein: "dine_in",
  "dine-in": "dine_in",
  "dine in": "dine_in",
  dine_in: "dine_in",
  delivery: "delivery",
  wa: "whatsapp",
  "whats app": "whatsapp",
  whatsapp: "whatsapp",
  go_food: "gofood",
  "go-food": "gofood",
  "go food": "gofood",
  gofood: "gofood",
  grab_food: "grabfood",
  "grab-food": "grabfood",
  "grab food": "grabfood",
  grabfood: "grabfood",
  shopee_food: "shopeefood",
  "shopee-food": "shopeefood",
  "shopee food": "shopeefood",
  shopeefood: "shopeefood",
};

/** Normalisasi sembarang string ke key channel kanonik, atau null bila tak dikenal. */
export function normalizeOrderTypeKey(raw: unknown): OrderTypeKey | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim().toLowerCase();
  if (!text) return null;
  if (KEY_SET.has(text)) return text as OrderTypeKey;
  const compact = text.replace(/[\s-]+/g, "_");
  if (KEY_SET.has(compact)) return compact as OrderTypeKey;
  return KEY_ALIASES[text] ?? KEY_ALIASES[compact] ?? null;
}

function normalizeEnabledList(rawList: unknown[]): OrderTypeKey[] {
  const picked = new Set<OrderTypeKey>();
  for (const item of rawList) {
    // Dukung bentuk string maupun objek { key, enabled }.
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const o = item as Record<string, unknown>;
      if (o.enabled === false) continue;
      const key = normalizeOrderTypeKey(o.key ?? o.id ?? o.type ?? o.channel);
      if (key) picked.add(key);
      continue;
    }
    const key = normalizeOrderTypeKey(item);
    if (key) picked.add(key);
  }
  // Urutkan sesuai definisi master agar tampilan stabil.
  return ALL_ORDER_TYPE_KEYS.filter((k) => picked.has(k));
}

/**
 * Baca konfigurasi dari JSON tersimpan. Bentuk yang diterima:
 * - `{ enabled: ["take_away", "dine_in"] }`
 * - `{ enabled: [{ key: "take_away", enabled: true }, ...] }`
 * - array langsung `["take_away", ...]`
 * Bila kosong / rusak / tidak ada key valid → fallback SEMUA channel aktif.
 */
export function parseOrderTypesConfig(raw: unknown): OrderTypesConfig {
  const fallback = createDefaultOrderTypesConfig();
  if (raw === null || raw === undefined) return fallback;
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (Array.isArray(o.enabled)) list = o.enabled;
    else if (Array.isArray(o.enabled_types)) list = o.enabled_types;
    else if (Array.isArray(o.channels)) list = o.channels;
  }
  if (!list) return fallback;
  const normalized = normalizeEnabledList(list);
  if (normalized.length === 0) return fallback;
  return { enabled: normalized };
}

/** Daftar channel aktif (selalu minimal 1; fallback semua aktif). */
export function resolveEnabledOrderTypes(config: unknown): OrderTypeKey[] {
  const parsed = parseOrderTypesConfig(config);
  return parsed.enabled.length > 0 ? parsed.enabled : [...ALL_ORDER_TYPE_KEYS];
}

export function isOrderTypeEnabled(config: unknown, key: unknown): boolean {
  const normalized = normalizeOrderTypeKey(key);
  if (!normalized) return false;
  return resolveEnabledOrderTypes(config).includes(normalized);
}

export function validateOrderTypesConfig(config: unknown): OrderTypesValidationResult {
  if (!config || typeof config !== "object") {
    return { valid: false, reason: "Konfigurasi tipe pesanan tidak valid." };
  }
  const enabled = (config as OrderTypesConfig).enabled;
  if (!Array.isArray(enabled)) {
    return { valid: false, reason: "Daftar tipe pesanan aktif tidak ditemukan." };
  }
  const normalized = normalizeEnabledList(enabled);
  if (normalized.length === 0) {
    return { valid: false, reason: "Minimal 1 tipe pesanan harus aktif." };
  }
  return { valid: true };
}

/** Nyala/matikan satu channel. Menolak mematikan channel aktif terakhir (tetap minimal 1). */
export function setOrderTypeEnabled(
  config: unknown,
  key: unknown,
  enabled: boolean,
): OrderTypesConfig {
  const normalized = normalizeOrderTypeKey(key);
  const current = resolveEnabledOrderTypes(config);
  if (!normalized) return { enabled: current };
  const next = new Set<OrderTypeKey>(current);
  if (enabled) {
    next.add(normalized);
  } else {
    if (next.size <= 1) return { enabled: current };
    next.delete(normalized);
  }
  return { enabled: ALL_ORDER_TYPE_KEYS.filter((k) => next.has(k)) };
}

export function toggleOrderType(config: unknown, key: unknown): OrderTypesConfig {
  const normalized = normalizeOrderTypeKey(key);
  if (!normalized) return { enabled: resolveEnabledOrderTypes(config) };
  return setOrderTypeEnabled(config, normalized, !isOrderTypeEnabled(config, normalized));
}

/**
 * Pilih tipe pesanan default untuk sesi kasir berikutnya:
 * 1) `preferred` bila masih aktif, 2) `take_away` bila aktif,
 * 3) channel aktif pertama, 4) fallback `take_away`.
 */
export function pickDefaultOrderType(
  configOrEnabled: unknown,
  preferred?: string | null,
): OrderTypeKey {
  const enabled = Array.isArray(configOrEnabled)
    ? normalizeEnabledList(configOrEnabled)
    : resolveEnabledOrderTypes(configOrEnabled);
  const list = enabled.length > 0 ? enabled : [...ALL_ORDER_TYPE_KEYS];
  const pref = normalizeOrderTypeKey(preferred);
  if (pref && list.includes(pref)) return pref;
  if (list.includes("take_away")) return "take_away";
  return list[0] ?? "take_away";
}

/** Ringkasan untuk HQ: label aktif & nonaktif. */
export function summarizeOrderTypes(config: unknown): {
  enabled: OrderTypeKey[];
  disabled: OrderTypeKey[];
  enabledLabels: string[];
  disabledLabels: string[];
} {
  const enabled = resolveEnabledOrderTypes(config);
  const disabled = ALL_ORDER_TYPE_KEYS.filter((k) => !enabled.includes(k));
  return {
    enabled,
    disabled,
    enabledLabels: enabled.map((k) => ORDER_TYPE_LABELS[k]),
    disabledLabels: disabled.map((k) => ORDER_TYPE_LABELS[k]),
  };
}

/**
 * Bentuk grid rapi 1–4 kolom sesuai jumlah channel aktif.
 * Kembalikan literal lengkap (bukan template) agar dipindai Tailwind v4.
 */
export function orderTypeGridColumnsClass(count: number): string {
  const n = Math.max(1, Math.min(4, Math.floor(count) || 1));
  if (n <= 1) return "grid-cols-1";
  if (n === 2) return "grid-cols-2";
  if (n === 3) return "grid-cols-3";
  return "grid-cols-4";
}

/** Grid tipe pesanan di modal POS: 3 kolom di HP, 4 kolom dari sm ke atas (hingga 4 channel). */
export function orderTypeGridResponsiveClass(count: number): string {
  const n = Math.max(1, Math.min(4, Math.floor(count) || 1));
  if (n <= 1) return "grid-cols-1";
  if (n === 2) return "grid-cols-2";
  if (n === 3) return "grid-cols-3";
  return "grid-cols-3 sm:grid-cols-4";
}
