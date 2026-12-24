import { formatDisplayOrderNumber } from "./order-number.ts";

export interface ReceiptHeaderInput {
  orderNumber: string;
  createdAt?: string | Date;
  date?: string;
  cashierName?: string | null;
  orderType?: string | null;
  tableNumber?: string | null;
  customerName?: string | null;
  customerQueueName?: string | null;
  showCashier?: boolean;
}

export interface ReceiptItemInput {
  name: string;
  variantName?: string | null;
  selected_variant?: string | { name?: string | null } | null;
  selected_variant_groups?: Array<{
    group_name?: string | null;
    option_name?: string | null;
    options?: Array<string | (ReceiptModifierInput & { group?: string | null })>;
  }>;
  selected_options?: Array<string | (ReceiptModifierInput & { group?: string | null })> | null;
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
  group?: string | null;
  price?: number | null;
  price_adjustment?: number | null;
  additional_price?: number | null;
  extra_price?: number | null;
  price_delta?: number | null;
  amount?: number | null;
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

/**
 * Membersihkan nama toko / nama outlet untuk header struk:
 * - menghapus kata "Cabang" (di awal, tengah, atau akhir) beserta label "Cabang:"
 * - mengubah pemisah "-" / ":" yang tersisa menjadi spasi agar judul satu baris
 *   seperti "Kebab's Choice Pasar Jum'at" tanpa kata "Cabang".
 */
export function normalizeReceiptHeaderLabel(value?: string | null): string {
  return String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s:|\-])cabang(?:\s*[:\-]\s*|\s+|$)/gi, "$1")
    .replace(/\s+-\s+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s:|\-]+|[\s:|\-]+$/g, "")
    .trim();
}

/**
 * Formats a single receipt header title combining store name and active outlet name
 * without duplicating either name or emitting "Cabang" / "Cabang:" anywhere.
 */
export function formatReceiptStoreTitle(
  storeName?: string | null,
  outletName?: string | null,
): string {
  const base = normalizeReceiptHeaderLabel(storeName);
  const branch = normalizeReceiptHeaderLabel(outletName);

  if (!branch) return base;
  if (!base) return branch;

  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  const normBase = normalize(base);
  const normBranch = normalize(branch);
  if (!normBranch || normBase === normBranch || normBase.includes(normBranch)) {
    return base;
  }
  if (normBranch.includes(normBase)) {
    return branch;
  }
  return `${base} ${branch}`;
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

function isMainVariantOption(groupName?: string | null, name?: string | null): boolean {
  return /ukuran|\bsize\b/i.test(String(groupName || "")) || MAIN_VARIANTS.has(String(name || "").trim().toLowerCase());
}

function selectedGroupOptions(item: ReceiptItemInput): ReceiptModifierInput[] {
  if (item.selected_options?.length) {
    return item.selected_options.flatMap((option) =>
      typeof option === "string" ? [{ name: option, price: 0 }] : [option],
    );
  }
  return (item.selected_variant_groups || []).flatMap((group) =>
    (group.options || []).flatMap((option) => {
      if (typeof option === "string") {
        return [{ name: option, group: group.group_name || group.option_name, price: 0 }];
      }
      return [{
        ...option,
        group: option.group || group.group_name || group.option_name,
      }];
    }),
  );
}

function modifierPrice(modifier: ReceiptModifierInput): number {
  return Number(
    modifier.price ??
      modifier.additional_price ??
      modifier.extra_price ??
      modifier.price_adjustment ??
      modifier.price_delta ??
      modifier.amount,
  );
}

function getPaidModifiers(item: ReceiptItemInput): Array<{ name: string; price: number }> {
  const seen = new Set<string>();
  const selectedGroupAddons = selectedGroupOptions(item).filter(
    (option) => !isMainVariantOption(option.group, option.name),
  );
  return [
    ...(item.selected_addons || []),
    ...(item.selected_modifiers || []),
    ...(item.modifiers || []),
    ...selectedGroupAddons,
  ]
    .flatMap((modifier) => {
      if (typeof modifier === "string") return [];
      const name = String(modifier.name || "").trim();
      const price = modifierPrice(modifier);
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
  return formatDisplayOrderNumber(orderNumber);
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
  const mainAmount = itemTotal - addonTotal;
  if (mainAmount < 0) {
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
  const groupOptions = selectedGroupOptions(item);
  const hasStructuredOptions = groupOptions.length > 0;
  const variantParts = hasStructuredOptions
    ? groupOptions
        .filter((option) => isMainVariantOption(option.group, option.name))
        .map((option) => optionName(option))
    : [
        ...parseVariantParts(item.variantName),
        ...parseVariantParts(selectedVariant),
        ...parseVariantParts(embeddedVariant),
      ];
  const uniqueVariantParts = variantParts.filter(
    (part, index, parts) => parts.findIndex((other) => other.toLowerCase() === part.toLowerCase()) === index,
  );
  const rawPrimaryVariant = hasStructuredOptions
    ? uniqueVariantParts.join(" ")
    : (() => {
        const mainVariantIndex = uniqueVariantParts.findIndex((part) =>
          MAIN_VARIANTS.has(part.toLowerCase()),
        );
        return mainVariantIndex >= 0
          ? uniqueVariantParts.splice(mainVariantIndex, 1)[0]
          : uniqueVariantParts.shift();
      })();
  const primaryVariant = rawPrimaryVariant
    ? rawPrimaryVariant.split(/\s+/).map(titleCaseModifier).join(" ")
    : undefined;
  const itemQty = item.quantity ?? item.qty ?? 1;
  const label = sanitizeEscPosText([itemQty, cleanName, primaryVariant].filter(Boolean).join(" "));
  const extraModifiers = [
    ...(!hasStructuredOptions ? uniqueVariantParts : []),
    ...groupOptions
      .filter((option) => !isMainVariantOption(option.group, option.name))
      .map(optionName),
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

const ORDER_TYPE_LABELS: Record<string, string> = {
  take_away: "Take Away",
  takeaway: "Take Away",
  whatsapp: "WhatsApp",
  gofood: "GoFood",
  grabfood: "GrabFood",
  shopeefood: "ShopeeFood",
  dine_in: "Dine In",
  delivery: "Delivery",
};

function formatOrderType(orderType?: string | null, tableNumber?: string | null): string {
  const raw = String(orderType || "dine_in").trim().toLowerCase().replace(/[\s-]+/g, "_");
  let type = ORDER_TYPE_LABELS[raw];
  if (!type) {
    type = String(orderType || "Dine In")
      .replace(/_/g, " ")
      .trim()
      .split(/\s+/)
      .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
      .join(" ");
  }
  return tableNumber ? `${type} (Meja ${tableNumber})` : type;
}

export function formatReceiptDateTime(value?: string | Date): string {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatReceiptPaymentMethod(paymentMethod?: string | null): string {
  const method = String(paymentMethod || "cash").trim();
  return sanitizeEscPosText(/^cash$/i.test(method) ? "TUNAI" : method.toUpperCase());
}

export function buildCompactReceiptHeader(input: ReceiptHeaderInput): {
  orderLineLeft: string;
  orderLineRight: string;
  detailLineLeft: string;
  detailLineRight: string;
  cashierLine: string;
  orderTypeLine: string;
  customerLine?: string;
} {
  const rawDate = input.createdAt || input.date;
  const customerName = String(input.customerName || "").trim();
  const queueName = String(input.customerQueueName || "").trim();
  const displayCustomer =
    customerName && customerName.toLowerCase() !== "pelanggan umum"
      ? customerName
      : queueName;
  const orderTypeLine = sanitizeEscPosText(formatOrderType(input.orderType, input.tableNumber));
  const detailLineLeft = displayCustomer ? sanitizeEscPosText(displayCustomer) : "";
  return {
    orderLineLeft: sanitizeEscPosText(formatReceiptOrderNumber(input.orderNumber)),
    orderLineRight: formatReceiptDateTime(rawDate),
    detailLineLeft,
    detailLineRight: orderTypeLine,
    orderTypeLine,
    cashierLine: orderTypeLine,
    customerLine: detailLineLeft || undefined,
  };
}