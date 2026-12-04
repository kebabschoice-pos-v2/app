export type KitchenTicketItem = {
  quantity: number;
  name: string;
  variantLines?: string[];
  notes?: string | null;
};

export type KitchenTicketInput = {
  orderNumber: string;
  createdAt: string | Date;
  channelLabel: string;
  cashierName?: string | null;
  tableNumber?: string | null;
  items: KitchenTicketItem[];
};

const PRICE_LIKE = /(rp\.?\s*[\d.,]+|total|subtotal|harga|bayar|qr)/i;

export function formatKitchenChannelLabel(params: {
  orderType?: string | null;
  channel?: string | null;
  tableNumber?: string | null;
}): string {
  const ch = String(params.channel || params.orderType || "dine_in").toLowerCase();
  if (ch === "take_away" || ch === "takeaway") return "TAKE AWAY";
  if (ch === "dine_in") {
    const table = params.tableNumber?.trim();
    return table ? `DINE IN — Meja ${table}` : "DINE IN";
  }
  if (ch === "gofood") return "GOFOOD";
  if (ch === "grabfood") return "GRABFOOD";
  if (ch === "shopeefood") return "SHOPEEFOOD";
  if (ch === "delivery") return "DELIVERY";
  return ch.replace(/_/g, " ").toUpperCase();
}

/**
 * Plain-text kitchen ticket body (no prices, totals, QR, or promo footer).
 */
export function buildKitchenTicketText(input: KitchenTicketInput): string {
  const lines: string[] = [];
  const dt =
    typeof input.createdAt === "string"
      ? new Date(input.createdAt)
      : input.createdAt;
  const jam = Number.isNaN(dt.getTime())
    ? "-"
    : dt.toLocaleString("id-ID", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" });

  lines.push("TIKET DAPUR");
  lines.push(`No. Order: ${input.orderNumber}`);
  lines.push(`Jam: ${jam}`);
  lines.push(`Tipe: ${input.channelLabel}`);
  if (input.cashierName?.trim()) lines.push(`Kasir: ${input.cashierName.trim()}`);
  lines.push("--------------------------------");

  for (const item of input.items) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    lines.push(`${qty}x ${item.name}`);
    for (const v of item.variantLines || []) {
      if (v?.trim()) lines.push(`   ${v.trim()}`);
    }
    if (item.notes?.trim()) lines.push(`   * ${item.notes.trim()}`);
  }

  lines.push("--------------------------------");
  lines.push(" ");
  return lines.join("\n");
}

export function kitchenTicketContainsForbiddenPricing(text: string): boolean {
  if (!text) return false;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (PRICE_LIKE.test(t) && !/^\d+x\s/i.test(t)) return true;
  }
  return false;
}

export function cartLinesFromReceiptItems(
  items: Array<{
    name: string;
    quantity: number;
    selected_variant?: string | null;
    selected_variant_groups?: Array<{ group_name?: string; option_name?: string }>;
    selected_modifiers?: Array<{ name?: string }>;
    selected_addons?: Array<{ name?: string }>;
    notes?: string | null;
  }>,
): KitchenTicketItem[] {
  return items.map((it) => {
    const variantLines: string[] = [];
    if (it.selected_variant) variantLines.push(it.selected_variant);
    for (const g of it.selected_variant_groups || []) {
      const label = [g.group_name, g.option_name].filter(Boolean).join(": ");
      if (label) variantLines.push(label);
    }
    for (const m of it.selected_modifiers || []) {
      if (m?.name) variantLines.push(m.name);
    }
    for (const a of it.selected_addons || []) {
      if (a?.name) variantLines.push(`+ ${a.name}`);
    }
    return {
      quantity: it.quantity,
      name: it.name,
      variantLines,
      notes: it.notes,
    };
  });
}
