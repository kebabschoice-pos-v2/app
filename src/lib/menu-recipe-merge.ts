export type MergedRecipePayload = {
  items: Array<{
    inventory_item_id: string | null;
    ingredient_name: string;
    quantity: number;
    unit: string;
    cost_estimate?: number;
  }>;
  yield_portions?: number;
  name?: string;
  updated_at?: string;
};

export function mapRecipeItemsFromDbRows(recipeItems: unknown): MergedRecipePayload["items"] {
  if (!Array.isArray(recipeItems)) return [];
  return recipeItems.map((ri: any) => ({
    inventory_item_id: ri.inventory_item_id || ri.ingredient_id || null,
    ingredient_name: ri.ingredient_name || ri.name || "",
    quantity: Number(ri.quantity) || 1,
    unit: ri.unit || "gram",
    cost_estimate: Number(ri.cost_estimate) || 0,
  }));
}

/** e.g. "Cheesy - S" -> "s", "Kebab - XL" -> "xl" */
export function variantKeyFromRecipeName(recipeName: string): string | null {
  const m = String(recipeName || "").match(/\s[-–]\s*(.+)$/);
  if (!m?.[1]) return null;
  return m[1].trim().toLowerCase();
}

export function normalizeVariantLookupKey(name: string | null | undefined): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

function recipePayloadFromRow(row: {
  name?: string;
  updated_at?: string;
  recipe_items?: unknown;
}): MergedRecipePayload | null {
  const items = mapRecipeItemsFromDbRows(row.recipe_items);
  if (items.length === 0) return null;
  return {
    items,
    yield_portions: 1,
    name: row.name,
    updated_at: row.updated_at || new Date().toISOString(),
  };
}

export type DbMenuRecipeRow = {
  id: string;
  menu_item_id: string;
  product_id: string | null;
  name: string;
  updated_at?: string;
  recipe_items?: unknown;
};

/**
 * Merge relational menu_recipes (+ nested recipe_items) into the same map shape used by
 * outlets.settings.menu_recipes. Keys: product_id, menu_item_id, and product_id::variantKey.
 */
export function mergeDbMenuRecipesIntoStore(
  store: Record<string, MergedRecipePayload>,
  rows: DbMenuRecipeRow[],
): Record<string, MergedRecipePayload> {
  const next = { ...store };
  const variantByProduct: Record<string, Record<string, MergedRecipePayload>> = {};

  for (const row of rows || []) {
    const payload = recipePayloadFromRow(row);
    if (!payload) continue;

    const productId = row.product_id || null;
    const menuItemId = row.menu_item_id;
    const variantKey = variantKeyFromRecipeName(row.name);

    if (productId && variantKey) {
      if (!variantByProduct[productId]) variantByProduct[productId] = {};
      variantByProduct[productId][normalizeVariantLookupKey(variantKey)] = payload;
      next[`${productId}::${normalizeVariantLookupKey(variantKey)}`] = payload;
    }

    const assignKeys = new Set<string>();
    if (productId) assignKeys.add(productId);
    if (menuItemId) assignKeys.add(menuItemId);
    if (productId && menuItemId && productId !== menuItemId) {
      assignKeys.add(menuItemId);
    }

    for (const key of assignKeys) {
      if (variantKey) continue;
      if (!next[key] || !(next[key].items?.length > 0)) {
        next[key] = payload;
      }
    }

    if (productId && variantKey && !next[productId]) {
      next[productId] = payload;
    }
  }

  for (const [productId, byVariant] of Object.entries(variantByProduct)) {
    if (!next[productId]) {
      const preferred =
        byVariant.s ||
        byVariant.m ||
        byVariant.l ||
        Object.values(byVariant)[0];
      if (preferred) next[productId] = preferred;
    }
  }

  return next;
}

export function buildVariantRecipesForProduct(
  productId: string,
  store: Record<string, MergedRecipePayload>,
): Record<string, MergedRecipePayload> {
  const prefix = `${productId}::`;
  const out: Record<string, MergedRecipePayload> = {};
  for (const [k, v] of Object.entries(store)) {
    if (k.startsWith(prefix) && v?.items?.length) {
      out[k.slice(prefix.length)] = v;
    }
  }
  return out;
}

export function resolveRecipeForCartItem(
  store: Record<string, MergedRecipePayload>,
  productId: string,
  variantNames: string[],
): MergedRecipePayload | null {
  if (!productId) return null;

  for (const raw of variantNames) {
    const vk = normalizeVariantLookupKey(raw);
    if (!vk) continue;
    const keyed = store[`${productId}::${vk}`];
    if (keyed?.items?.length) return keyed;
  }

  const direct = store[productId];
  if (direct?.items?.length) return direct;
  return null;
}

/** Map products.id → legacy menu_items.id when names match (IDs often differ). */
export function buildProductToMenuItemIdMap(
  menuItems: Array<{ id?: string; name?: string }>,
  products: Array<{ id?: string; name?: string }>,
): Map<string, string> {
  const byName = new Map<string, string>();
  for (const mi of menuItems || []) {
    const name = String(mi.name || "")
      .trim()
      .toLowerCase();
    if (name && mi.id) byName.set(name, mi.id);
  }
  const out = new Map<string, string>();
  for (const p of products || []) {
    const name = String(p.name || "")
      .trim()
      .toLowerCase();
    if (!p.id || !name) continue;
    const legacyId = byName.get(name);
    if (legacyId && legacyId !== p.id) out.set(p.id, legacyId);
  }
  return out;
}

/** Pick recipe for a catalog row (product id + optional legacy menu_item id). */
export function pickRecipeForMenuItem(
  store: Record<string, MergedRecipePayload>,
  productId: string,
  legacyMenuItemId?: string | null,
  productToMenuItemId?: Map<string, string> | null,
): { recipe: MergedRecipePayload | null; items: MergedRecipePayload["items"] } | null {
  const tryKeys = new Set<string>();
  for (const key of [productId, legacyMenuItemId]) {
    if (key) tryKeys.add(key);
  }
  if (productToMenuItemId) {
    const mapped = productToMenuItemId.get(productId);
    if (mapped) tryKeys.add(mapped);
    for (const [prodId, menuId] of productToMenuItemId) {
      if (menuId === productId) tryKeys.add(prodId);
      if (prodId === productId && menuId) tryKeys.add(menuId);
    }
  }
  for (const key of tryKeys) {
    const hit = store[key];
    if (hit?.items?.length) {
      return { recipe: hit, items: hit.items };
    }
  }
  for (const key of tryKeys) {
    const variantPrefix = `${key}::`;
    for (const [k, v] of Object.entries(store)) {
      if (k.startsWith(variantPrefix) && v?.items?.length) {
        return { recipe: v, items: v.items };
      }
    }
  }
  if (legacyMenuItemId) {
    const legacyPrefix = `${legacyMenuItemId}::`;
    for (const [k, v] of Object.entries(store)) {
      if (k.startsWith(legacyPrefix) && v?.items?.length) {
        return { recipe: v, items: v.items };
      }
    }
  }
  return null;
}
