/** Normalisasi satuan inventori/resep untuk tampilan konversi & ekuivalen stok. */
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
  tiang: "tiang",
  dirigen: "dirigen",
  lembar: "lembar",
  porsi: "porsi",
};

export function normalizeYieldUnit(value?: string | null): string {
  const unit = (value || "").toLowerCase().trim();
  return UNIT_ALIASES[unit] || unit;
}

const METRIC_SMALL = new Set(["gram", "ml"]);
const BULK_UNITS = new Set(["pack", "tiang", "dirigen", "pcs", "lembar", "porsi", "kg", "liter"]);

function isMetricSmall(unit: string): boolean {
  return METRIC_SMALL.has(unit);
}

function isBulkUnit(unit: string): boolean {
  return BULK_UNITS.has(unit);
}

export type YieldDisplayItem = {
  stock?: number | null;
  unit?: string | null;
  yield_per_unit?: number | null;
  yield_unit?: string | null;
};

/** Label definisi konversi, mis. `1 tiang = 2.000 gr` atau `1 pack = 20 pcs`. */
export function formatYieldDefinitionLabel(item: YieldDisplayItem): string | null {
  const y = Number(item.yield_per_unit);
  if (!Number.isFinite(y) || y <= 0) return null;

  const stockUnit = normalizeYieldUnit(item.unit);
  const yieldUnit = normalizeYieldUnit(item.yield_unit);
  if (!stockUnit || !yieldUnit) return null;

  const qtyLabel = y.toLocaleString("id-ID");

  // Stok dicatat dalam gram/ml, satuan resep adalah kemasan (tiang/dirigen/pack).
  if (isMetricSmall(stockUnit) && isBulkUnit(yieldUnit)) {
    const stockLabel = stockUnit === "gram" && (item.unit || "").toLowerCase() === "gr" ? "gr" : item.unit || stockUnit;
    return `1 ${yieldUnit} = ${qtyLabel} ${stockLabel}`;
  }

  // Stok eceran pcs, kemasan resep pack (mis. Tortilla 500 pcs, 1 pack = 20 pcs).
  if (stockUnit === "pcs" && yieldUnit === "pack") {
    return `1 ${item.yield_unit || yieldUnit} = ${qtyLabel} ${item.unit || stockUnit}`;
  }

  return `1 ${item.unit || stockUnit} = ${qtyLabel} ${item.yield_unit || yieldUnit}`;
}

/** Jumlah ekuivalen di satuan resep untuk baris stok (dibagi atau dikali sesuai arah konversi). */
export function computeStockYieldEquivalent(
  item: YieldDisplayItem,
): { quantity: number; unit: string } | null {
  const y = Number(item.yield_per_unit);
  const stock = Number(item.stock);
  if (!Number.isFinite(y) || y <= 0 || !Number.isFinite(stock) || stock <= 0) return null;

  const stockUnit = normalizeYieldUnit(item.unit);
  const yieldUnit = normalizeYieldUnit(item.yield_unit);
  if (!yieldUnit) return null;

  if (stockUnit === yieldUnit) return null;

  // gram/ml → tiang|dirigen|pack: bagi (20.000 gr ÷ 2.000 = 10 tiang).
  if (isMetricSmall(stockUnit) && isBulkUnit(yieldUnit)) {
    return {
      quantity: Math.round((stock / y) * 100) / 100,
      unit: item.yield_unit || yieldUnit,
    };
  }

  // Stok eceran pcs → kemasan pack (500 pcs ÷ 20 = 25 pack).
  if (stockUnit === "pcs" && yieldUnit === "pack") {
    return {
      quantity: Math.round((stock / y) * 100) / 100,
      unit: item.yield_unit || yieldUnit,
    };
  }

  // pack/pcs → gram/pcs resep: kalikan (5 pack × 20 = 100 pcs).
  if (isBulkUnit(stockUnit) && (isMetricSmall(yieldUnit) || yieldUnit === "pcs")) {
    return {
      quantity: Math.round(stock * y),
      unit: item.yield_unit || yieldUnit,
    };
  }

  return null;
}

/** Sembunyikan label konversi redundan (mis. 1 pcs = 1 pcs). */
export function shouldShowYieldDefinitionLabel(item: YieldDisplayItem): boolean {
  const label = formatYieldDefinitionLabel(item);
  if (!label) return false;
  const y = Number(item.yield_per_unit);
  if (!(y > 1)) return false;
  const stockUnit = normalizeYieldUnit(item.unit);
  const yieldUnit = normalizeYieldUnit(item.yield_unit);
  if (stockUnit && yieldUnit && stockUnit === yieldUnit) return false;
  return true;
}

export function shouldShowYieldConversionFields(
  stockUnit: string,
  yieldPerUnit?: number | null,
  yieldUnit?: string | null,
): boolean {
  const stockN = normalizeYieldUnit(stockUnit);
  const recipeN = normalizeYieldUnit(yieldUnit);
  const y = Number(yieldPerUnit);
  if (stockN === "gram" || stockN === "ml") {
    return y > 1 && Boolean(recipeN) && isBulkUnit(recipeN);
  }
  return stockN !== "gram" && stockN !== "ml";
}

/** Harga per satuan resep/kemasan dari harga beli satuan stok + konversi yield. */
export function computeCostPerRecipeUnit(input: {
  stockUnit: string;
  costPerStockUnit: number;
  yieldPerUnit?: number | null;
  yieldUnit?: string | null;
}): { amount: number; unit: string } | null {
  const y = Number(input.yieldPerUnit);
  const cost = Number(input.costPerStockUnit) || 0;
  if (!Number.isFinite(y) || y <= 0 || cost <= 0) return null;

  const stockN = normalizeYieldUnit(input.stockUnit);
  const recipeN = normalizeYieldUnit(input.yieldUnit);
  if (!recipeN || stockN === recipeN) return null;

  if (isMetricSmall(stockN) && isBulkUnit(recipeN)) {
    return { amount: Math.round(cost * y), unit: input.yieldUnit || recipeN };
  }
  if (stockN === "pcs" && recipeN === "pack") {
    return { amount: Math.round(cost * y), unit: input.yieldUnit || "pack" };
  }
  if (isBulkUnit(stockN) && (isMetricSmall(recipeN) || recipeN === "pcs")) {
    return { amount: Math.round(cost / y), unit: input.yieldUnit || recipeN };
  }
  return { amount: Math.round(cost / y), unit: input.yieldUnit || recipeN };
}