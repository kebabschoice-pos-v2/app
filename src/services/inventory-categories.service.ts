import { supabase } from "@/integrations/supabase/client";
import { isLikelyNetworkError } from "@/lib/network-errors";

const CACHE_KEY = "kebabschoicepos_inventory_categories";

export function readCachedInventoryCustomCategories(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function writeCachedInventoryCustomCategories(categories: string[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(categories));
  } catch {}
}

function normalizeList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return Array.from(
    new Set(
      input
        .map((v) => String(v || "").trim())
        .filter(Boolean),
    ),
  );
}

export async function loadInventoryCustomCategories(businessId: string): Promise<string[]> {
  try {
    const { data, error } = await supabase
      .from("businesses" as any)
      .select("settings")
      .eq("id", businessId)
      .maybeSingle();
    if (!error && data) {
      const settings = (data as any).settings || {};
      const fromDb = normalizeList(settings.inventory_custom_categories);
      writeCachedInventoryCustomCategories(fromDb);
      return fromDb;
    }
  } catch (err) {
    if (!isLikelyNetworkError(err as any)) {
      console.warn("[inventory-categories] load gagal:", err);
    }
  }
  return readCachedInventoryCustomCategories();
}

export async function saveInventoryCustomCategories(
  businessId: string,
  categories: string[],
): Promise<string[]> {
  const normalized = normalizeList(categories);
  writeCachedInventoryCustomCategories(normalized);

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return normalized;
  }

  try {
    const { data: current, error: readErr } = await supabase
      .from("businesses" as any)
      .select("settings")
      .eq("id", businessId)
      .maybeSingle();
    if (readErr) throw readErr;
    const settings =
      (current as any)?.settings && typeof (current as any).settings === "object"
        ? { ...(current as any).settings }
        : {};
    settings.inventory_custom_categories = normalized;
    const { error } = await supabase
      .from("businesses" as any)
      .update({ settings, updated_at: new Date().toISOString() })
      .eq("id", businessId);
    if (error && !isLikelyNetworkError(error)) {
      console.warn("[inventory-categories] save gagal:", error.message);
    }
  } catch (err) {
    if (!isLikelyNetworkError(err as any)) {
      console.warn("[inventory-categories] save exception:", err);
    }
  }

  return normalized;
}

export async function appendInventoryCustomCategory(
  businessId: string,
  categoryName: string,
): Promise<string[]> {
  const trimmed = categoryName.trim();
  if (!trimmed) return loadInventoryCustomCategories(businessId);
  const current = await loadInventoryCustomCategories(businessId);
  if (current.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
    return current;
  }
  return saveInventoryCustomCategories(businessId, [...current, trimmed]);
}
