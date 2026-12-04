import type { CartItem } from "@/components/kebabschoicepos/data";
import type { OpenBillLine } from "@/lib/open-bill-types";

export function cartItemsToOpenBillLines(items: CartItem[]): OpenBillLine[] {
  return items.map((item) => ({
    cart_item_id: item.cart_item_id,
    product_id: item.id,
    name: item.name,
    quantity: item.quantity,
    unit_price: item.unit_price,
    base_price: item.base_price,
    variant_name: item.variant_name,
    selected_variant: item.selected_variant,
    selected_modifiers: item.selected_modifiers,
    selected_addons: item.selected_addons,
    selected_variant_groups: item.selected_variant_groups,
    notes: item.notes,
    paid_qty: 0,
  }));
}

export function openBillLinesToCartItems(lines: OpenBillLine[]): CartItem[] {
  return lines.map((line) => ({
    id: line.product_id || line.cart_item_id,
    cart_item_id: line.cart_item_id,
    name: line.name,
    quantity: line.quantity,
    unit_price: line.unit_price,
    base_price: line.base_price ?? line.unit_price,
    price: line.unit_price,
    variant_name: line.variant_name,
    selected_variant: line.selected_variant,
    selected_modifiers: line.selected_modifiers,
    selected_addons: line.selected_addons,
    selected_variant_groups: line.selected_variant_groups,
    notes: line.notes,
  })) as CartItem[];
}

