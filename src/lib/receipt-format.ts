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
    option_name?: string | null;
    options?: Array<{ name?: string | null } | string>;
  }>;
  modifiers?: Array<string | { name?: string | null }> | null;
  selected_modifiers?: Array<string | { name?: string | null }> | null;
  selected_addons?: Array<string | { name?: string | null }> | null;
  notes?: string | null;
  quantity?: number;
  qty?: number;
}

export interface FormattedReceiptItem {
  label: string;
  modifiers: string[];
}

const MAIN_VARIANTS = new Set(["small", "medium", "large", "regular", "jumbo"]);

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
    const options = (group.options || []).map(optionName).filter(Boolean);
    const optionNameValue = String(group.option_name || "").trim();
    if (optionNameValue && !options.includes(optionNameValue)) options.push(optionNameValue);
    return options;
  });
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
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${pad(date.getFullYear() % 100)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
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
    orderLineLeft: sanitizeEscPosText(`#${input.orderNumber}`),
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