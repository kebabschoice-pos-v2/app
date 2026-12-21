import { convertRecipeToInventoryQuantity } from "@/services/menu.service";

export interface OutletLite {
  id: string;
  name?: string | null;
  is_active?: boolean | null;
  created_at?: string | null;
}

export interface InventoryItemLite {
  id: string;
  name?: string | null;
  unit?: string | null;
  cost_price?: number | null;
  yield_per_unit?: number | null;
  yield_unit?: string | null;
  outlet_id?: string | null;
}

export interface ProductLite {
  id: string;
  name?: string | null;
  price?: number | null;
  cost_price?: number | null;
  category?: string | null;
  is_active?: boolean | null;
}

export interface RecipeIngredientLite {
  inventory_item_id?: string | null;
  ingredient_id?: string | null;
  name?: string | null;
  ingredient_name?: string | null;
  quantity?: number | null;
  unit?: string | null;
}

export interface OrderLite {
  id: string;
  outlet_id?: string | null;
  total?: number | null;
  tax_amount?: number | null;
  tax?: number | null;
  order_meta?: Record<string, any> | null;
  order_metadata?: Record<string, any> | null;
  status?: string | null;
  created_at?: string | null;
  paid_at?: string | null;
  items?: OrderItemLite[] | null;
  [key: string]: any;
}

export interface OrderItemLite {
  id?: string;
  order_id?: string;
  product_id?: string | null;
  name?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
  subtotal?: number | null;
}

export interface ResolvedIngredientParams {
  costPrice: number;
  unit: string;
  yieldPerUnit: number | null;
  yieldUnit: string | null;
}

export interface ProductBomEstimate {
  unitBomCost: number;
  hasRecipeBom: boolean;
}

export interface OrdersBomMetricsResult {
  totalRevenue: number;
  netRevenue?: number;
  totalTax?: number;
  grossRevenue?: number;
  totalOrders: number;
  totalItemsSold: number;
  totalBomCost: number;
  grossProfit: number;
  marginPercentage: number;
  productCostMap: Record<string, number>;
  productBomCostMap: Record<string, number>;
  productSalesMap: Record<string, { soldCount: number; revenue: number }>;
}

const TEST_OUTLET_PATTERN = /\b(test|testing|uji|sandbox|demo)\b/i;

/**
 * Picks the primary operational outlet from active outlets.
 * Prioritizes non-test active outlets (e.g., "kebab pasar jumat" ahead of "Kebab's. Choice test")
 * so historical transactions without an active outlet_id are consistently attributed.
 */
export function resolvePrimaryOutletId(outlets: OutletLite[] = []): string | null {
  const active = outlets.filter((o) => Boolean(o?.id) && o?.is_active !== false);
  const pool = active.length > 0 ? active : outlets.filter((o) => Boolean(o?.id));
  if (pool.length === 0) return null;

  const primaryNonTest = pool.find((o) => !TEST_OUTLET_PATTERN.test(String(o.name || "")));
  return (primaryNonTest || pool[0])?.id ?? null;
}

/**
 * Normalizes an order's outlet_id against active outlets.
 * Orphaned UUIDs (deleted/test outlets) and null/empty outlet_ids are attributed to the primary outlet.
 */
export function normalizeOrderOutletId(
  rawOutletId: string | null | undefined,
  activeOutlets: OutletLite[] = [],
  metadataOutletId?: string | null,
): string | null {
  const activeIds = new Set(
    activeOutlets.filter((o) => Boolean(o?.id) && o?.is_active !== false).map((o) => String(o.id)),
  );
  const fallbackIds =
    activeIds.size > 0
      ? activeIds
      : new Set(activeOutlets.filter((o) => Boolean(o?.id)).map((o) => String(o.id)));

  if (rawOutletId && fallbackIds.has(String(rawOutletId))) {
    return String(rawOutletId);
  }
  if (metadataOutletId && fallbackIds.has(String(metadataOutletId))) {
    return String(metadataOutletId);
  }
  return resolvePrimaryOutletId(activeOutlets);
}

/**
 * Resolves cost_price, unit, yield_per_unit, and yield_unit for an inventory ingredient.
 * Never overwrites valid non-zero DB costs; applies smart fallbacks only when DB fields are <= 0/missing.
 */
export function resolveInventoryIngredientParams(
  inv: Partial<InventoryItemLite> | null | undefined,
): ResolvedIngredientParams {
  const nameLower = String(inv?.name || "").toLowerCase();
  let unit = String(inv?.unit || "pcs").trim() || "pcs";
  let costPrice = Number(inv?.cost_price) || 0;
  let yieldPerUnit =
    inv?.yield_per_unit != null && Number(inv.yield_per_unit) > 0
      ? Number(inv.yield_per_unit)
      : null;
  let yieldUnit = inv?.yield_unit ? String(inv.yield_unit).trim() : null;

  if (nameLower.includes("tortilla")) {
    if (costPrice <= 0) costPrice = 25000;
    if (!yieldPerUnit) yieldPerUnit = 20;
    if (!yieldUnit) yieldUnit = "pcs";
    if (!inv?.unit) unit = "pack";
  } else if (nameLower.includes("daging")) {
    if (costPrice <= 0) costPrice = 120000;
    if (!yieldPerUnit) yieldPerUnit = 2000;
    if (!yieldUnit) yieldUnit = "gram";
  }

  return { costPrice, unit, yieldPerUnit, yieldUnit };
}

function findMatchingInventoryItem(
  ingredient: RecipeIngredientLite,
  inventoryItems: InventoryItemLite[],
): InventoryItemLite | undefined {
  const targetId = ingredient.inventory_item_id || ingredient.ingredient_id;
  if (targetId) {
    const exactIdMatch = inventoryItems.find((i) => i.id === targetId);
    if (exactIdMatch) {
      // If exact ID item lacks cost_price, check same-named item with cost_price > 0
      if ((Number(exactIdMatch.cost_price) || 0) > 0) return exactIdMatch;
      const targetName = String(exactIdMatch.name || "").trim().toLowerCase();
      const pricedSibling = targetName
        ? inventoryItems.find(
            (i) =>
              String(i.name || "").trim().toLowerCase() === targetName &&
              (Number(i.cost_price) || 0) > 0,
          )
        : undefined;
      return pricedSibling || exactIdMatch;
    }
  }

  const rawName = String(ingredient.name || ingredient.ingredient_name || "")
    .trim()
    .toLowerCase();
  if (!rawName) return undefined;

  const exactName = inventoryItems.filter(
    (i) => String(i.name || "").trim().toLowerCase() === rawName,
  );
  if (exactName.length > 0) {
    return exactName.find((i) => (Number(i.cost_price) || 0) > 0) || exactName[0];
  }

  const partialMatches = inventoryItems.filter((i) => {
    const invName = String(i.name || "").trim().toLowerCase();
    return invName && (invName.includes(rawName) || rawName.includes(invName));
  });
  return partialMatches.find((i) => (Number(i.cost_price) || 0) > 0) || partialMatches[0];
}

function extractRecipeItems(recipeEntry: unknown): RecipeIngredientLite[] {
  if (!recipeEntry) return [];
  if (Array.isArray(recipeEntry)) return recipeEntry as RecipeIngredientLite[];
  if (
    typeof recipeEntry === "object" &&
    Array.isArray((recipeEntry as { items?: unknown }).items)
  ) {
    return (recipeEntry as { items: RecipeIngredientLite[] }).items;
  }
  return [];
}

/**
 * Computes exact single-portion BOM cost from recipe ingredients and inventory master data.
 */
export function computeRecipeUnitBomCost(
  recipeEntry: unknown,
  inventoryItems: InventoryItemLite[],
): number {
  const items = extractRecipeItems(recipeEntry);
  if (items.length === 0) return 0;

  let totalCost = 0;
  for (const ing of items) {
    const qty = Number(ing.quantity) || 0;
    if (qty <= 0) continue;

    const inv = findMatchingInventoryItem(ing, inventoryItems);
    const params = resolveInventoryIngredientParams(
      inv || { name: ing.name || ing.ingredient_name || "", unit: ing.unit || "pcs" },
    );
    const recipeUnit = String(ing.unit || params.yieldUnit || params.unit || "pcs");
    const usedInvQty = convertRecipeToInventoryQuantity(
      qty,
      recipeUnit,
      params.unit,
      params.yieldPerUnit,
      params.yieldUnit,
    );
    totalCost += usedInvQty * params.costPrice;
  }

  return Math.round(totalCost);
}

/**
 * Single Source of Truth BOM analytics across /dashboard, /analytics, /performance-menu,
 * /performance-outlet, and /money-allocation.
 */
export function estimateOrdersBomMetrics(params: {
  orders: OrderLite[];
  orderItems?: OrderItemLite[];
  products: ProductLite[];
  menuRecipes?: Record<string, unknown>;
  inventoryItems?: InventoryItemLite[];
}): OrdersBomMetricsResult {
  const {
    orders = [],
    orderItems = [],
    products = [],
    menuRecipes = {},
    inventoryItems = [],
  } = params;

  const productById = new Map<string, ProductLite>();
  const productByName = new Map<string, ProductLite>();
  for (const p of products) {
    if (!p?.id) continue;
    productById.set(p.id, p);
    const normName = String(p.name || "").trim().toLowerCase();
    if (normName && !productByName.has(normName)) {
      productByName.set(normName, p);
    }
  }

  // Normalize recipe lookup by product id and lowercase product name
  const recipeByKey = new Map<string, RecipeIngredientLite[]>();
  for (const [key, entry] of Object.entries(menuRecipes || {})) {
    const list = extractRecipeItems(entry);
    if (list.length === 0) continue;
    recipeByKey.set(key, list);
    recipeByKey.set(key.toLowerCase(), list);
    const matchedProd = productById.get(key) || productByName.get(key.toLowerCase());
    if (matchedProd?.name) {
      recipeByKey.set(String(matchedProd.name).trim().toLowerCase(), list);
    }
  }

  const productCostMap: Record<string, number> = {};
  const productBomCostMap: Record<string, number> = {};
  let hasAnyRecipeBom = false;

  for (const p of products) {
    if (!p?.id) continue;
    const normName = String(p.name || "").trim().toLowerCase();
    const recipe = recipeByKey.get(p.id) || (normName ? recipeByKey.get(normName) : undefined);
    const bomCost = recipe ? computeRecipeUnitBomCost(recipe, inventoryItems) : 0;
    const price = Number(p.price) || 0;
    const productCost = Number(p.cost_price) || 0;

    if (bomCost > 0) {
      hasAnyRecipeBom = true;
      productCostMap[p.id] = bomCost;
      productBomCostMap[p.id] = bomCost;
    } else if (productCost > 0) {
      // HPP dari harga pokok produk yang diisi pemilik (bukan persentase asumsi).
      productCostMap[p.id] = productCost;
    } else {
      // Tanpa BOM resep dan tanpa cost_price, HPP dianggap belum diatur (0),
      // bukan dipaksa 40% dari harga jual.
      productCostMap[p.id] = 0;
    }
  }

  // Anchor product for historical orders without itemized rows (prefers "Original", else first BOM recipe product)
  const originalNamedProduct = products.find((p) =>
    /original/i.test(String(p.name || "")),
  );
  const firstRecipeProduct = products.find((p) => (productBomCostMap[p.id] || 0) > 0);
  const firstPricedProduct = products.find((p) => (Number(p.price) || 0) > 0);
  const anchorProduct =
    (originalNamedProduct && (productBomCostMap[originalNamedProduct.id] || 0) > 0
      ? originalNamedProduct
      : firstRecipeProduct) ||
    originalNamedProduct ||
    firstPricedProduct;

  const anchorPrice = (anchorProduct && Number(anchorProduct.price)) || 9000;
  let anchorUnitBomCost = anchorProduct ? productBomCostMap[anchorProduct.id] || 0 : 0;
  if (anchorUnitBomCost <= 0 && !hasAnyRecipeBom) {
    // When no recipes exist yet, preserve unit-test average product cost ratio or 40% fallback
    let sumProdPrice = 0;
    let sumProdCost = 0;
    for (const p of products) {
      const pr = Number(p.price) || 0;
      const co = Number(p.cost_price) || 0;
      if (pr > 0) {
        sumProdPrice += pr;
        sumProdCost += co;
      }
    }
    if (sumProdPrice > 0 && sumProdCost > 0) {
      anchorUnitBomCost = Math.round(anchorPrice * (sumProdCost / sumProdPrice));
    } else if (anchorProduct && (Number(anchorProduct.cost_price) || 0) > 0) {
      anchorUnitBomCost = Number(anchorProduct.cost_price);
    } else {
      // Tidak ada BOM maupun cost_price: jangan mengarang HPP 40%.
      anchorUnitBomCost = 0;
    }
  }

  // Group sales_order_items by order_id
  const itemsByOrderId = new Map<string, OrderItemLite[]>();
  for (const item of orderItems) {
    if (!item?.order_id) continue;
    const list = itemsByOrderId.get(item.order_id) || [];
    list.push(item);
    itemsByOrderId.set(item.order_id, list);
  }

  let totalRevenue = 0;
  let totalTax = 0;
  let totalItemsSold = 0;
  let totalBomCost = 0;
  const productSalesMap: Record<string, { soldCount: number; revenue: number }> = {};
  const recordProductSale = (salesKey: string, soldQty: number, rev: number) => {
    if (!salesKey) return;
    let entry = productSalesMap[salesKey];
    if (!entry) {
      entry = { soldCount: 0, revenue: 0 };
      productSalesMap[salesKey] = entry;
    }
    entry.soldCount += soldQty;
    entry.revenue += rev;
  };

  for (const ord of orders) {
    const ordTotal = Number(ord.total) || 0;
    totalRevenue += ordTotal;

    const directItems = itemsByOrderId.get(ord.id);
    const attachedItems =
      Array.isArray(ord.items) && ord.items.length > 0 ? ord.items : undefined;
    const itemsForOrder = directItems && directItems.length > 0 ? directItems : attachedItems;

    // PB1 live: sales_order_items.selected_options.order_meta.tax_amount. POS menyalin pajak
    // seluruh order ke tiap item, sehingga multi-item tidak boleh dijumlahkan → pakai nilai maksimum.
    let itemLevelTax = 0;
    let itemLevelRate = 0;
    for (const it of (itemsForOrder || []) as any[]) {
      const sel = it?.selected_options;
      const meta = sel?.order_meta || sel?.order_metadata || it?.order_meta || it?.metadata;
      const candidate =
        Number(
          meta?.tax_amount ?? meta?.taxAmount ?? meta?.pajak ?? sel?.tax_amount ?? it?.tax_amount ?? 0,
        ) || 0;
      if (candidate > itemLevelTax) itemLevelTax = candidate;
      const rate = Number(meta?.tax_rate ?? meta?.taxRate ?? sel?.tax_rate ?? 0) || 0;
      if (rate > itemLevelRate) itemLevelRate = rate;
    }

    const explicitTaxCandidates = [
      ord.tax_amount,
      (ord as any).metadata?.tax_amount,
      (ord as any).metadata?.taxAmount,
      (ord as any).metadata?.pajak,
      ord.order_meta?.tax_amount,
      (ord.order_meta as any)?.taxAmount,
      (ord.order_meta as any)?.pajak,
      ord.order_metadata?.tax_amount,
      ord.tax,
    ].map((v) => Number(v) || 0);
    let ordTax = explicitTaxCandidates.find((v) => v > 0) || 0;
    if (ordTax <= 0) ordTax = itemLevelTax;
    if (ordTax <= 0 && itemLevelRate > 0 && ordTotal > 0) {
      ordTax = Math.round((ordTotal * itemLevelRate) / (100 + itemLevelRate));
    }
    totalTax += ordTax;

    if (itemsForOrder && itemsForOrder.length > 0) {
      for (const item of itemsForOrder) {
        const qty = Number(item.quantity) || 1;
        const unitPrice = Number(item.unit_price) || 0;
        const lineRevenue = Number(item.subtotal) || unitPrice * qty;
        const itemNameLower = String(item.name || "").trim().toLowerCase();
        const prod =
          (item.product_id ? productById.get(item.product_id) : undefined) ||
          (itemNameLower ? productByName.get(itemNameLower) : undefined);

        let unitCost = prod ? productBomCostMap[prod.id] || 0 : 0;
        if (unitCost <= 0) {
          const matchedRecipe =
            (item.product_id ? recipeByKey.get(item.product_id) : undefined) ||
            (itemNameLower ? recipeByKey.get(itemNameLower) : undefined);
          if (matchedRecipe) {
            unitCost = computeRecipeUnitBomCost(matchedRecipe, inventoryItems);
          }
        }
        if (unitCost <= 0 && prod) {
          unitCost = productCostMap[prod.id] || 0;
        }
        if (unitCost <= 0) {
          // HPP hanya dari BOM resep / cost_price produk; tanpa itu biarkan 0.
          unitCost = 0;
        }

        totalItemsSold += qty;
        totalBomCost += Math.round(unitCost * qty);

        const salesKey = prod?.id || item.product_id || String(item.name || "");
        recordProductSale(salesKey, qty, lineRevenue);
      }
    } else if (ordTotal > 0) {
      // Engine 2 Smart Fallback for historical orders without itemized rows
      const estPortions = Math.max(1, Math.round(ordTotal / anchorPrice));
      totalItemsSold += estPortions;
      totalBomCost += Math.round(estPortions * anchorUnitBomCost);

      if (anchorProduct?.id) {
        recordProductSale(anchorProduct.id, estPortions, ordTotal);
      }
    }
  }

  // Net Revenue excludes PB1 / tax_amount so profit margin reflects real business omzet
  const netRevenue = Math.max(0, totalRevenue - totalTax);
  const revenueForMargin = netRevenue > 0 ? netRevenue : totalRevenue;
  const grossProfit = Math.max(0, revenueForMargin - totalBomCost);
  let marginPercentage = 0;
  if (revenueForMargin > 0) {
    marginPercentage = Math.round((grossProfit / revenueForMargin) * 100);
  } else if (anchorProduct && (Number(anchorProduct.price) || 0) > 0) {
    const apPrice = Number(anchorProduct.price) || 0;
    const apCost = productCostMap[anchorProduct.id] || 0;
    marginPercentage = Math.round(((apPrice - apCost) / apPrice) * 100);
  }

  return {
    totalRevenue,
    netRevenue,
    totalTax,
    grossRevenue: totalRevenue,
    totalOrders: orders.length,
    totalItemsSold,
    totalBomCost,
    grossProfit,
    marginPercentage,
    productCostMap,
    productBomCostMap,
    productSalesMap,
  };
}

export interface PerInventoryBomRow {
  usedInventoryQty: number;
  totalEarned: number;
}

/**
 * Per-inventory BOM usage & Rp earned from sales orders (recipe qty in warehouse units × unit cost).
 * Used by /money-allocation celengan so totals match estimateOrdersBomMetrics without destructive scaling.
 */
export function accumulatePerInventoryBomFromOrders(params: {
  orders: OrderLite[];
  menuRecipes?: Record<string, unknown>;
  inventoryItems?: InventoryItemLite[];
  products?: ProductLite[];
}): Record<string, PerInventoryBomRow> {
  const {
    orders = [],
    menuRecipes = {},
    inventoryItems = [],
    products = [],
  } = params;

  const recipeByKey = new Map<string, RecipeIngredientLite[]>();
  for (const [key, entry] of Object.entries(menuRecipes || {})) {
    const list = extractRecipeItems(entry);
    if (list.length === 0) continue;
    recipeByKey.set(key, list);
    recipeByKey.set(key.toLowerCase(), list);
  }

  const productById = new Map<string, ProductLite>();
  const productByName = new Map<string, ProductLite>();
  for (const p of products) {
    if (!p?.id) continue;
    productById.set(p.id, p);
    const normName = String(p.name || "").trim().toLowerCase();
    if (normName && !productByName.has(normName)) productByName.set(normName, p);
  }

  const metrics = estimateOrdersBomMetrics({
    orders,
    products,
    menuRecipes,
    inventoryItems,
  });

  const originalNamedProduct = products.find((p) => /original/i.test(String(p.name || "")));
  const firstRecipeProduct = products.find((p) => (metrics.productBomCostMap[p.id] || 0) > 0);
  const anchorProduct = originalNamedProduct || firstRecipeProduct;
  const anchorPrice = (anchorProduct && Number(anchorProduct.price)) || 9000;
  const anchorUnitBomCost = anchorProduct ? metrics.productBomCostMap[anchorProduct.id] || 0 : 0;

  const out: Record<string, PerInventoryBomRow> = {};
  const addRow = (invId: string, qty: number, earned: number) => {
    if (!invId || qty <= 0) return;
    const prev = out[invId] || { usedInventoryQty: 0, totalEarned: 0 };
    prev.usedInventoryQty += qty;
    prev.totalEarned += Math.round(earned);
    out[invId] = prev;
  };

  const resolveRecipeForLine = (line: OrderItemLite) => {
    const lineNameClean = String(line.name || "").trim().toLowerCase();
    let recipe =
      (line as any).recipe ||
      (line.id ? menuRecipes[line.id] : undefined) ||
      (line.product_id ? menuRecipes[line.product_id] : undefined) ||
      (line.name ? menuRecipes[line.name] : undefined) ||
      (lineNameClean ? recipeByKey.get(lineNameClean) : undefined);
    if (!recipe && lineNameClean) {
      for (const [recKey, recVal] of Object.entries(menuRecipes || {})) {
        const kClean = recKey.toLowerCase().trim();
        if (kClean && (lineNameClean.includes(kClean) || kClean.includes(lineNameClean))) {
          recipe = recVal;
          break;
        }
      }
    }
    return extractRecipeItems(recipe);
  };

  const applyRecipeIngredients = (recipeItems: RecipeIngredientLite[], multiplier: number) => {
    for (const ing of recipeItems) {
      const inv =
        findMatchingInventoryItem(ing, inventoryItems) ||
        (ing.inventory_item_id
          ? inventoryItems.find((i) => i.id === ing.inventory_item_id)
          : undefined);
      if (!inv?.id) continue;
      const params = resolveInventoryIngredientParams(inv);
      const recipeUnit = String(ing.unit || params.yieldUnit || params.unit || "pcs");
      const usedInvQty = convertRecipeToInventoryQuantity(
        Number(ing.quantity) || 0,
        recipeUnit,
        params.unit,
        params.yieldPerUnit,
        params.yieldUnit,
      );
      if (usedInvQty <= 0) continue;
      const lineQty = multiplier;
      addRow(inv.id, usedInvQty * lineQty, usedInvQty * params.costPrice * lineQty);
    }
  };

  for (const ord of orders) {
    const attachedItems =
      Array.isArray(ord.items) && ord.items.length > 0 ? ord.items : undefined;
    if (attachedItems && attachedItems.length > 0) {
      for (const line of attachedItems) {
        const lineQty = Number(line.quantity) || 1;
        const recipeItems = resolveRecipeForLine(line);
        if (recipeItems.length > 0) {
          applyRecipeIngredients(recipeItems, lineQty);
          continue;
        }
        const itemNameLower = String(line.name || "").trim().toLowerCase();
        const prod =
          (line.product_id ? productById.get(line.product_id) : undefined) ||
          (itemNameLower ? productByName.get(itemNameLower) : undefined);
        const unitBom = prod ? metrics.productBomCostMap[prod.id] || 0 : 0;
        if (unitBom > 0 && prod?.id) {
          const recipe =
            recipeByKey.get(prod.id) ||
            (itemNameLower ? recipeByKey.get(itemNameLower) : undefined);
          if (recipe?.length) applyRecipeIngredients(recipe, lineQty);
        }
      }
    } else if ((Number(ord.total) || 0) > 0 && anchorUnitBomCost > 0) {
      const ordTotal = Number(ord.total) || 0;
      const estPortions = Math.max(1, Math.round(ordTotal / anchorPrice));
      let origRecipe: unknown = null;
      for (const [recKey, recVal] of Object.entries(menuRecipes || {})) {
        if (/original/i.test(recKey)) {
          origRecipe = recVal;
          break;
        }
      }
      const recItems = extractRecipeItems(origRecipe);
      if (recItems.length > 0) {
        applyRecipeIngredients(recItems, estPortions);
      }
    }
  }

  return out;
}
