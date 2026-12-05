export type PosTaxSettings = {
  taxEnabled: boolean;
  taxRate: number;
  taxName: string;
  taxMode: "inclusive" | "exclusive";
  serviceEnabled: boolean;
  serviceRate: number;
  effectiveTaxRate: number;
};

export function resolvePosTaxSettings(
  databaseConfig: Record<string, unknown> | null | undefined,
  localConfig: Record<string, unknown> | null | undefined,
  defaults: Omit<PosTaxSettings, "effectiveTaxRate">,
): PosTaxSettings {
  const config = databaseConfig || localConfig || defaults;
  const taxEnabled =
    typeof config.taxEnabled === "boolean" ? config.taxEnabled : defaults.taxEnabled;
  const taxRate = taxEnabled
    ? Math.max(0, Number(config.taxRate ?? defaults.taxRate) || 0)
    : 0;

  return {
    taxEnabled,
    taxRate,
    effectiveTaxRate: taxEnabled ? taxRate : 0,
    taxName: String(config.taxName || defaults.taxName),
    taxMode: config.taxMode === "inclusive" ? "inclusive" : "exclusive",
    serviceEnabled:
      typeof config.serviceEnabled === "boolean"
        ? config.serviceEnabled
        : defaults.serviceEnabled,
    serviceRate: Math.max(0, Number(config.serviceRate ?? defaults.serviceRate) || 0),
  };
}

export function calculatePosTaxAmount(
  taxableBase: number,
  effectiveTaxRate: number,
  taxMode: "inclusive" | "exclusive",
): number {
  if (effectiveTaxRate <= 0) return 0;
  if (taxMode === "inclusive") {
    return Math.round(taxableBase * (effectiveTaxRate / (100 + effectiveTaxRate)));
  }
  return Math.round((taxableBase * effectiveTaxRate) / 100);
}