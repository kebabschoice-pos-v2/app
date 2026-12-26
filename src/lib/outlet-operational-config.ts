import {
  DEFAULT_LOYALTY_CONFIG,
  parseLoyaltyConfig,
  type LoyaltyConfig,
} from "@/lib/loyalty-voucher";
import {
  createDefaultOrderTypesConfig,
  parseOrderTypesConfig,
  type OrderTypesConfig,
} from "@/lib/order-types-config";

export type { LoyaltyConfig, OrderTypesConfig };

export type OutletMode = "quick_service" | "cafe_dine_in";

export type OjolCommissionConfig = {
  gofood: number;
  grabfood: number;
  shopeefood: number;
};

export type OutletOperationalConfig = {
  outlet_mode: OutletMode;
  enable_blind_close: boolean;
  enable_kitchen_ticket: boolean;
  enable_table_management: boolean;
  enable_split_bill: boolean;
  enable_kds: boolean;
  enable_loyalty_vouchers: boolean;
  loyalty_config: LoyaltyConfig;
  ojol_commission_config: OjolCommissionConfig;
  /** v2.0.133: channel POS yang aktif untuk cabang ini (default: semua aktif). */
  order_types_config: OrderTypesConfig;
};

export const DEFAULT_OJOL_COMMISSION: OjolCommissionConfig = {
  gofood: 20,
  grabfood: 20,
  shopeefood: 20,
};

export const DEFAULT_OUTLET_OPERATIONAL_CONFIG: OutletOperationalConfig = {
  outlet_mode: "quick_service",
  enable_blind_close: false,
  enable_kitchen_ticket: false,
  enable_table_management: false,
  enable_split_bill: false,
  enable_kds: false,
  enable_loyalty_vouchers: false,
  loyalty_config: { ...DEFAULT_LOYALTY_CONFIG },
  ojol_commission_config: { ...DEFAULT_OJOL_COMMISSION },
  order_types_config: createDefaultOrderTypesConfig(),
};

const OUTLET_MODE_SET = new Set<OutletMode>(["quick_service", "cafe_dine_in"]);

export const OUTLET_OPERATIONAL_CACHE_KEY = "kebabschoicepos_outlet_operational_cache_v1";

function toBool(v: unknown, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (v === "true" || v === 1 || v === "1") return true;
  if (v === "false" || v === 0 || v === "0") return false;
  return fallback;
}

function toPercent(v: unknown, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(100, Math.round(n * 100) / 100);
}

export function parseOjolCommissionConfig(raw: unknown): OjolCommissionConfig {
  const base = { ...DEFAULT_OJOL_COMMISSION };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const o = raw as Record<string, unknown>;
  return {
    gofood: toPercent(o.gofood, base.gofood),
    grabfood: toPercent(o.grabfood, base.grabfood),
    shopeefood: toPercent(o.shopeefood, base.shopeefood),
  };
}

export function parseOutletMode(raw: unknown): OutletMode {
  const s = String(raw || "").trim() as OutletMode;
  return OUTLET_MODE_SET.has(s) ? s : "quick_service";
}

/**
 * Reads operational flags from DB columns with graceful fallback to outlets.settings.*
 * when migrations have not been applied in production yet.
 */
export function parseOutletOperationalConfig(row: unknown): OutletOperationalConfig {
  if (!row || typeof row !== "object") {
    return { ...DEFAULT_OUTLET_OPERATIONAL_CONFIG };
  }
  const r = row as Record<string, unknown>;
  const settings =
    r.settings && typeof r.settings === "object" && !Array.isArray(r.settings)
      ? (r.settings as Record<string, unknown>)
      : {};
  const nested =
    settings.operational && typeof settings.operational === "object" && !Array.isArray(settings.operational)
      ? (settings.operational as Record<string, unknown>)
      : {};

  const pick = (key: string) =>
    r[key] !== undefined && r[key] !== null
      ? r[key]
      : settings[key] !== undefined
        ? settings[key]
        : nested[key];

  return {
    outlet_mode: parseOutletMode(pick("outlet_mode")),
    enable_blind_close: toBool(pick("enable_blind_close"), false),
    enable_kitchen_ticket: toBool(pick("enable_kitchen_ticket"), false),
    enable_table_management: toBool(pick("enable_table_management"), false),
    enable_split_bill: toBool(pick("enable_split_bill"), false),
    enable_kds: toBool(pick("enable_kds"), false),
    enable_loyalty_vouchers: toBool(pick("enable_loyalty_vouchers"), false),
    loyalty_config: parseLoyaltyConfig(pick("loyalty_config") ?? settings.loyalty_config),
    ojol_commission_config: parseOjolCommissionConfig(
      pick("ojol_commission_config") ?? settings.ojol_commission_config,
    ),
    order_types_config: parseOrderTypesConfig(
      pick("order_types_config") ?? settings.order_types_config,
    ),
  };
}

/** Cafe preset: turn on wave-2 features by default (still editable per toggle). */
export function cafeDineInPresetOverrides(): Partial<OutletOperationalConfig> {
  return {
    outlet_mode: "cafe_dine_in",
    enable_kitchen_ticket: true,
    enable_table_management: true,
    enable_split_bill: true,
  };
}

export function buildOperationalSettingsPatch(
  currentSettings: Record<string, unknown> | null | undefined,
  config: Partial<OutletOperationalConfig>,
): Record<string, unknown> {
  const base =
    currentSettings && typeof currentSettings === "object" && !Array.isArray(currentSettings)
      ? { ...currentSettings }
      : {};
  const operational = {
    ...(typeof base.operational === "object" && base.operational && !Array.isArray(base.operational)
      ? (base.operational as Record<string, unknown>)
      : {}),
    ...config,
  };
  return {
    ...base,
    operational,
    outlet_mode: config.outlet_mode ?? operational.outlet_mode ?? base.outlet_mode,
    enable_blind_close: config.enable_blind_close ?? operational.enable_blind_close,
    enable_kitchen_ticket: config.enable_kitchen_ticket ?? operational.enable_kitchen_ticket,
    enable_table_management: config.enable_table_management ?? operational.enable_table_management,
    enable_split_bill: config.enable_split_bill ?? operational.enable_split_bill,
    enable_kds: config.enable_kds ?? operational.enable_kds,
    enable_loyalty_vouchers:
      config.enable_loyalty_vouchers ?? operational.enable_loyalty_vouchers,
    loyalty_config: config.loyalty_config ?? operational.loyalty_config ?? base.loyalty_config,
    ojol_commission_config:
      config.ojol_commission_config ??
      operational.ojol_commission_config ??
      base.ojol_commission_config,
    order_types_config:
      config.order_types_config ??
      operational.order_types_config ??
      base.order_types_config,
  };
}

export function cacheOutletOperationalMap(
  outlets: Array<{ id: string } & Partial<OutletOperationalConfig>>,
): void {
  if (typeof window === "undefined") return;
  try {
    const map: Record<string, OutletOperationalConfig> = {};
    for (const o of outlets) {
      if (!o?.id) continue;
      map[o.id] = parseOutletOperationalConfig(o);
    }
    localStorage.setItem(OUTLET_OPERATIONAL_CACHE_KEY, JSON.stringify(map));
  } catch {
    /* non-blocking */
  }
}

export function getCachedOutletOperationalConfig(outletId: string | null | undefined): OutletOperationalConfig {
  if (!outletId || typeof window === "undefined") {
    return { ...DEFAULT_OUTLET_OPERATIONAL_CONFIG };
  }
  try {
    const raw = localStorage.getItem(OUTLET_OPERATIONAL_CACHE_KEY);
    if (!raw) return { ...DEFAULT_OUTLET_OPERATIONAL_CONFIG };
    const map = JSON.parse(raw) as Record<string, OutletOperationalConfig>;
    const hit = map[outletId];
    if (!hit) return { ...DEFAULT_OUTLET_OPERATIONAL_CONFIG };
    return {
      ...DEFAULT_OUTLET_OPERATIONAL_CONFIG,
      ...hit,
      ojol_commission_config: parseOjolCommissionConfig(hit.ojol_commission_config),
      loyalty_config: parseLoyaltyConfig(hit.loyalty_config),
      outlet_mode: parseOutletMode(hit.outlet_mode),
      order_types_config: parseOrderTypesConfig(hit.order_types_config),
    };
  } catch {
    return { ...DEFAULT_OUTLET_OPERATIONAL_CONFIG };
  }
}

/** True bila minimal satu cabang di cache lokal mengaktifkan KDS (untuk pintasan HQ). */
export function anyCachedOutletHasKds(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = localStorage.getItem(OUTLET_OPERATIONAL_CACHE_KEY);
    if (!raw) return false;
    const map = JSON.parse(raw) as Record<string, Partial<OutletOperationalConfig>>;
    return Object.values(map).some((c) => c?.enable_kds === true);
  } catch {
    return false;
  }
}
