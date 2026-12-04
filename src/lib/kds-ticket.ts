import type { OpenBillLine } from "@/lib/open-bill-types";

export type KdsStation = "kitchen" | "bar";

export type KdsTicketItem = {
  quantity: number;
  name: string;
  variant_lines?: string[];
  modifier_lines?: string[];
  notes?: string | null;
  menu_item_id?: string | null;
  category_id?: string | null;
};

export type KdsCartLineInput = {
  menuItemId?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  name: string;
  quantity: number;
  notes?: string | null;
  variantLines?: string[];
  modifierLines?: string[];
};

export type CategoryStationLookup = Record<string, KdsStation>;

const DEFAULT_STATION: KdsStation = "kitchen";

export function buildCategoryStationMap(
  categories: Array<{ id: string; name?: string; kds_station?: string | null }>,
): CategoryStationLookup {
  const map: CategoryStationLookup = {};
  for (const c of categories) {
    const st: KdsStation = c.kds_station === "bar" ? "bar" : "kitchen";
    map[c.id] = st;
    if (c.name) map[c.name.trim().toLowerCase()] = st;
  }
  return map;
}

export function resolveLineStation(
  line: KdsCartLineInput,
  lookup: CategoryStationLookup,
): KdsStation {
  if (line.categoryId) {
    const byId = lookup[line.categoryId];
    if (byId) return byId;
  }
  if (line.categoryName) {
    const byName = lookup[line.categoryName.trim().toLowerCase()];
    if (byName) return byName;
  }
  return DEFAULT_STATION;
}

export function openBillLineToKdsInput(
  line: OpenBillLine,
  categoryNameByProductId?: Record<string, string>,
): KdsCartLineInput {
  const variantLines: string[] = [];
  const variantName = line.variant_name || line.selected_variant?.name || null;
  if (variantName) variantLines.push(variantName);
  for (const g of line.selected_variant_groups || []) {
    const names = (g.options || []).map((o) => o.name).filter(Boolean);
    if (names.length) {
      const label = `${g.group_name}: ${names.join(", ")}`;
      if (!variantLines.includes(label)) variantLines.push(label);
    }
  }
  const modifierLines: string[] = [];
  for (const m of line.selected_modifiers || []) if (m) modifierLines.push(m);
  for (const a of line.selected_addons || []) if (a?.name) modifierLines.push(`+${a.name}`);
  const productId = line.product_id ?? null;
  return {
    menuItemId: productId,
    categoryName: productId ? (categoryNameByProductId?.[productId] ?? null) : null,
    name: line.name,
    quantity: line.quantity,
    notes: line.notes ?? null,
    variantLines,
    modifierLines,
  };
}

export function splitLinesByStation(
  lines: KdsCartLineInput[],
  lookup: CategoryStationLookup,
): Record<KdsStation, KdsCartLineInput[]> {
  const out: Record<KdsStation, KdsCartLineInput[]> = { kitchen: [], bar: [] };
  for (const line of lines) {
    const st = resolveLineStation(line, lookup);
    out[st].push(line);
  }
  return out;
}

export function kdsInputsToTicketItems(lines: KdsCartLineInput[]): KdsTicketItem[] {
  return lines.map((l) => ({
    quantity: l.quantity,
    name: l.name,
    variant_lines: l.variantLines?.length ? l.variantLines : undefined,
    modifier_lines: l.modifierLines?.length ? l.modifierLines : undefined,
    notes: l.notes ?? null,
    menu_item_id: l.menuItemId ?? null,
    category_id: l.categoryId ?? null,
  }));
}

export type KdsStatus = "new" | "preparing" | "ready" | "served";

const NEXT_STATUS: Record<KdsStatus, KdsStatus | null> = {
  new: "preparing",
  preparing: "ready",
  ready: "served",
  served: null,
};

const PREV_STATUS: Record<KdsStatus, KdsStatus | null> = {
  new: null,
  preparing: "new",
  ready: "preparing",
  served: "ready",
};

export function nextKdsStatus(current: KdsStatus): KdsStatus | null {
  return NEXT_STATUS[current] ?? null;
}

export function prevKdsStatus(current: KdsStatus): KdsStatus | null {
  return PREV_STATUS[current] ?? null;
}

export function kdsActionLabel(current: KdsStatus): string | null {
  switch (current) {
    case "new":
      return "Mulai Proses";
    case "preparing":
      return "Siap Saji";
    case "ready":
      return "Selesai";
    default:
      return null;
  }
}
