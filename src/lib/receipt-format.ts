export interface ReceiptHeaderInput {
  orderNumber: string;
  createdAt?: string | Date;
  date?: string;
  cashierName?: string | null;
  orderType?: string | null;
  tableNumber?: string | null;
  customerName?: string | null;
  showCashier?: boolean;
}

export interface ReceiptItemInput {
  name: string;
  variantName?: string | null;
  selected_variant?: string | { name?: string | null } | null;
  selected_variant_groups?: Array<{
    group_name?: string | null;
    option_name?: string | null;
    options?: Array<string | (ReceiptModifierInput & { additional_price?: number | null })>;
  }>;
  modifiers?: Array<string | ReceiptModifierInput> | null;
  selected_modifiers?: Array<string | ReceiptModifierInput> | null;
  selected_addons?: Array<string | ReceiptModifierInput> | null;
  notes?: string | null;
  quantity?: number;
  qty?: number;
  price?: number | null;
  unit_price?: number | null;
  unit_base_price?: number | null;
  subtotal?: number | null;
}

export interface ReceiptModifierInput {
  name?: string | null;
  price?: number | null;
  price_adjustment?: number | null;
  additional_price?: number | null;
}

export interface FormattedReceiptItem {
  label: string;
  modifiers: string[];
}

export interface ReceiptItemPriceBreakdown {
  itemTotal: number;
  mainAmount: number;
  hasPaidAddons: boolean;
  addons: Array<{ name: string; amount: number }>;
}

const MAIN_VARIANTS = new Set(["small", "medium", "large", "regular", "jumbo"]);

export const RECEIPT_SETTINGS_PREVIEW_ITEMS: Array<
  ReceiptItemInput & { total: number; price: number; qty: number }
> = [
  {
    name: "Original",
    variantName: "Small",
    qty: 1,
    price: 13000,
    unit_base_price: 11000,
    total: 13000,
    selected_modifiers: [{ name: "Tidak Pedas", price: 0 }],
    selected_addons: [{ name: "Keju", price: 2000 }],
  },
];

export function sanitizeEscPosText(text: unknown): string {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\s*[•·]\s*/g, ", ")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\n]/g, "");
}

function parseVariantParts(value?: string | null): string[] {
  return String(value || "")
    .split(/[•·|,;\n]+/)
    .map((part) => part.trim().replace(/^\+\s*/, ""))
    .filter(Boolean);
}

function optionName(value: string | { name?: string | null }): string {
  return (typeof value === "string" ? value : value.name || "").trim();
}

function isAddonGroup(groupName?: string | null): boolean {
  return /topping|add-?on|extra|ekstra|tambahan|modifier|level/i.test(String(groupName || ""));
}

function getPaidModifiers(item: ReceiptItemInput): Array<{ name: string; price: number }> {
  const seen = new Set<string>();
  const selectedGroupAddons: ReceiptModifierInput[] = (item.selected_variant_groups || []).flatMap((group) => {
    if (!isAddonGroup(group.group_name || group.option_name)) return [];
    return (group.options || []).flatMap((option) => {
      if (typeof option === "string") return [];
      return [{
        name: optionName(option),
        price: option.price ?? option.price_adjustment ?? option.additional_price,
      }];
    });
  });
  return [
    ...(item.selected_addons || []),
    ...(item.selected_modifiers || []),
    ...(item.modifiers || []),
    ...selectedGroupAddons,
  ]
    .flatMap((modifier) => {
      if (typeof modifier === "string") return [];
      const name = String(modifier.name || "").trim();
      const price = Number(modifier.price ?? modifier.price_adjustment);
      const key = name.toLowerCase();
      if (!name || !Number.isFinite(price) || price <= 0 || seen.has(key)) return [];
      seen.add(key);
      return [{ name, price: Math.round(price) }];
    });
}

export function formatReceiptAmount(amount: number): string {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(
    Math.round(Number(amount) || 0),
  );
}

export function formatReceiptOrderNumber(orderNumber: string): string {
  return `#${String(orderNumber || "").replace(/^#+/, "")}`;
}

export function getReceiptItemPriceBreakdown(item: ReceiptItemInput): ReceiptItemPriceBreakdown {
  const quantity = Math.max(1, Math.floor(Number(item.quantity ?? item.qty ?? 1) || 1));
  const unitPrice = Number(item.price ?? item.unit_price) || 0;
  const rawTotal = item.subtotal ?? unitPrice * quantity;
  const itemTotal = Math.round(Number(rawTotal) || 0);
  const paidModifiers = getPaidModifiers(item);
  if (paidModifiers.length === 0) {
    return { itemTotal, mainAmount: itemTotal, hasPaidAddons: false, addons: [] };
  }

  const addons = paidModifiers.map(({ name, price }) => ({ name, amount: price * quantity }));
  const addonTotal = addons.reduce((sum, addon) => sum + addon.amount, 0);
  const baseUnitPrice = item.unit_base_price == null ? Number.NaN : Number(item.unit_base_price);
  const mainAmount = Number.isFinite(baseUnitPrice)
    ? Math.round(baseUnitPrice * quantity)
    : itemTotal - addonTotal;
  if (mainAmount < 0 || mainAmount + addonTotal !== itemTotal) {
    return { itemTotal, mainAmount: itemTotal, hasPaidAddons: false, addons: [] };
  }

  return { itemTotal, mainAmount, hasPaidAddons: true, addons };
}

function titleCaseModifier(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
    .join(" ");
}

export function formatReceiptItem(item: ReceiptItemInput): FormattedReceiptItem {
  const rawName = String(item.name || "").trim();
  const nameWithoutNote = rawName.replace(/\s*\[Catatan:[^\]]*\]\s*$/i, "");
  const noteInName = rawName.match(/\s*\[Catatan:\s*([^\]]*)\]\s*$/i)?.[1];
  const embeddedVariant = nameWithoutNote.match(/\s*\(([^()]*)\)\s*$/)?.[1];
  const cleanName = nameWithoutNote.replace(/\s*\([^()]*\)\s*$/, "").trim();
  const selectedVariant =
    typeof item.selected_variant === "string"
      ? item.selected_variant
      : item.selected_variant?.name;
  const groupedVariants = (item.selected_variant_groups || []).flatMap((group) => {
    if (isAddonGroup(group.group_name || group.option_name)) return [];
    const options = (group.options || []).map(optionName).filter(Boolean);
    const optionNameValue = String(group.option_name || "").trim();
    if (optionNameValue && !options.includes(optionNameValue)) options.push(optionNameValue);
    return options;
  });
  const groupedAddons = (item.selected_variant_groups || []).flatMap((group) =>
    isAddonGroup(group.group_name || group.option_name)
      ? (group.options || []).map(optionName).filter(Boolean)
      : [],
  );
  const variantParts = [
    ...parseVariantParts(item.variantName),
    ...parseVariantParts(selectedVariant),
    ...groupedVariants.flatMap(parseVariantParts),
    ...parseVariantParts(embeddedVariant),
  ].filter((part, index, parts) => parts.findIndex((other) => other.toLowerCase() === part.toLowerCase()) === index);
  const mainVariantIndex = variantParts.findIndex((part) =>
    MAIN_VARIANTS.has(part.toLowerCase()),
  );
  const rawPrimaryVariant =
    mainVariantIndex >= 0 ? variantParts.splice(mainVariantIndex, 1)[0] : variantParts.shift();
  const primaryVariant = rawPrimaryVariant ? titleCaseModifier(rawPrimaryVariant) : undefined;
  const itemQty = item.quantity ?? item.qty ?? 1;
  const label = sanitizeEscPosText([itemQty, cleanName, primaryVariant].filter(Boolean).join(" "));
  const extraModifiers = [
    ...variantParts,
    ...groupedAddons,
    ...(item.modifiers || []).flatMap((modifier) => parseVariantParts(optionName(modifier))),
    ...(item.selected_modifiers || []).flatMap((modifier) => parseVariantParts(optionName(modifier))),
    ...(item.selected_addons || []).flatMap((addon) => parseVariantParts(optionName(addon))),
    ...parseVariantParts(item.notes),
    ...parseVariantParts(noteInName),
  ];
  const seenModifiers = new Set<string>();
  const modifiers = extraModifiers
    .map((modifier) => sanitizeEscPosText(titleCaseModifier(modifier)))
    .filter((modifier) => {
      const key = modifier.toLowerCase();
      if (!modifier || seenModifiers.has(key)) return false;
      seenModifiers.add(key);
      return true;
    });

  return { label, modifiers };
}

function formatOrderType(orderType?: string | null, tableNumber?: string | null): string {
  const type = String(orderType || "Dine In")
    .replace(/_/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
    .join(" ");
  return tableNumber ? `${type} (Meja ${tableNumber})` : type;
}

export function formatReceiptDateTime(value?: string | Date): string {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatReceiptPaymentMethod(paymentMethod?: string | null): string {
  const method = String(paymentMethod || "cash").trim();
  return sanitizeEscPosText(/^cash$/i.test(method) ? "TUNAI" : method.toUpperCase());
}

export function buildCompactReceiptHeader(input: ReceiptHeaderInput): {
  orderLineLeft: string;
  orderLineRight: string;
  cashierLine: string;
  orderTypeLine: string;
  customerLine?: string;
} {
  const rawDate = input.createdAt || input.date;
  const customerName = String(input.customerName || "").trim();
  const orderTypeLine = sanitizeEscPosText(formatOrderType(input.orderType, input.tableNumber));
  return {
    orderLineLeft: sanitizeEscPosText(formatReceiptOrderNumber(input.orderNumber)),
    orderLineRight: formatReceiptDateTime(rawDate),
    cashierLine:
      input.showCashier === false
        ? orderTypeLine
        : sanitizeEscPosText(`Kasir: ${String(input.cashierName || "Kasir").trim()} | ${orderTypeLine}`),
    orderTypeLine,
    customerLine:
      customerName && customerName.toLowerCase() !== "pelanggan umum"
        ? sanitizeEscPosText(`Pelanggan: ${customerName}`)
        : undefined,
  };
}