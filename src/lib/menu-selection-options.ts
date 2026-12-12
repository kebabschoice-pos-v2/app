export interface SelectedMenuOption {
  name: string;
  group: string;
  price: number;
}

export function getSelectedMenuOptionPrice(option: any): number {
  const rawPrice =
    option?.price ??
    option?.additional_price ??
    option?.extra_price ??
    option?.price_adjustment ??
    option?.price_delta ??
    option?.amount ??
    0;
  const price = Number(rawPrice);
  return Number.isFinite(price) ? price : 0;
}

export function normalizeSelectedMenuOptions(groups: unknown): SelectedMenuOption[] {
  if (!Array.isArray(groups)) return [];

  return groups.flatMap((group: any) => {
    const groupName = String(group?.group_name ?? group?.group ?? group?.name ?? "").trim();
    const options = Array.isArray(group?.options) ? group.options : [];
    return options.flatMap((option: any) => {
      const name = String(typeof option === "string" ? option : option?.name ?? "").trim();
      if (!name) return [];
      const price = typeof option === "string" ? 0 : getSelectedMenuOptionPrice(option);
      return [{
        name,
        group: String(option?.group ?? groupName).trim(),
        price,
      }];
    });
  });
}