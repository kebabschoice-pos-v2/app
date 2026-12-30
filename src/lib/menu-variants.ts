export interface CanonicalVariantOption {
  id?: string;
  group_id?: string;
  name: string;
  additional_price: number;
  price_adjustment: number;
  is_default: boolean;
  sort_order: number;
}

export interface CanonicalVariantGroup {
  id?: string;
  menu_item_id?: string;
  product_id?: string | null;
  name: string;
  selection_type: "single" | "multiple";
  is_required: boolean;
  sort_order: number;
  options: CanonicalVariantOption[];
}

function toSafePrice(val: unknown): number {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : 0;
  }
  if (typeof val === "string") {
    const cleaned = val.trim();
    if (!cleaned) return 0;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function normalizeVariantOption(
  raw: Record<string, any> | null | undefined,
  fallbackIndex = 0,
): CanonicalVariantOption {
  const rawPrice =
    raw?.additional_price !== undefined && raw?.additional_price !== null
      ? raw.additional_price
      : raw?.price_adjustment;
  const price = toSafePrice(rawPrice);

  return {
    ...(raw?.id ? { id: String(raw.id) } : {}),
    ...(raw?.group_id ? { group_id: String(raw.group_id) } : {}),
    name: String(raw?.name ?? "").trim(),
    additional_price: price,
    price_adjustment: price,
    is_default: Boolean(raw?.is_default),
    sort_order:
      typeof raw?.sort_order === "number" && Number.isFinite(raw.sort_order)
        ? raw.sort_order
        : fallbackIndex,
  };
}

/**
 * Normalizes an array of variant groups & options for deterministic display and persistence.
 * Supports Rp 0 options, single & multiple selection, required & optional groups.
 */
export function normalizeVariantGroups(
  rawGroups: ReadonlyArray<Record<string, any>> | null | undefined,
  options?: { dropEmptyNames?: boolean; itemId?: string },
): CanonicalVariantGroup[] {
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) {
    return [];
  }

  const dropEmpty = options?.dropEmptyNames !== false;
  const itemId = options?.itemId;

  const sortedGroups = [...rawGroups]
    .filter((g) => g && typeof g === "object" && g.active !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  const normalized: CanonicalVariantGroup[] = [];

  for (let gIdx = 0; gIdx < sortedGroups.length; gIdx++) {
    const g = sortedGroups[gIdx]!;
    const trimmedGroupName = String(g.name ?? "").trim();
    if (dropEmpty && !trimmedGroupName) {
      continue;
    }

    const rawOpts = Array.isArray(g.options)
      ? g.options
      : Array.isArray(g.menu_variant_options)
        ? g.menu_variant_options
        : [];

    const sortedOpts = [...rawOpts]
      .filter((o: any) => o && typeof o === "object" && o.active !== false)
      .sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

    const normOpts: CanonicalVariantOption[] = [];
    for (let oIdx = 0; oIdx < sortedOpts.length; oIdx++) {
      const normOpt = normalizeVariantOption(sortedOpts[oIdx], oIdx);
      if (dropEmpty && !normOpt.name) {
        continue;
      }
      normOpts.push({
        ...normOpt,
        sort_order: normOpts.length,
      });
    }

    normalized.push({
      ...(g.id ? { id: String(g.id) } : {}),
      ...(itemId || g.menu_item_id ? { menu_item_id: String(itemId || g.menu_item_id) } : {}),
      ...(itemId || g.product_id ? { product_id: String(itemId || g.product_id) } : {}),
      name: trimmedGroupName,
      selection_type: g.selection_type === "multiple" ? "multiple" : "single",
      is_required: Boolean(g.is_required),
      sort_order: normalized.length,
      options: normOpts,
    });
  }

  return normalized;
}

/**
 * Single Source of Truth resolver shared identically between HQ Menu Management and POS Cashier.
 *
 * Resolution order:
 * 1. Relational DB tables (`menu_variant_groups` + `menu_variant_options`) when rows exist.
 * 2. Stored JSON customization (`outlets.settings.menu_customizations[id].variant_groups`)
 *    ONLY when relational rows are absent AND `has_variants` was not explicitly cleared (`false`).
 * 3. Legacy flat `customization.variants` synthesis ONLY when `variant_groups` was never defined
 *    AND `has_variants` was not explicitly cleared (`false`).
 */
export function resolveCanonicalVariantGroups(params: {
  itemId?: string;
  relationalGroups?: ReadonlyArray<Record<string, any>> | null;
  customization?: Record<string, any> | null;
  hasVariantsFlag?: boolean | null;
  /** HQ/POS sync: jika true dan DB relasional kosong, jangan hidupkan lagi JSON legacy. */
  preferRelationalOnly?: boolean;
}): CanonicalVariantGroup[] {
  const { itemId, relationalGroups, customization, hasVariantsFlag, preferRelationalOnly } = params;

  // 1. Canonical relational DB groups (`menu_variant_groups` + `menu_variant_options`)
  if (Array.isArray(relationalGroups) && relationalGroups.length > 0) {
    return normalizeVariantGroups(relationalGroups, { dropEmptyNames: true, itemId });
  }

  if (preferRelationalOnly) {
    return [];
  }

  // If the product/menu_item explicitly marks has_variants === false and relational table has 0 rows,
  // respect the empty state so deleted variant groups never resurrect from stale JSON caches.
  if (hasVariantsFlag === false) {
    return [];
  }

  // 2. Stored customization.variant_groups (if explicitly an array, respect empty array too)
  if (customization && Array.isArray(customization.variant_groups)) {
    return normalizeVariantGroups(customization.variant_groups, { dropEmptyNames: true, itemId });
  }

  // 3. Legacy pre-variant-group fallback from customization.variants
  if (
    customization &&
    customization.variant_groups === undefined &&
    Array.isArray(customization.variants) &&
    customization.variants.length > 0
  ) {
    return normalizeVariantGroups(
      [
        {
          id: itemId ? `vg-${itemId}-size` : "vg-legacy-size",
          menu_item_id: itemId,
          name: "Ukuran",
          selection_type: "single",
          is_required: true,
          sort_order: 0,
          options: customization.variants,
        },
      ],
      { dropEmptyNames: true, itemId },
    );
  }

  return [];
}

/** Semua ID katalog yang bisa merujuk satu menu (products.id ↔ menu_items.id). */
export function collectCatalogIdAliases(
  catalogId: string,
  productToMenuItemId?: Map<string, string> | null,
): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const add = (k?: string | null) => {
    const clean = String(k || "").trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    keys.push(clean);
  };
  add(catalogId);
  if (productToMenuItemId) {
    add(productToMenuItemId.get(catalogId));
    for (const [productId, menuItemId] of productToMenuItemId) {
      if (menuItemId === catalogId) add(productId);
    }
  }
  return keys;
}

export function lookupVariantGroupsForCatalogId(
  map: Record<string, CanonicalVariantGroup[]>,
  catalogId: string,
  productToMenuItemId?: Map<string, string> | null,
): CanonicalVariantGroup[] {
  for (const key of collectCatalogIdAliases(catalogId, productToMenuItemId)) {
    const hit = map[key];
    if (Array.isArray(hit) && hit.length > 0) return hit;
  }
  return [];
}

export function productHasConfigurableVariants(product: {
  variant_groups?: ReadonlyArray<{ options?: ReadonlyArray<unknown> | null }> | null;
  modifiers?: unknown[] | null;
  variants?: unknown[] | null;
  addons?: unknown[] | null;
  has_variants?: boolean | null;
}): boolean {
  const groups = product.variant_groups || [];
  if (groups.some((g) => Array.isArray(g.options) && g.options.length > 0)) {
    return true;
  }
  // Flag `has_variants` saja tidak cukup — cegah modal hantu saat grup sudah dihapus di DB.
  if (product.has_variants === true && groups.length > 0) return true;
  return false;
}

/**
 * Indexes raw `menu_variant_groups` rows (with optional Separate `menu_variant_options` rows)
 * by BOTH `menu_item_id` and `product_id` so lookups always match regardless of which FK was populated.
 */
export function buildVariantGroupsByItemMap(
  rawGroups: ReadonlyArray<Record<string, any>> | null | undefined,
  rawOptions?: ReadonlyArray<Record<string, any>> | null,
): Record<string, CanonicalVariantGroup[]> {
  const map: Record<string, CanonicalVariantGroup[]> = {};
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) {
    return map;
  }

  const optionsByGroup: Record<string, Record<string, any>[]> = {};
  if (Array.isArray(rawOptions)) {
    for (const opt of rawOptions) {
      if (!opt || opt.active === false || !opt.group_id) continue;
      const gid = String(opt.group_id);
      if (!optionsByGroup[gid]) optionsByGroup[gid] = [];
      optionsByGroup[gid]!.push(opt);
    }
  }

  const groupedByItemKey = new Map<string, Record<string, any>[]>();
  const seenGroupIdsPerKey = new Map<string, Set<string>>();

  const addForKey = (key: string | null | undefined, groupWithOpts: Record<string, any>) => {
    const cleanKey = String(key || "").trim();
    if (!cleanKey) return;
    if (!groupedByItemKey.has(cleanKey)) {
      groupedByItemKey.set(cleanKey, []);
      seenGroupIdsPerKey.set(cleanKey, new Set());
    }
    const gid = String(groupWithOpts.id || "");
    if (gid && seenGroupIdsPerKey.get(cleanKey)!.has(gid)) {
      return;
    }
    if (gid) seenGroupIdsPerKey.get(cleanKey)!.add(gid);
    groupedByItemKey.get(cleanKey)!.push(groupWithOpts);
  };

  for (const g of rawGroups) {
    if (!g || g.active === false) continue;
    const gid = String(g.id || "");
    const attachedOpts = Array.isArray(g.options)
      ? g.options
      : Array.isArray(g.menu_variant_options)
        ? g.menu_variant_options
        : optionsByGroup[gid] || [];

    const enrichedGroup = {
      ...g,
      options: attachedOpts,
    };

    addForKey(g.menu_item_id, enrichedGroup);
    if (g.product_id && g.product_id !== g.menu_item_id) {
      addForKey(g.product_id, enrichedGroup);
    }
  }

  for (const [itemKey, groups] of groupedByItemKey.entries()) {
    map[itemKey] = normalizeVariantGroups(groups, { dropEmptyNames: true, itemId: itemKey });
  }

  return map;
}

/**
 * Validates variant groups entered in HQ Edit Menu before saving.
 * Allows Rp 0 options and optional multi-select groups (e.g. "Request / Tanpa").
 */
export function validateVariantGroupsInput(
  rawGroups: ReadonlyArray<Record<string, any>> | null | undefined,
): { valid: true; groups: CanonicalVariantGroup[] } | { valid: false; error: string } {
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) {
    return { valid: true, groups: [] };
  }

  for (let idx = 0; idx < rawGroups.length; idx++) {
    const g = rawGroups[idx];
    if (!g) continue;
    const gName = String(g.name ?? "").trim();
    const rawOpts = Array.isArray(g.options) ? g.options : [];
    const namedOpts = rawOpts.filter((o: any) => String(o?.name ?? "").trim().length > 0);

    // Completely blank placeholder row (both group name & all options empty) -> skip safely
    if (!gName && namedOpts.length === 0) {
      continue;
    }

    if (!gName && namedOpts.length > 0) {
      return {
        valid: false,
        error: `Nama grup varian #${idx + 1} wajib diisi.`,
      };
    }

    if (gName && namedOpts.length === 0) {
      return {
        valid: false,
        error: `Grup varian "${gName}" minimal harus memiliki 1 pilihan/opsi bernama.`,
      };
    }

    for (const opt of namedOpts) {
      const price = toSafePrice(opt.additional_price ?? opt.price_adjustment);
      if (price < 0) {
        return {
          valid: false,
          error: `Harga tambahan opsi "${String(opt.name).trim()}" pada grup "${gName}" tidak boleh negatif.`,
        };
      }
    }
  }

  return {
    valid: true,
    groups: normalizeVariantGroups(rawGroups, { dropEmptyNames: true }),
  };
}
