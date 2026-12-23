import type { CartItem } from "@/components/kebabschoicepos/data";

function normalizeNotes(notes?: string | null): string {
  return String(notes || "").trim().toLowerCase();
}

function sortedModifierKeys(modifiers?: string[] | null): string[] {
  return [...(modifiers || [])]
    .map((entry) => String(entry || "").replace(/\s+/g, " ").trim().toLowerCase())
    .filter(Boolean)
    .sort();
}

function sortedAddonKeys(addons?: Array<{ name: string; price?: number }> | null): string[] {
  return [...(addons || [])]
    .map((addon) => {
      const name = String(addon.name || "").trim().toLowerCase();
      const price = Number(addon.price) || 0;
      return `${name}|${price}`;
    })
    .sort();
}

function variantGroupsKey(groups?: CartItem["selected_variant_groups"]): string {
  if (!groups || groups.length === 0) return "";
  return [...groups]
    .map((group) => {
      const opts = [...(group.options || [])]
        .map((opt) => String(opt.name || "").trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join("+");
      return `${String(group.group_name || group.group_id || "").trim().toLowerCase()}:${opts}`;
    })
    .sort()
    .join(";");
}

/** Stable fingerprint for merge: same menu, variant, modifiers (order-independent), notes. */
export function cartLineIdentityKey(
  item: Pick<
    CartItem,
    | "id"
    | "selected_variant"
    | "selected_variant_groups"
    | "selected_modifiers"
    | "selected_addons"
    | "notes"
    | "variant_name"
  >,
): string {
  const legacyVariant = item.selected_variant
    ? `${item.selected_variant.name}|${Number(item.selected_variant.price) || 0}`
    : String(item.variant_name || "")
        .trim()
        .toLowerCase();
  return [
    item.id,
    legacyVariant,
    variantGroupsKey(item.selected_variant_groups),
    sortedModifierKeys(item.selected_modifiers).join(","),
    sortedAddonKeys(item.selected_addons).join(","),
    normalizeNotes(item.notes),
  ].join("::");
}

export function findMatchingCartItemIndex(cart: CartItem[], candidate: CartItem): number {
  const key = cartLineIdentityKey(candidate);
  return cart.findIndex((line) => cartLineIdentityKey(line) === key);
}