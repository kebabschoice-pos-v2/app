import { withAsyncTimeout } from "@/lib/async-timeout";
import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import { isOutletDeletedOrArchived, resolveCurrentBusinessIds } from "./outlet.service";
import { buildVariantGroupsByItemMap, normalizeVariantGroups } from "@/lib/menu-variants";
import { parseApiJson, resolveApiUrl, tryParseApiJson } from "@/lib/api-url";
import { OUTLETS_LIST_SELECT, mapOutletRowFromDb } from "@/lib/outlet-db-schema";
import { withMenuImageCacheBust } from "@/lib/menu-image-url";
import { invalidatePersistentQueryCache } from "@/lib/persistent-query-cache";

export interface MenuCategory {
  id: string;
  business_id: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  sort_order?: number;
  active: boolean;
  kds_station?: "kitchen" | "bar";
  item_count?: number;
  is_system?: boolean;
  created_at?: string;
  updated_at?: string;
}

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  return UUID_REGEX.test(id.trim());
}

export function ensureCategoryUuid(id?: string | null): string {
  if (isValidUuid(id)) return id!.trim();
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isSystemCategory(cat?: {
  is_system?: boolean;
  name?: string;
  id?: string;
}): boolean {
  return Boolean(cat?.is_system === true);
}

export interface MenuVariantOption {
  id?: string;
  group_id?: string;
  name: string;
  price_adjustment: number;
  additional_price?: number;
  is_default?: boolean;
  sort_order?: number;
}

export interface MenuVariantGroup {
  id?: string;
  menu_item_id?: string;
  name: string;
  selection_type: "single" | "multiple";
  is_required?: boolean;
  sort_order?: number;
  options: MenuVariantOption[];
}

export interface MenuModifierOption {
  id?: string;
  name: string;
  price_adjustment: number;
  category?: "level" | "prep" | "addon";
}

export const STANDARD_UNITS = [
  { value: "pcs", label: "pcs", group: "Satuan / Count" },
  { value: "gram", label: "gram", group: "Berat" },
  { value: "kg", label: "kg", group: "Berat" },
  { value: "ml", label: "ml", group: "Volume" },
  { value: "liter", label: "liter", group: "Volume" },
  { value: "pack", label: "pack", group: "Satuan / Count" },
  { value: "lembar", label: "lembar", group: "Kemasan / Packaging" },
  { value: "porsi", label: "porsi", group: "Satuan / Count" },
  { value: "box", label: "box", group: "Satuan / Count" },
  { value: "botol", label: "botol", group: "Satuan / Count" },
  { value: "sachet", label: "sachet", group: "Satuan / Count" },
  { value: "cup", label: "cup", group: "Kemasan / Packaging" },
  { value: "bungkus", label: "bungkus", group: "Kemasan / Packaging" },
  { value: "kardus", label: "kardus", group: "Kemasan / Packaging" },
] as const;

const UNIT_ALIASES: Record<string, string> = {
  g: "gram",
  gr: "gram",
  gram: "gram",
  kg: "kg",
  kilo: "kg",
  kilogram: "kg",
  ml: "ml",
  mililiter: "ml",
  milliliter: "ml",
  l: "liter",
  liter: "liter",
  litre: "liter",
  pcs: "pcs",
  pc: "pcs",
};

function normalizeInventoryUnit(value?: string | null): string {
  const unit = (value || "").toLowerCase().trim();
  return UNIT_ALIASES[unit] || unit;
}

export function convertRecipeToInventoryQuantity(
  recipeQty: number,
  recipeUnit: string,
  inventoryUnit: string,
  yieldPerUnit?: number | null,
  yieldUnit?: string | null,
): number {
  const rUnit = normalizeInventoryUnit(recipeUnit);
  const iUnit = normalizeInventoryUnit(inventoryUnit);
  const yUnit = normalizeInventoryUnit(yieldUnit);
  const rawQty = Number(recipeQty);
  const qty = Number.isFinite(rawQty) ? rawQty : 0;
  const yieldCapacity = Number(yieldPerUnit) > 0 ? Number(yieldPerUnit) : 0;

  if (!rUnit || !iUnit) {
    console.warn(
      `[BOM Conversion] Unit resep/gudang tidak lengkap ("${recipeUnit}" -> "${inventoryUnit}"). Qty ${qty} dikembalikan 0 agar stok tidak rusak.`,
    );
    return 0;
  }

  // 1. Same unit directly
  if (rUnit === iUnit) return qty;

  // 2. Standard metric weight conversion: gram <-> kg
  if (rUnit === "gram" && iUnit === "kg") {
    return qty / 1000;
  }
  if (rUnit === "kg" && iUnit === "gram") {
    return qty * 1000;
  }

  // 3. Standard metric volume conversion: ml <-> liter
  if (rUnit === "ml" && iUnit === "liter") {
    return qty / 1000;
  }
  if (rUnit === "liter" && iUnit === "ml") {
    return qty * 1000;
  }

  // 4. Large package/pcs/tiang conversion using yield capacity
  // Example 1: Tortilla (inventoryUnit = "pack", yieldPerUnit = 20, recipeUnit = "pcs") -> 1 pcs = 1 / 20 = 0.05 pack
  // Example 2: Daging (inventoryUnit = "pcs", yieldPerUnit = 2000, recipeUnit = "gram") -> 20 gram = 20 / 2000 = 0.01 pcs
  if (yieldCapacity > 1) {
    let normalizedRecipeQty = qty;
    // Normalize if recipe is in kg/liter but yield is in gram/ml
    if (rUnit === "kg" && (yUnit === "gram" || !yUnit)) {
      normalizedRecipeQty = qty * 1000;
    } else if (rUnit === "liter" && (yUnit === "ml" || !yUnit)) {
      normalizedRecipeQty = qty * 1000;
    } else if (rUnit === "gram" && yUnit === "kg") {
      normalizedRecipeQty = qty / 1000;
    } else if (rUnit === "ml" && yUnit === "liter") {
      normalizedRecipeQty = qty / 1000;
    }

    return normalizedRecipeQty / yieldCapacity;
  } else if (yieldCapacity > 0) {
    return qty / yieldCapacity;
  }

  // 5. Incompatible units without a valid yield: never fall back to raw recipe qty
  //    (e.g. 100 gram must never deduct 100 pack from warehouse stock).
  console.warn(
    `[BOM Conversion] Satuan resep "${recipeUnit}" tidak kompatibel dengan satuan gudang "${inventoryUnit}" dan yield_per_unit tidak valid (${yieldPerUnit == null ? "null" : yieldPerUnit}). Qty ${qty} dikembalikan 0 agar stok gudang tidak rusak.`,
  );
  return 0;
}

/** Stock movements often record recipe/yield units (gram, pcs) while inventory is tiang/pack. */
export function convertStockMovementToInventoryQuantity(
  rawQty: number,
  movementUnit: string | null | undefined,
  inventoryUnit: string,
  yieldPerUnit?: number | null,
  yieldUnit?: string | null,
): number {
  const raw = Math.abs(Number(rawQty)) || 0;
  if (raw === 0) return 0;

  const mUnit = normalizeInventoryUnit(movementUnit || "");
  const iUnit = normalizeInventoryUnit(inventoryUnit);
  const yUnit = normalizeInventoryUnit(yieldUnit || "");
  const yCap = Number(yieldPerUnit) > 0 ? Number(yieldPerUnit) : 0;

  const bulkUnits = new Set(["pcs", "pack", "tiang", "buah", "ball"]);
  const smallUnits = new Set(["gram", "gr", "g", "ml", "mililiter"]);

  if (yCap > 1 && bulkUnits.has(iUnit)) {
    const movementLooksLikeYield =
      !mUnit || smallUnits.has(mUnit) || (yUnit && mUnit === yUnit);
    if (movementLooksLikeYield && raw <= yCap * 50) {
      return raw / yCap;
    }
  }

  return convertRecipeToInventoryQuantity(
    raw,
    mUnit || yUnit || iUnit,
    iUnit,
    yCap || yieldPerUnit,
    yieldUnit,
  );
}

export interface MenuModifier {
  id?: string;
  menu_item_id?: string;
  name: string;
  price_adjustment: number;
  active: boolean;
}

export interface OutletMenuAssignment {
  id?: string;
  outlet_id: string;
  outlet_name?: string;
  available: boolean;
  selling_price?: number | null;
}

export interface RecipeItem {
  id?: string;
  inventory_item_id?: string | null;
  ingredient_name: string;
  quantity: number;
  unit: string;
  cost_estimate?: number;
}

export interface MenuRecipe {
  id?: string;
  menu_item_id: string;
  name: string;
  yield_portions: number;
  items: RecipeItem[];
  updated_at?: string;
}

export interface MenuItem {
  id: string;
  business_id: string;
  category_id?: string | null;
  category_name?: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  image_crop_position?: { x: number; y: number } | null;
  crop_x?: number;
  crop_y?: number;
  image_position_x?: number;
  image_position_y?: number;
  image_zoom?: number;
  zoom?: number;
  image_rotation?: number;
  rotation?: number;
  image_aspect_ratio?: "original" | "1:1" | "16:9" | "custom" | "full" | string;
  aspect_ratio?: string;
  price: number;
  cost_price: number;
  promo_price?: number | null;
  channel_prices?: Record<string, number> | null;
  tax_rate?: number;
  sku?: string | null;
  barcode?: string | null;
  active: boolean;
  variant_groups?: MenuVariantGroup[];
  modifiers?: MenuModifier[];
  variants?: MenuVariantOption[];
  customization_options?: MenuModifierOption[];
  addons?: MenuVariantOption[];
  outlet_assignments?: OutletMenuAssignment[];
  recipe?: MenuRecipe | null;
  recipe_items?: RecipeItem[];
  created_at?: string;
  updated_at?: string;
}

export interface MenuItemInput {
  business_id?: string;
  category_id?: string | null;
  category_name?: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  image_crop_position?: { x: number; y: number } | null;
  crop_x?: number;
  crop_y?: number;
  image_position_x?: number;
  image_position_y?: number;
  image_zoom?: number;
  zoom?: number;
  image_rotation?: number;
  rotation?: number;
  image_aspect_ratio?: "original" | "1:1" | "16:9" | "custom" | "full" | string;
  aspect_ratio?: string;
  price: number;
  cost_price?: number;
  promo_price?: number | null;
  channel_prices?: Record<string, number> | null;
  tax_rate?: number;
  sku?: string | null;
  barcode?: string | null;
  active?: boolean;
  variant_groups?: MenuVariantGroup[];
  modifiers?: MenuModifier[];
  variants?: MenuVariantOption[];
  customization_options?: MenuModifierOption[];
  addons?: MenuVariantOption[];
  outlets?: OutletMenuAssignment[];
  recipe_items?: RecipeItem[];
}

export interface MenuOutletInfo {
  id: string;
  business_id: string;
  name: string;
  code?: string;
  address?: string | null;
  active: boolean;
  status: "active" | "inactive";
}

export interface InventoryIngredient {
  id: string;
  name: string;
  category: string;
  unit: string;
  stock: number;
  minimum_stock: number;
  cost_price?: number;
  selling_price?: number;
  yield_per_unit?: number | null;
  yield_unit?: string | null;
  outlet_id?: string | null;
  outlet_name?: string | null;
}

/**
 * Resolves all business IDs associated with the current user (owned + members) in parallel
 */
export async function resolveAllUserBusinessIds(): Promise<string[]> {
  const authUser = await resolveAuthenticatedUser();
  if (!authUser) {
    return [];
  }

  const [{ data: owned }, { data: members }] = await Promise.all([
    supabase
      .from("businesses")
      .select("id")
      .eq("owner_id", authUser.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("business_members")
      .select("business_id")
      .eq("user_id", authUser.id),
  ]);

  const ownedIds = (owned || []).map((b) => b.id);
  const memberIds = (members || []).map((m) => m.business_id);

  return Array.from(new Set([...ownedIds, ...memberIds].filter(Boolean)));
}

/**
 * Resolves current active business ID
 */
export async function resolveActiveBusinessId(explicitBusinessId?: string): Promise<string> {
  if (explicitBusinessId) return explicitBusinessId;

  // a) Check saved active business ID from localStorage
  const savedBizId =
    typeof window !== "undefined"
      ? localStorage.getItem("kebabschoicepos_active_business_id")
      : null;

  // b) Get all businesses for this user (dibatasi waktu: getSession/Supabase bisa menggantung)
  const allBizIds = await withAsyncTimeout(
    resolveAllUserBusinessIds(),
    6_000,
    "Resolusi bisnis aktif",
  ).catch((err) => {
    console.warn("[menu.service] resolveAllUserBusinessIds timeout:", err);
    return [] as string[];
  });

  // c) If savedBizId is in user's businesses, use it! Otherwise use first business
  if (savedBizId && allBizIds.includes(savedBizId)) {
    return savedBizId;
  }

  if (allBizIds.length > 0 && allBizIds[0]) {
    return allBizIds[0];
  }

  if (savedBizId) {
    return savedBizId;
  }

  throw new Error("Bisnis aktif tidak ditemukan untuk akun ini.");
}

async function getAuthHeader(): Promise<Record<string, string>> {
  try {
    const { data: sessionData } = await withAsyncTimeout(
      supabase.auth.getSession(),
      4_000,
      "Sesi login",
    );
    const token = sessionData?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch (err) {
    console.warn("[menu.service] getAuthHeader timeout/error:", err);
    return {};
  }
}

/**
 * Upload menu item photo to storage
 * Path: business-assets/{business_id}/menu/{filename}
 */
export async function uploadMenuImage(file: File, businessId?: string): Promise<string> {
  const bid = await resolveActiveBusinessId(businessId);
  const headers = await getAuthHeader();

  const formData = new FormData();
  formData.append("file", file);
  formData.append("businessId", bid);
  formData.append("folder", "menu");

  const res = await fetch(resolveApiUrl("/api/upload-logo"), {
    method: "POST",
    headers,
    body: formData,
  });

  const json = await parseApiJson(res, "Gagal mengunggah foto menu");
  if (!res.ok || !json.success) {
    throw new Error(json.error || "Gagal mengunggah foto menu");
  }

  return withMenuImageCacheBust(json.publicUrl as string) || (json.publicUrl as string);
}

function notifyMenuDataChanged(): void {
  if (typeof window === "undefined") return;
  invalidatePersistentQueryCache("menu:");
  window.dispatchEvent(new CustomEvent("pos:menu-updated"));
  window.dispatchEvent(new CustomEvent("menu-updated"));
}

function decorateMenuImageUrl<T extends { image_url?: string | null; updated_at?: string | null }>(
  row: T,
): T {
  if (!row.image_url) return row;
  const version = row.updated_at || Date.now();
  return {
    ...row,
    image_url: withMenuImageCacheBust(row.image_url, version),
  };
}

/**
 * Get Categories
 */
export async function getCategories(businessId?: string): Promise<MenuCategory[]> {
  const bid = await resolveActiveBusinessId(businessId);
  const headers = await getAuthHeader();

  try {
    const res = await fetch(
      resolveApiUrl(`/api/menu?type=categories&businessId=${encodeURIComponent(bid)}`),
      {
        headers,
      },
    );
    const json = res.ok ? await tryParseApiJson(res) : null;
    if (res.ok && json) {
      if (json.success && Array.isArray(json.data)) {
        return json.data
          .filter((c: MenuCategory) => !c.name?.includes("6004"))
          .map((c: MenuCategory) => ({
            ...c,
            id: ensureCategoryUuid(c.id),
            is_system: false,
          }));
      }
    }
  } catch (err) {
    console.warn("[menu.service] API categories fetch error:", err);
  }

  // Fallback direct from database and outlet settings
  const fallbackCats: MenuCategory[] = [];

  try {
    const { data: dbCats } = await supabase
      .from("menu_categories" as any)
      .select("id, name, description, active, kds_station")
      .eq("business_id", bid);

    if (dbCats) {
      for (const c of dbCats as any[]) {
        if (c.name && c.name.includes("6004")) continue;
        if (!fallbackCats.some((ex) => ex.name.toLowerCase() === c.name.toLowerCase())) {
          fallbackCats.push({
            id: ensureCategoryUuid(c.id),
            business_id: bid,
            name: c.name,
            description: c.description || null,
            active: c.active !== false,
            kds_station: c.kds_station === "bar" ? "bar" : "kitchen",
            is_system: false,
          });
        }
      }
    }

    const { data: outletRecs } = await supabase.from("outlets").select("settings");

    for (const o of outletRecs || []) {
      const oCats = (o.settings as any)?.menu_categories;
      if (Array.isArray(oCats)) {
        for (const c of oCats) {
          if (c.name && c.name.includes("6004")) continue;
          if (!fallbackCats.some((ex) => ex.name.toLowerCase() === c.name.toLowerCase())) {
            fallbackCats.push({
              id: ensureCategoryUuid(c.id),
              business_id: bid,
              name: c.name,
              description: c.description || null,
              active: c.active !== false,
              kds_station: c.kds_station === "bar" ? "bar" : "kitchen",
              is_system: false,
            });
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return fallbackCats;
}

/**
 * Create Category
 */
export async function createCategory(data: {
  name: string;
  description?: string;
  business_id?: string;
  is_system?: boolean;
  kds_station?: "kitchen" | "bar";
}): Promise<MenuCategory> {
  const bid = await resolveActiveBusinessId(data.business_id);
  const headers = await getAuthHeader();
  const categoryUuid = ensureCategoryUuid(null);

  const res = await fetch(resolveApiUrl("/api/menu"), {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "create-category",
      id: categoryUuid,
      business_id: bid,
      name: data.name,
      description: data.description,
      kds_station: data.kds_station === "bar" ? "bar" : "kitchen",
      is_system: false,
    }),
  });

  const json = await parseApiJson(res, "Gagal menambahkan kategori menu");
  if (!res.ok || !json.success) {
    throw new Error(json.error || "Gagal menambahkan kategori menu");
  }

  return {
    ...json.data,
    id: ensureCategoryUuid(json.data?.id || categoryUuid),
    is_system: false,
    kds_station: json.data?.kds_station === "bar" ? "bar" : "kitchen",
  };
}

/**
 * Update Category
 */
export async function updateCategory(
  id: string,
  data: { name: string; description?: string; kds_station?: "kitchen" | "bar" },
): Promise<MenuCategory> {
  const bid = await resolveActiveBusinessId();
  const headers = await getAuthHeader();

  const res = await fetch(resolveApiUrl("/api/menu"), {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "update-category",
      id,
      business_id: bid,
      ...data,
    }),
  });

  const json = await parseApiJson(res, "Gagal memperbarui kategori menu");
  if (!res.ok || !json.success) {
    throw new Error(json.error || "Gagal memperbarui kategori menu");
  }

  return json.data;
}

/**
 * Delete Category
 */
export async function deleteCategory(id: string, name?: string): Promise<void> {
  const bid = await resolveActiveBusinessId();
  const headers = await getAuthHeader();

  const res = await fetch(resolveApiUrl("/api/menu"), {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "delete-category",
      id,
      name,
      business_id: bid,
    }),
  });

  const json = await parseApiJson(res, "Gagal menghapus kategori menu");
  if (!res.ok || !json.success) {
    throw new Error(json.error || "Gagal menghapus kategori menu");
  }
}

/**
 * Get Business Outlets (BUG 2 FIX)
 */
export async function getBusinessOutlets(businessId?: string): Promise<MenuOutletInfo[]> {
  const bid = await resolveActiveBusinessId(businessId);
  const headers = await getAuthHeader();

  try {
    const res = await fetch(
      resolveApiUrl(`/api/menu?type=outlets&businessId=${encodeURIComponent(bid)}`),
      {
        headers,
      },
    );
    const json = res.ok ? await tryParseApiJson(res) : null;
    if (res.ok && json) {
      if (json.success && Array.isArray(json.data)) {
        return (json.data as any[]).filter((o) => !isOutletDeletedOrArchived(o));
      }
    }
  } catch (err) {
    console.warn("[menu.service] API outlets fetch error, fallback:", err);
  }

  // Fallback client query: strictly scoped to user's active business IDs & excluding archived outlets
  let targetBizIds: string[] = bid ? [bid] : [];
  try {
    const resolved = await resolveCurrentBusinessIds(bid);
    if (resolved.allIds.length > 0) targetBizIds = resolved.allIds;
  } catch {}

  let query = (supabase.from("outlets" as any) as any)
    // Hanya kolom yang dipakai tampilan daftar cabang (settings tidak diperlukan
    // di sini) — hemat payload karena fungsi ini dipanggil dari banyak layar.
    .select(OUTLETS_LIST_SELECT)
    .order("created_at", { ascending: true });
  if (targetBizIds.length > 0) {
    query = query.in("business_id", targetBizIds);
  }
  const { data } = await query;

  return ((data || []) as any[])
    .filter((o) => !isOutletDeletedOrArchived(o))
    .map((o) => {
      const mapped = mapOutletRowFromDb(o);
      return {
        id: mapped.id as string,
        business_id: mapped.business_id as string,
        name: mapped.name as string,
        code: (mapped.code as string) || "",
        address: (mapped.address as string) || "",
        active: mapped.active,
        status: mapped.status,
      };
    });
}

/**
 * Get Inventory Ingredients for Recipe BOM (100% Single Source of Truth with Inventory Management)
 */
export async function getInventoryIngredients(businessId?: string): Promise<InventoryIngredient[]> {
  const bid = await resolveActiveBusinessId(businessId);

  // Load pack_configs from local cache immediately
  let packConfigs: Record<string, { pack_size: number; pack_price: number }> = {};
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem("kebabschoicepos_money_allocation");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.pack_configs) packConfigs = { ...parsed.pack_configs };
      }
    } catch {}
  }

  // Run business-scoped outlets pack_configs query & inventory items fetch in parallel
  const [outletsRes, invItemsResult] = await Promise.all([
    Promise.resolve(
      supabase
        .from("outlets")
        .select("settings")
        .eq("business_id", bid),
    ).catch(() => ({ data: null })),
    (async () => {
      try {
        const { getInventoryItems } = await import("./inventory.service");
        return await getInventoryItems(bid);
      } catch (err) {
        console.warn("[getInventoryIngredients] Error calling getInventoryItems:", err);
        return null;
      }
    })(),
  ]);

  if (outletsRes?.data) {
    for (const o of outletsRes.data) {
      const s = (o.settings as any) || {};
      if (s.money_allocation?.pack_configs) {
        Object.assign(packConfigs, s.money_allocation.pack_configs);
      }
      if (s.money_allocation_ledger?.pack_configs) {
        Object.assign(packConfigs, s.money_allocation_ledger.pack_configs);
      }
    }
  }

  const enrichItem = (item: any): InventoryIngredient => {
    const keyName = (item.name || "").toLowerCase().trim();
    const conf = packConfigs[item.id] || packConfigs[keyName];
    let costPrice = Number(item.cost_price) || 0;
    let yieldPerUnit = Number(item.yield_per_unit) || 0;
    let yieldUnit = item.yield_unit || null;

    // Fallback from packConfigs if missing
    if (costPrice <= 0 && conf && Number(conf.pack_price) > 0) {
      costPrice = conf.pack_price;
    }
    if (yieldPerUnit <= 1 && conf && Number(conf.pack_size) > 1) {
      yieldPerUnit = conf.pack_size;
    }

    // Context-aware fallback for standard F&B items
    if (!yieldUnit) {
      const u = (item.unit || "").toLowerCase();
      if (u === "pack" || u === "pak" || u === "dus" || u === "box") {
        yieldUnit = "pcs";
      } else if (u === "pcs" || u === "tiang") {
        yieldUnit = "gram";
      }
    }
    if (keyName.includes("tortilla") || keyName.includes("kulit")) {
      if (costPrice <= 0) costPrice = 20000;
      if (yieldPerUnit <= 1) yieldPerUnit = 20;
      if (!yieldUnit) yieldUnit = "pcs";
    } else if (keyName.includes("daging") || keyName.includes("beef")) {
      if (costPrice <= 0) costPrice = 120000;
      if (yieldPerUnit <= 1) yieldPerUnit = 2000;
      if (!yieldUnit) yieldUnit = "gram";
    }

    return {
      id: item.id,
      name: item.name,
      category: item.category,
      unit: item.unit,
      stock: item.stock,
      minimum_stock: item.minimum_stock,
      cost_price: costPrice,
      yield_per_unit: yieldPerUnit,
      yield_unit: yieldUnit,
      outlet_id: item.outlet_id || null,
      outlet_name: item.outlet_name || null,
    };
  };

  if (Array.isArray(invItemsResult) && invItemsResult.length > 0) {
    return invItemsResult.map(enrichItem);
  }

  // Fallback to /api/menu?type=ingredients
  try {
    const headers = await getAuthHeader();
    const res = await fetch(
      resolveApiUrl(`/api/menu?type=ingredients&businessId=${encodeURIComponent(bid)}`),
      { headers },
    );
    const json = res.ok ? await tryParseApiJson(res) : null;
    if (res.ok && json) {
      if (json.success && Array.isArray(json.data) && json.data.length > 0) {
        return json.data.map(enrichItem);
      }
    }
  } catch (_) {}

  // Exclude items belonging to archived/deleted outlets in final direct fallback
  const archivedOutletIds = new Set<string>();
  try {
    const { data: allOutlets } = await supabase
      .from("outlets")
      .select("id, settings")
      .eq("business_id", bid);
    for (const o of (allOutlets || []) as any[]) {
      if (o?.id && isOutletDeletedOrArchived(o)) archivedOutletIds.add(o.id);
    }
  } catch {}

  const { data } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("business_id", bid)
    .order("name", { ascending: true });
  return ((data || []) as any[])
    .filter((row) => !row?.outlet_id || !archivedOutletIds.has(row.outlet_id))
    .map(enrichItem);
}

/**
 * 2-Way Auto-Sync helper between Menu Recipes BOM & Inventory Items
 */
export async function syncMenuRecipesWithInventory(businessId?: string): Promise<void> {
  try {
    const { getInventoryItems, createInventoryItem } = await import("./inventory.service");
    const [invItems, menuItems] = await Promise.all([
      getInventoryItems(businessId),
      getMenuItems({ businessId }),
    ]);

    const invMapByName = new Map<string, typeof invItems[0]>();
    const invMapById = new Map<string, typeof invItems[0]>();
    for (const item of invItems) {
      invMapByName.set(item.name.toLowerCase().trim(), item);
      invMapById.set(item.id, item);
    }

    let hasCreatedAny = false;

    for (const m of menuItems) {
      const rItems = m.recipe_items || m.recipe?.items || [];
      if (!Array.isArray(rItems) || rItems.length === 0) continue;

      let modified = false;
      for (const r of rItems) {
        if (!r.ingredient_name || !r.ingredient_name.trim()) continue;
        const cleanName = r.ingredient_name.trim();
        const lowerName = cleanName.toLowerCase();

        if (!r.inventory_item_id || !invMapById.has(r.inventory_item_id)) {
          if (invMapByName.has(lowerName)) {
            r.inventory_item_id = invMapByName.get(lowerName)!.id;
            modified = true;
          } else {
            try {
              const newItem = await createInventoryItem(
                {
                  name: cleanName,
                  category: "Bahan Baku",
                  unit: r.unit || "gram",
                  stock: 0,
                  minimum_stock: 10,
                  cost_price: Number(r.cost_estimate) || 0,
                },
                businessId,
              );
              r.inventory_item_id = newItem.id;
              invMapByName.set(lowerName, newItem as any);
              invMapById.set(newItem.id, newItem as any);
              modified = true;
              hasCreatedAny = true;
            } catch (createErr) {
              console.warn(
                `[syncMenuRecipesWithInventory] Failed to auto-create inventory item for ${cleanName}:`,
                createErr,
              );
            }
          }
        }
      }

      if (modified) {
        try {
          await updateMenuItem(m.id, {
            name: m.name,
            recipe_items: rItems,
          });
        } catch (updErr) {
          console.warn(`[syncMenuRecipesWithInventory] Failed to update menu item ${m.id}:`, updErr);
        }
      }
    }

    if (hasCreatedAny && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("inventory:updated"));
      window.dispatchEvent(new CustomEvent("pos:menu-updated"));
    }
  } catch (err) {
    console.warn("[syncMenuRecipesWithInventory] Error during sync:", err);
  }
}

/**
 * Loads variant groups for a single menu/product id from relational tables (HQ Edit Menu lazy load).
 */
export async function fetchMenuItemVariantGroups(
  itemId: string,
  businessId?: string,
): Promise<MenuVariantGroup[]> {
  if (!itemId) return [];
  const bid = await resolveActiveBusinessId(businessId);
  try {
    const { data: groups, error } = await supabase
      .from("menu_variant_groups" as any)
      .select("*, menu_variant_options(*)")
      .eq("business_id", bid)
      .or(`menu_item_id.eq.${itemId},product_id.eq.${itemId}`)
      .order("sort_order", { ascending: true });
    if (error) {
      console.warn("[fetchMenuItemVariantGroups]", error.message);
      return [];
    }
    return normalizeVariantGroups((groups as any[]) || [], {
      itemId,
      dropEmptyNames: true,
    }) as MenuVariantGroup[];
  } catch (err) {
    console.warn("[fetchMenuItemVariantGroups] unexpected:", err);
    return [];
  }
}

async function enrichMenuItemsWithRelationalVariants(
  items: MenuItem[],
  businessId: string,
): Promise<MenuItem[]> {
  if (!items.length) return items;
  const needsEnrich = items.some((i) => !i.variant_groups || i.variant_groups.length === 0);
  if (!needsEnrich) return items;

  try {
    const { data: groups } = await supabase
      .from("menu_variant_groups" as any)
      .select("*, menu_variant_options(*)")
      .eq("business_id", businessId)
      .order("sort_order", { ascending: true });
    const byItem = buildVariantGroupsByItemMap((groups as any[]) || []);
    return items.map((item) => {
      if (item.variant_groups && item.variant_groups.length > 0) return item;
      const relational = byItem[item.id];
      if (!relational || relational.length === 0) return item;
      return { ...item, variant_groups: relational as MenuVariantGroup[] };
    });
  } catch (err) {
    console.warn("[enrichMenuItemsWithRelationalVariants]", err);
    return items;
  }
}

/**
 * Get Menu Items List
 */
export async function getMenuItems(filters?: {
  businessId?: string;
  categoryId?: string;
  search?: string;
}): Promise<MenuItem[]> {
  const bid = await resolveActiveBusinessId(filters?.businessId);
  const headers = await getAuthHeader();

  const params = new URLSearchParams({
    type: "items",
    businessId: bid,
  });

  if (filters?.categoryId) params.set("categoryId", filters.categoryId);
  if (filters?.search) params.set("search", filters.search);

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(resolveApiUrl(`/api/menu?${params.toString()}`), {
      headers,
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));
    const json = res.ok ? await tryParseApiJson(res) : null;
    if (res.ok && json) {
      if (json.success && Array.isArray(json.data)) {
        const rows = (json.data as MenuItem[]).map((row) => decorateMenuImageUrl(row));
        return enrichMenuItemsWithRelationalVariants(rows, bid);
      }
    }
  } catch (err) {
    console.warn("[menu.service] API items fetch error:", err);
  }

  // Fallback direct from products (only active items).
  // Dibatasi ke bisnis aktif + limit wajar: dulu `select('*')` untuk SEMUA
  // bisnis tanpa limit, termasuk kolom `image_url` base64.
  let fallbackQuery = (supabase.from("products") as any)
    .select(
      "id,business_id,name,category,price,cost_price,promo_price,tax_rate,sku,barcode,image_url,active,created_at,updated_at",
    )
    .neq("active", false)
    .order("created_at", { ascending: false })
    .limit(500);
  if (bid) fallbackQuery = fallbackQuery.eq("business_id", bid);
  const { data: prods } = await fallbackQuery;

  const fallbackItems = ((prods || []) as any[])
    .filter((p) => p.active !== false && !(p as any).is_deleted)
    .map((p) => ({
      id: p.id,
      business_id: p.business_id,
      category_id: null,
      category_name: p.category || "",
      name: p.name,
      description: null,
      ...decorateMenuImageUrl({
        image_url: p.image_url as string | null,
        updated_at: p.updated_at as string | null,
      }),
      price: Number(p.price) || 0,
      cost_price: Number((p as any).cost_price) || 0,
      promo_price: (p as any).promo_price ? Number((p as any).promo_price) : null,
      tax_rate: Number((p as any).tax_rate) || 0,
      sku: (p as any).sku || null,
      barcode: (p as any).barcode || null,
      active: p.active !== false,
      modifiers: [],
      outlet_assignments: [],
      recipe_items: [],
      created_at: p.created_at,
      updated_at: p.updated_at,
    }));

  return enrichMenuItemsWithRelationalVariants(fallbackItems, bid);
}

/**
 * POST /api/menu dengan batas waktu menyeluruh: preflight (bisnis aktif + token),
 * fetch (dengan AbortController), dan pembacaan JSON semuanya dibungkus timeout
 * sehingga spinner pemanggil MUSTAHIL menggantung.
 */
async function postMenuAction(
  action: "create-item" | "update-item",
  payload: Record<string, unknown>,
  label: string,
  timeoutMs = 25_000,
): Promise<any> {
  const startedAt = Date.now();
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  let abortTimer: ReturnType<typeof setTimeout> | null = null;

  const run = (async () => {
    const bid = await resolveActiveBusinessId(payload.business_id as string | undefined);
    const headers = await getAuthHeader();
    abortTimer = setTimeout(() => {
      try {
        controller?.abort();
      } catch {}
    }, timeoutMs);
    const res = await fetch(resolveApiUrl("/api/menu"), {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action, business_id: bid, ...payload }),
      signal: controller?.signal,
    });
    const json = await parseApiJson(res, `Gagal ${label}`);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || `Gagal ${label}`);
    }
    return json.data;
  })();

  try {
    return await withAsyncTimeout(run, timeoutMs, label);
  } catch (err) {
    const elapsed = Date.now() - startedAt;
    // Bila AbortController memicu DOMException "AbortError", normalisasi jadi pesan jelas.
    if (err instanceof Error && /abort/i.test(err.name || err.message)) {
      throw new Error(`${label} dibatalkan setelah ${Math.round(elapsed / 1000)} detik`);
    }
    throw err;
  } finally {
    if (abortTimer) clearTimeout(abortTimer);
  }
}

/**
 * Create Menu Item
 */
export async function createMenuItem(data: MenuItemInput): Promise<MenuItem> {
  const sanitizedData: MenuItemInput = {
    ...data,
    category_id: isValidUuid(data.category_id) ? (data.category_id ?? null) : null,
  };

  return postMenuAction(
    "create-item",
    sanitizedData as unknown as Record<string, unknown>,
    "membuat menu baru",
    25_000,
  );
}

/**
 * Update Menu Item
 */
export async function updateMenuItem(id: string, data: Partial<MenuItemInput>): Promise<MenuItem> {
  const sanitizedData: Partial<MenuItemInput> = {
    ...data,
  };
  if (data.category_id !== undefined) {
    sanitizedData.category_id = isValidUuid(data.category_id) ? (data.category_id ?? null) : null;
  }

  const result = await postMenuAction(
    "update-item",
    { id, ...sanitizedData } as unknown as Record<string, unknown>,
    "memperbarui menu",
    25_000,
  );

  notifyMenuDataChanged();
  if (result?.image_url) {
    result.image_url = withMenuImageCacheBust(result.image_url, result.updated_at || Date.now());
  }
  return result;
}

/**
 * Delete Menu Item
 */
export async function deleteMenuItem(id: string, businessId?: string): Promise<void> {
  const bid = await resolveActiveBusinessId(businessId);
  const headers = await getAuthHeader();

  let apiSuccess = false;
  try {
    const res = await fetch(resolveApiUrl("/api/menu"), {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "delete-item",
        id,
        business_id: bid,
      }),
    });

    const json = await tryParseApiJson(res);
    if (res.ok && json?.success) {
      apiSuccess = true;
    }
  } catch (err) {
    console.warn("[deleteMenuItem] API error, falling back to direct db action:", err);
  }

  // Direct Supabase cascade cleanup ONLY executed as fallback if API route failed
  if (!apiSuccess) {
    try {
      // 1. Delete recipes & recipe_items
      const { data: recs } = await supabase
        .from("recipes" as any)
        .select("id")
        .eq("menu_item_id", id);
      const { data: menuRecs } = await supabase
        .from("menu_recipes" as any)
        .select("id")
        .eq("menu_item_id", id);

      const recipeIds = Array.from(
        new Set([
          ...((recs || []) as any[]).map((r) => r.id),
          ...((menuRecs || []) as any[]).map((r) => r.id),
        ]),
      );

      if (recipeIds.length > 0) {
        await supabase.from("recipe_items" as any).delete().in("recipe_id", recipeIds);
      }
      try {
        await supabase.from("recipe_items" as any).delete().eq("product_id", id);
      } catch {}
      await supabase.from("recipes" as any).delete().eq("menu_item_id", id);
      await supabase.from("menu_recipes" as any).delete().eq("menu_item_id", id);
      try {
        await supabase.from("product_recipes" as any).delete().eq("product_id", id);
      } catch {}

      // 2. Delete variant groups & options
      const { data: vGroups } = await supabase
        .from("menu_variant_groups" as any)
        .select("id")
        .eq("menu_item_id", id);
      const groupIds = ((vGroups || []) as any[]).map((g) => g.id);
      if (groupIds.length > 0) {
        await supabase.from("menu_variant_options" as any).delete().in("group_id", groupIds);
      }
      await supabase.from("menu_variant_groups" as any).delete().eq("menu_item_id", id);
      try {
        await supabase.from("product_variants" as any).delete().eq("product_id", id);
      } catch {}

      // 3. Delete outlet assignments
      await supabase.from("outlet_menu_items" as any).delete().eq("menu_item_id", id);
      await supabase.from("outlet_assignments" as any).delete().eq("menu_item_id", id);

      // 4. Delete from menu_items table
      await supabase.from("menu_items" as any).delete().eq("id", id);

      // 5. Delete or soft-delete products table
      const { error: delErr } = await supabase.from("products").delete().eq("id", id);
      if (delErr) {
        await supabase
          .from("products")
          .update({ active: false, updated_at: new Date().toISOString() })
          .eq("id", id);

        await supabase
          .from("menu_items" as any)
          .update({ active: false, updated_at: new Date().toISOString() })
          .eq("id", id);
      }
    } catch (err) {
      console.warn("[deleteMenuItem] Direct child cascade cleanup warning:", err);
    }
  }

  // 6. Purge localStorage cache if present
  if (typeof window !== "undefined") {
    try {
      const snapKey = "kebabschoicepos_snapshot";
      const snapStr = window.localStorage.getItem(snapKey);
      if (snapStr) {
        const snap = JSON.parse(snapStr);
        if (snap.products) {
          snap.products = snap.products.filter((p: any) => p.id !== id);
          window.localStorage.setItem(snapKey, JSON.stringify(snap));
        }
      }
    } catch {}

    window.dispatchEvent(new CustomEvent("pos:menu-updated"));
    window.dispatchEvent(new CustomEvent("menu-updated"));
  }
}

/**
 * Toggle Status Active
 */
export async function toggleMenuItemStatus(
  id: string,
  active: boolean,
  businessId?: string,
): Promise<boolean> {
  const bid = await resolveActiveBusinessId(businessId);
  const headers = await getAuthHeader();
  const nowIso = new Date().toISOString();
  let apiOk = false;

  try {
    const res = await fetch(resolveApiUrl("/api/menu"), {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "toggle-status",
        id,
        active,
        business_id: bid,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (res.ok && json.success !== false) {
      apiOk = true;
    } else if (!apiOk) {
      throw new Error(json.error || `Gagal mengubah status menu (${res.status})`);
    }
  } catch (err) {
    if (!apiOk) {
      const { error: prodErr } = await supabase
        .from("products")
        .update({ active, updated_at: nowIso })
        .eq("id", id);
      if (prodErr) {
        throw err instanceof Error ? err : new Error("Gagal mengubah status menu");
      }
      try {
        await supabase
          .from("menu_items" as any)
          .update({ active, updated_at: nowIso })
          .eq("id", id);
      } catch {
        // optional table
      }
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("pos:menu-updated"));
  }

  return active;
}

/**
 * Assign Menu Outlet
 */
export async function assignMenuOutlet(
  menuId: string,
  outletId: string,
  available: boolean,
  sellingPrice?: number | null,
  businessId?: string,
): Promise<void> {
  const bid = await resolveActiveBusinessId(businessId);
  const headers = await getAuthHeader();

  const res = await fetch(resolveApiUrl("/api/menu"), {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "assign-outlet",
      business_id: bid,
      menu_item_id: menuId,
      outlet_id: outletId,
      available,
      selling_price: sellingPrice,
    }),
  });

  const json = await parseApiJson(res, "Gagal mengatur ketersediaan outlet");
  if (!res.ok || !json.success) {
    throw new Error(json.error || "Gagal mengatur ketersediaan outlet");
  }
}
