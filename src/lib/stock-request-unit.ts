/**
 * v2.0.149: Satuan permintaan stok otomatis mengikuti satuan kemasan gudang
 * (warehouse/purchase unit) bahan baku. Murni tanpa import agar bisa dipakai
 * POS, HQ, dan tes integrasi.
 *
 * Model data inventori live: `unit` (satuan stok dasar/resep) +
 * `yield_per_unit` + `yield_unit` (satuan kemasan/pembelian, mis. Tortilla
 * 1 pack = 20 pcs, Daging Kebab 1 tiang = 2.000 gram).
 * Tidak ada kolom purchase_unit/pack_unit terpisah, sehingga `yield_unit`
 * adalah satuan pembelian gudang bila yield_per_unit > 1 dan berbeda dari
 * satuan dasar; bila tidak ada/tidak valid fallback ke satuan dasar.
 */

export type StockRequestUnitItem = {
  name?: string | null;
  unit?: string | null;
  yield_per_unit?: number | null;
  yield_unit?: string | null;
  purchase_unit?: string | null;
  pack_unit?: string | null;
  unit_beli?: string | null;
  satuan_beli?: string | null;
};

const UNIT_ALIASES: Record<string, string> = {
  gr: "gram",
  gram: "gram",
  g: "gram",
  kg: "kg",
  ml: "ml",
  mililiter: "ml",
  liter: "liter",
  l: "liter",
  pcs: "pcs",
  pack: "pack",
  pak: "pack",
  tiang: "tiang",
  dirigen: "dirigen",
  lembar: "lembar",
  porsi: "porsi",
  dus: "dus",
  pouch: "pouch",
  botol: "botol",
};

const METRIC_SMALL = new Set(["gram", "ml"]);
const BULK_UNITS = new Set(["pack", "tiang", "dirigen", "pcs", "lembar", "porsi", "kg", "liter", "dus", "pouch", "botol"]);

export function normalizeWarehouseUnit(value?: string | null): string {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  return UNIT_ALIASES[raw] || raw;
}

/** True when a yield conversion represents a real multi-base-unit package. */
export function hasWarehousePackConversion(item: StockRequestUnitItem | null | undefined): boolean {
  if (!item) return false;
  const yieldPerUnit = Number(item.yield_per_unit);
  if (!Number.isFinite(yieldPerUnit) || yieldPerUnit <= 1) return false;
  const yieldUnit = normalizeWarehouseUnit(item.yield_unit);
  if (!yieldUnit) return false;
  const baseUnit = normalizeWarehouseUnit(item.unit);
  return !baseUnit || yieldUnit !== baseUnit;
}

/** Satuan kemasan/pembelian gudang (mis. pack, tiang) atau satuan dasar bila tidak ada. */
export function resolveDefaultStockRequestUnit(item: StockRequestUnitItem | null | undefined): string {
  if (!item) return "pcs";
  const baseUnit = String(item.unit || "").trim() || "pcs";
  const explicitPurchase =
    String(item.purchase_unit || item.pack_unit || item.unit_beli || item.satuan_beli || "").trim();
  if (explicitPurchase) return explicitPurchase;
  if (hasWarehousePackConversion(item)) return String(item.yield_unit).trim();
  return baseUnit;
}

export type StockRequestConversionInfo = {
  /** Base-stock quantity equal to `requestQty` in the selected request unit. */
  baseQuantity: number;
  baseUnit: string;
  /** Short realtime display, e.g. "3 pack = 60 pcs" or "2 tiang = 4.000 gram". */
  label: string;
  /** True when the request unit is the warehouse package unit of this item. */
  isWarehouseUnit: boolean;
};

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 1000) / 1000;
  return rounded.toLocaleString("id-ID", {
    maximumFractionDigits: 3,
  });
}

function unitDistance(base: string, selected: string): "divide" | "multiply" | "same" {
  if (base === selected) return "same";
  // gram/ml base with bulk package unit: request in tiang/pack = qty * yieldPerUnit base.
  if (METRIC_SMALL.has(base) && BULK_UNITS.has(selected)) return "multiply";
  // pcs base with pack unit: request in pack = qty * yieldPerUnit pcs.
  if (base === "pcs" && (selected === "pack" || selected === "pcs")) return "multiply";
  // bulk unit base with small unit selected: request in gram = qty * yieldPerUnit base bulk.
  if (BULK_UNITS.has(base) && (METRIC_SMALL.has(selected) || selected === "pcs")) return "multiply";
  return "same";
}

/**
 * Real-time conversion info for the stock request form, using the same yield
 * factor as HQ inventory / BOM conversion:
 *  - `yield_unit` is the package unit, `yield_per_unit` is base units per package.
 *  - 3 pack (pack = 20 pcs) → 60 pcs
 *  - 2 tiang (tiang = 2.000 gram) → 4.000 gram
 */
export function describeStockRequestConversion(input: {
  item: StockRequestUnitItem | null | undefined;
  requestQty: number | string | null | undefined;
  requestUnit?: string | null;
}): StockRequestConversionInfo | null {
  const item = input.item;
  if (!item) return null;
  const qty = Number(input.requestQty);
  if (!Number.isFinite(qty) || qty <= 0) return null;

  const baseRaw = String(item.unit || "pcs").trim();
  const baseUnit = normalizeWarehouseUnit(baseRaw) || "pcs";
  const selectedRaw = String(input.requestUnit || resolveDefaultStockRequestUnit(item)).trim();
  const selectedUnit = normalizeWarehouseUnit(selectedRaw) || baseUnit;
  const yieldPerUnit = Number(item.yield_per_unit);
  const yieldUnitNorm = normalizeWarehouseUnit(item.yield_unit);
  const defaultWarehouseUnit = normalizeWarehouseUnit(resolveDefaultStockRequestUnit(item));
  const isWarehouseUnit = Boolean(selectedUnit === defaultWarehouseUnit && hasWarehousePackConversion(item));

  const sameUnit = selectedUnit === baseUnit;
  let baseQuantity = qty;
  if (!sameUnit) {
    if (!Number.isFinite(yieldPerUnit) || yieldPerUnit <= 0) {
      // No conversion configured: keep requested quantity in base units (never invent a factor).
      baseQuantity = qty;
    } else if (defaultWarehouseUnit && selectedUnit === defaultWarehouseUnit) {
      // Request in warehouse package unit → multiply by yield_per_unit to base units.
      baseQuantity = qty * yieldPerUnit;
    } else if (yieldUnitNorm && yieldUnitNorm === selectedUnit) {
      baseQuantity = qty * yieldPerUnit;
    } else if (yieldUnitNorm && yieldUnitNorm === baseUnit) {
      baseQuantity = qty / yieldPerUnit;
    } else {
      baseQuantity = qty;
    }
  }

  const label =
    selectedUnit === baseUnit
      ? `${formatQty(qty)} ${selectedRaw || baseRaw}`
      : `${formatQty(qty)} ${selectedRaw || selectedUnit} = ${formatQty(baseQuantity)} ${baseRaw}`;

  return {
    baseQuantity: Math.round(baseQuantity * 1000) / 1000,
    baseUnit: baseRaw,
    label,
    isWarehouseUnit,
  };
}

/** True when the item has a warehouse package unit differing from its base unit. */
export function shouldAutoDefaultWarehouseUnit(item: StockRequestUnitItem | null | undefined): boolean {
  return hasWarehousePackConversion(item);
}

/**
 * Converts a branch stock-request quantity (expressed in the requested unit,
 * e.g. "3 pack") into the base inventory unit of the warehouse item (e.g.
 * "60 pcs") so that HQ approval deducts central stock and adds branch stock
 * using the exact same yield conversion factor as HQ inventory/BOM.
 */
export function convertStockRequestQuantityToBase(input: {
  item: StockRequestUnitItem | null | undefined;
  requestQty: number | string | null | undefined;
  requestUnit?: string | null;
}): { quantity: number; unit: string; requestQty: number; requestUnit: string; label: string } {
  const qty = Number(input.requestQty);
  const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
  const item = input.item;
  const baseRaw = String(item?.unit || "pcs").trim() || "pcs";
  const baseNorm = normalizeWarehouseUnit(baseRaw);
  const requestRaw = String(input.requestUnit || resolveDefaultStockRequestUnit(item)).trim() || baseNorm;
  const requestNorm = normalizeWarehouseUnit(requestRaw);
  const yieldPerUnit = Number(item?.yield_per_unit);
  const yieldNorm = normalizeWarehouseUnit(item?.yield_unit);
  const defaultWarehouse = normalizeWarehouseUnit(resolveDefaultStockRequestUnit(item));

  let quantity = safeQty;
  if (requestNorm && baseNorm && requestNorm !== baseNorm) {
    if (Number.isFinite(yieldPerUnit) && yieldPerUnit > 0) {
      const isWarehousePackage =
        requestNorm === defaultWarehouse ||
        (yieldNorm && requestNorm === yieldNorm) ||
        requestNorm === "pack" ||
        requestNorm === "pak" ||
        requestNorm === "tiang" ||
        requestNorm === "dirigen";
      const baseIsSmall = METRIC_SMALL.has(baseNorm);
      const reqIsSmall = METRIC_SMALL.has(requestNorm);
      if (isWarehousePackage && (baseIsSmall || baseNorm === "pcs" || BULK_UNITS.has(baseNorm))) {
        quantity = safeQty * yieldPerUnit;
      } else if (reqIsSmall && baseNorm === "kg" && requestNorm === "gram") {
        quantity = safeQty / 1000;
      } else if (reqIsSmall && baseNorm === "liter" && requestNorm === "ml") {
        quantity = safeQty / 1000;
      } else if (requestNorm === "kg" && baseNorm === "gram") {
        quantity = safeQty * 1000;
      } else if (requestNorm === "liter" && baseNorm === "ml") {
        quantity = safeQty * 1000;
      }
    } else if (requestNorm === "kg" && baseNorm === "gram") {
      quantity = safeQty * 1000;
    } else if (requestNorm === "gram" && baseNorm === "kg") {
      quantity = safeQty / 1000;
    } else if (requestNorm === "liter" && baseNorm === "ml") {
      quantity = safeQty * 1000;
    } else if (requestNorm === "ml" && baseNorm === "liter") {
      quantity = safeQty / 1000;
    }
  }
  quantity = Math.round(quantity * 1000) / 1000;
  return {
    quantity,
    unit: baseRaw,
    requestQty: safeQty,
    requestUnit: requestRaw,
    label: `${formatQty(safeQty)} ${requestRaw} = ${formatQty(quantity)} ${baseRaw}`,
  };
}
