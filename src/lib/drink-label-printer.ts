export type DrinkLabelSize = "40x30" | "50x30" | "40x60" | "58mm";
export type DrinkLabelProtocol = "tspl" | "escpos";

export type DrinkLabelCategory = {
  id?: string | null;
  name?: string | null;
  kds_station?: string | null;
};

export type DrinkLabelOrderItem = {
  name: string;
  productName?: string | null;
  product_name?: string | null;
  quantity?: number;
  qty?: number;
  category?: string | DrinkLabelCategory | null;
  category_name?: string | null;
  categoryName?: string | null;
  category_id?: string | null;
  categoryId?: string | null;
  kds_station?: string | null;
  variant_name?: string | null;
  variantName?: string | null;
  selected_variant?: string | { name?: string | null } | null;
  selected_variant_groups?: Array<{
    group_name?: string | null;
    option_name?: string | null;
    options?: Array<{ name?: string | null } | string>;
  }>;
  selected_modifiers?: Array<string | { name?: string | null }>;
  selected_addons?: Array<string | { name?: string | null }>;
  notes?: string | null;
};

export type DrinkLabelOrder = {
  orderNumber?: string | number | null;
  order_number?: string | number | null;
  orderType?: string | null;
  order_type?: string | null;
  order_channel?: string | null;
  channel?: string | null;
  tableNumber?: string | null;
  table_number?: string | null;
  createdAt?: string | Date | null;
  created_at?: string | Date | null;
  items: DrinkLabelOrderItem[];
};

export type DrinkLabel = {
  orderNumber: string;
  channelLabel: string;
  time: string;
  drinkName: string;
  options: string[];
  cupNumber: string;
};

const TSPL_SIZES: Record<Exclude<DrinkLabelSize, "58mm">, { width: number; height: number }> = {
  "40x30": { width: 40, height: 30 },
  "50x30": { width: 50, height: 30 },
  "40x60": { width: 40, height: 60 },
};

function normalizedName(value: unknown): string {
  return String(value || "").trim().toLowerCase();
}

function getCategoryName(item: DrinkLabelOrderItem): string {
  if (typeof item.category === "string") return item.category.trim();
  return String(
    item.category?.name || item.category_name || item.categoryName || "",
  ).trim();
}

function isDrinkItem(item: DrinkLabelOrderItem, categories: DrinkLabelCategory[]): boolean {
  const itemCategory = typeof item.category === "object" ? item.category : null;
  const categoryId = String(item.category_id || item.categoryId || itemCategory?.id || "").trim();
  const categoryName = getCategoryName(item);
  const category = categories.find((entry) => {
    const sameId = categoryId && String(entry.id || "").trim() === categoryId;
    const sameName = categoryName && normalizedName(entry.name) === normalizedName(categoryName);
    return Boolean(sameId || sameName);
  });
  const station = itemCategory?.kds_station || item.kds_station || category?.kds_station;
  if (station) return station === "bar";

  // Older category rows may not include kds_station; only the explicit drink category is a fallback.
  return /\b(minuman|drinks?|beverages?)\b/i.test(category?.name || categoryName);
}

function optionText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    return String((value as { name?: string }).name || "").trim();
  }
  return "";
}

function collectOptions(item: DrinkLabelOrderItem): string[] {
  const options: string[] = [];
  const selectedVariant =
    typeof item.selected_variant === "string"
      ? item.selected_variant
      : item.selected_variant?.name;
  const variant = selectedVariant || item.variant_name || item.variantName;
  if (variant?.trim()) options.push(variant.trim());

  for (const group of item.selected_variant_groups || []) {
    const names = (group.options || []).map(optionText).filter(Boolean);
    const optionName = group.option_name?.trim();
    if (optionName && !names.includes(optionName)) names.push(optionName);
    const label = [group.group_name?.trim(), names.join(", ")].filter(Boolean).join(": ");
    if (label) options.push(label);
  }

  for (const modifier of item.selected_modifiers || []) {
    const text = optionText(modifier);
    if (text) options.push(text);
  }
  for (const addon of item.selected_addons || []) {
    const text = optionText(addon);
    if (text) options.push(text.startsWith("+") ? text : `+ ${text}`);
  }
  if (item.notes?.trim()) options.push(`Catatan: ${item.notes.trim()}`);

  return options.filter((value, index) => options.indexOf(value) === index);
}

function formatChannel(order: DrinkLabelOrder): string {
  const channel = String(
    order.channel || order.order_channel || order.orderType || order.order_type || "dine_in",
  ).toLowerCase();
  if (channel === "take_away" || channel === "takeaway") return "TAKE AWAY";
  if (channel === "dine_in") {
    const table = String(order.tableNumber || order.table_number || "").trim();
    return table ? `DINE IN | MEJA ${table}` : "DINE IN";
  }
  return channel.replace(/_/g, " ").toUpperCase();
}

function formatTime(value: string | Date | null | undefined): string {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  return Number.isNaN(date.getTime())
    ? "--:--"
    : date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

export function buildDrinkLabels(
  order: DrinkLabelOrder,
  categories: DrinkLabelCategory[] = [],
): DrinkLabel[] {
  const drinkItems = (order.items || []).filter((item) => isDrinkItem(item, categories));
  const totalCups = drinkItems.reduce((sum, item) => {
    const quantity = Number(item.quantity ?? item.qty) || 0;
    return sum + Math.max(0, Math.floor(quantity));
  }, 0);
  if (totalCups === 0) return [];

  const rawOrderNumber = String(order.orderNumber || order.order_number || "-").trim();
  const orderNumber = rawOrderNumber.startsWith("#") ? rawOrderNumber.slice(1) : rawOrderNumber;
  const createdAt = order.createdAt || order.created_at;
  const time = formatTime(createdAt);
  const channelLabel = formatChannel(order);
  const labels: DrinkLabel[] = [];
  let cupIndex = 0;

  for (const item of drinkItems) {
    const quantity = Math.max(0, Math.floor(Number(item.quantity ?? item.qty) || 0));
    for (let index = 0; index < quantity; index += 1) {
      cupIndex += 1;
      labels.push({
        orderNumber,
        channelLabel,
        time,
        drinkName: String(item.productName || item.product_name || item.name || "Minuman").trim(),
        options: collectOptions(item),
        cupNumber: `${cupIndex}/${totalCups}`,
      });
    }
  }
  return labels;
}

function toSafeAscii(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/[^A-Za-z0-9 .,/#:+()_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapText(text: string, maxLength: number): string[] {
  const safeText = toSafeAscii(text);
  if (!safeText) return [];
  const words = safeText.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (word.length > maxLength) {
      if (line) lines.push(line);
      line = "";
      for (let offset = 0; offset < word.length; offset += maxLength) {
        const part = word.slice(offset, offset + maxLength);
        if (part.length === maxLength) lines.push(part);
        else line = part;
      }
      continue;
    }
    if (line && `${line} ${word}`.length > maxLength) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function tsplString(text: string): string {
  return toSafeAscii(text).replace(/"/g, "");
}

function resolveTsplSize(labelSize: DrinkLabelSize | undefined) {
  return TSPL_SIZES[labelSize as Exclude<DrinkLabelSize, "58mm">] || TSPL_SIZES["40x30"];
}

export function encodeTsplDrinkLabels(
  labels: DrinkLabel[],
  options: { labelSize?: DrinkLabelSize; gapMm?: number } = {},
): string {
  const { width, height } = resolveTsplSize(options.labelSize);
  const gap = Math.min(20, Math.max(0, Number(options.gapMm) || 0));
  const widthDots = width * 8;
  const headerChars = Math.max(16, Math.floor((widthDots - 24) / 8));
  const nameChars = Math.max(6, Math.floor((widthDots - 24) / 24));
  const detailChars = Math.max(16, Math.floor((widthDots - 24) / 8));

  return labels
    .map((label) => {
      const headerLines = wrapText(
        `#${label.orderNumber} | ${label.channelLabel} | ${label.time}`,
        headerChars,
      );
      const nameLines = wrapText(label.drinkName, nameChars);
      const detailLines = label.options.flatMap((option) => wrapText(option, detailChars));
      const lines = [
        `SIZE ${width} mm,${height} mm`,
        `GAP ${gap} mm,0 mm`,
        "DIRECTION 1",
        "CLS",
      ];
      let y = 10;
      for (const line of headerLines) {
        lines.push(`TEXT 12,${y},"1",0,1,1,"${tsplString(line)}"`);
        y += 16;
      }
      y += 2;
      for (const line of nameLines) {
        lines.push(`TEXT 12,${y},"0",0,2,2,"${tsplString(line)}"`);
        y += 30;
      }
      y += 2;
      for (const line of detailLines) {
        lines.push(`TEXT 12,${y},"1",0,1,1,"${tsplString(line)}"`);
        y += 16;
      }
      const cupY = Math.max(y + 2, height * 8 - 38);
      lines.push(`TEXT 12,${cupY},"0",0,2,2,"${tsplString(label.cupNumber)}"`);
      lines.push("PRINT 1,1");
      return lines.join("\r\n");
    })
    .join("\r\n");
}

export function encodeEscPosDrinkLabels(labels: DrinkLabel[]): Uint8Array {
  const bytes: number[] = [];
  const append = (...values: number[]) => bytes.push(...values);
  const appendText = (text: string) => {
    const safeText = text
      .split(/\r?\n/)
      .map(toSafeAscii)
      .join("\n");
    for (const char of safeText) bytes.push(char.charCodeAt(0));
  };

  for (const label of labels) {
    append(0x1b, 0x40, 0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
    appendText(wrapText(label.drinkName, 22).join("\n"));
    append(0x0a, 0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00, 0x1b, 0x61, 0x00);
    appendText(`#${label.orderNumber} | ${label.channelLabel} | ${label.time}\n`);
    for (const option of label.options) appendText(`${wrapText(option, 32).join("\n")}\n`);
    append(0x1b, 0x61, 0x02, 0x1b, 0x45, 0x01);
    appendText(label.cupNumber);
    append(0x1b, 0x45, 0x00, 0x1b, 0x61, 0x00, 0x0a, 0x1b, 0x64, 0x02);
  }
  return new Uint8Array(bytes);
}