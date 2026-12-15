export interface WasteBomLine {
  inventory_item_id: string;
  item_name: string;
  quantity: number;
  unit: string;
  unit_cost?: number;
}

export interface WasteRecipeLine {
  inventory_item_id: string;
  item_name: string;
  quantity: number;
  unit: string;
  inventory_unit: string;
  yield_per_unit?: number | null;
  yield_unit?: string | null;
  unit_cost?: number;
}

export interface WasteNotice {
  id: string;
  feature: "waste";
  title: string;
  description: string;
  updatedAt: string;
  to: "/waste";
}

export function isWasteInventoryOutletCompatible(
  inventoryOutletId: string | null | undefined,
  wasteOutletId: string | null | undefined,
): boolean {
  return !inventoryOutletId || inventoryOutletId === wasteOutletId;
}

export function createWasteIdempotencyKeyStore(source: "pos" | "hq") {
  let key: string | null = null;
  return {
    get() {
      if (!key) {
        key = `waste_${source}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      }
      return key;
    },
    clear() {
      key = null;
    },
  };
}

export function buildPendingWasteNotices<
  T extends {
    id: string;
    item_name: string;
    outlet_name?: string | null;
    status?: string | null;
    created_at: string;
  },
>(records: T[], isUnread: (record: T, updatedAt: string) => boolean): WasteNotice[] {
  return records.flatMap((record) => {
    const updatedAt = record.created_at;
    if (!isWastePending(record.status || "pending") || !isUnread(record, updatedAt)) return [];
    return [
      {
        id: record.id,
        feature: "waste" as const,
        title: `Laporan waste: ${record.item_name}`,
        description: `${record.outlet_name || "Outlet"} menunggu persetujuan`,
        updatedAt,
        to: "/waste" as const,
      },
    ];
  });
}

function normalizeWasteUnit(value: string): string {
  const unit = value.trim().toLowerCase();
  const aliases: Record<string, string> = {
    g: "gram",
    gr: "gram",
    kilo: "kg",
    kilogram: "kg",
    l: "liter",
    litre: "liter",
    mililiter: "ml",
    milliliter: "ml",
    pc: "pcs",
  };
  return aliases[unit] || unit;
}

function convertWasteRecipeQuantity(
  quantity: number,
  recipeUnit: string,
  inventoryUnit: string,
  yieldPerUnit?: number | null,
  yieldUnit?: string | null,
): number {
  const from = normalizeWasteUnit(recipeUnit);
  const to = normalizeWasteUnit(inventoryUnit);
  const yieldUnitNormalized = normalizeWasteUnit(yieldUnit || "");
  if (from === to) return quantity;
  if (from === "gram" && to === "kg") return quantity / 1000;
  if (from === "kg" && to === "gram") return quantity * 1000;
  if (from === "ml" && to === "liter") return quantity / 1000;
  if (from === "liter" && to === "ml") return quantity * 1000;
  const yieldCapacity = Number(yieldPerUnit) || 0;
  if (yieldCapacity > 0) {
    let adjusted = quantity;
    if (from === "kg" && (yieldUnitNormalized === "gram" || !yieldUnitNormalized)) adjusted *= 1000;
    else if (from === "liter" && (yieldUnitNormalized === "ml" || !yieldUnitNormalized))
      adjusted *= 1000;
    else if (from === "gram" && yieldUnitNormalized === "kg") adjusted /= 1000;
    else if (from === "ml" && yieldUnitNormalized === "liter") adjusted /= 1000;
    return adjusted / yieldCapacity;
  }
  throw new Error(`Satuan resep ${recipeUnit} tidak dapat dikonversi`);
}

export function expandWasteBom(
  recipeLines: WasteRecipeLine[],
  menuQuantity: number,
  yieldPortions = 1,
): WasteBomLine[] {
  if (!Number.isFinite(menuQuantity) || menuQuantity <= 0) {
    throw new Error("Jumlah menu harus lebih dari 0");
  }
  if (!Number.isFinite(yieldPortions) || yieldPortions <= 0) {
    throw new Error("Hasil resep tidak valid");
  }
  if (!recipeLines.length) throw new Error("Menu belum memiliki resep/BOM");

  const scale = menuQuantity / yieldPortions;
  return recipeLines.map((line) => {
    const quantity = convertWasteRecipeQuantity(
      Number(line.quantity) * scale,
      line.unit,
      line.inventory_unit,
      line.yield_per_unit,
      line.yield_unit,
    );
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error(`Jumlah resep ${line.item_name} tidak valid`);
    }
    return {
      inventory_item_id: line.inventory_item_id,
      item_name: line.item_name,
      quantity,
      unit: line.inventory_unit,
      unit_cost: Number(line.unit_cost) || 0,
    };
  });
}

export function filterWasteByReason<T extends { reason: string }>(rows: T[], reason: string): T[] {
  return reason === "all" ? rows : rows.filter((row) => row.reason === reason);
}

export function isWastePending(status: string): boolean {
  return status === "pending";
}

export function isWasteUnread(status: string, createdAt: string, lastSeenAt: number): boolean {
  return status === "pending" && new Date(createdAt).getTime() > lastSeenAt;
}
