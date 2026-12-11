export type StockInventoryCandidate = {
  id?: string | null;
  name?: string | null;
  outlet_id?: string | null;
  stock?: number | null;
};

export type StockRequestOutletCandidate = {
  id: string;
  name: string;
};

export function chooseStockRequestOriginOutlet<T extends StockRequestOutletCandidate>(
  outlets: T[],
  destinationOutletId: string,
): T | null {
  const sources = outlets.filter((outlet) => outlet.id !== destinationOutletId);
  return sources.find((outlet) => /\b(hq|head office|gudang|warehouse|pusat)\b/i.test(outlet.name)) || null;
}

export function getStockForRequest(input: {
  inventoryItems: StockInventoryCandidate[];
  outletId: string;
  inventoryItemId?: string | null;
  itemName: string;
}): number | null {
  const normalizedName = input.itemName.trim().toLocaleLowerCase();
  const forOutlet = input.inventoryItems.filter((item) => item.outlet_id === input.outletId);
  const match =
    forOutlet.find((item) => item.name?.trim().toLocaleLowerCase() === normalizedName) ||
    forOutlet.find((item) => item.id === input.inventoryItemId);
  return match && Number.isFinite(Number(match.stock)) ? Number(match.stock) : null;
}