/** Serialized cart line stored in open_bills.items (jsonb). */
export type OpenBillLine = {
  cart_item_id: string;
  product_id?: string | null;
  name: string;
  quantity: number;
  unit_price: number;
  base_price?: number;
  variant_name?: string | null;
  selected_variant?: { name: string; price: number } | null;
  selected_modifiers?: string[];
  selected_addons?: { name: string; price: number }[];
  selected_variant_groups?: {
    group_id?: string;
    group_name: string;
    selection_type: "single" | "multiple";
    options: { id?: string; name: string; price: number }[];
  }[];
  notes?: string;
  paid_qty?: number;
};

export type OpenBillRecord = {
  id: string;
  business_id: string;
  outlet_id: string;
  table_id: string | null;
  table_number: string | null;
  bill_label: string | null;
  order_channel: string;
  status: "open" | "partially_paid" | "settled" | "cancelled";
  items: OpenBillLine[];
  subtotal: number;
  discount_amount: number;
  paid_amount: number;
  cashier_id?: string | null;
  cashier_name?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  discount_type?: "nominal" | "percent";
  discount_value?: number;
  order_notes?: string | null;
  customer_queue_name?: string | null;
  bom_done?: boolean;
  split_group_id?: string | null;
  split_next_index?: number;
  split_total_parts?: number;
  /**
   * `true` = baris ini HANYA ada di cache lokal karena penulisan ke Supabase
   * gagal (offline / error server). ID diawali `local_`. Pemanggil wajib
   * memperlakukan ini sebagai belum tersinkron — jangan tampilkan sebagai
   * sukses tersimpan di server.
   */
  pending_sync?: boolean;
};

export type OutletTableRecord = {
  id: string;
  business_id: string;
  outlet_id: string;
  table_number: string;
  table_name: string | null;
  zone: string;
  capacity: number;
  status: "available" | "occupied" | "billing";
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
};

export function openBillLinesSubtotal(lines: OpenBillLine[]): number {
  let sum = 0;
  for (const line of lines) {
    const qty = Number(line.quantity) || 0;
    const price = Number(line.unit_price) || 0;
    sum += qty * price;
  }
  return Math.round(sum);
}

export function openBillRemainingAmount(
  bill: Pick<OpenBillRecord, "subtotal" | "discount_amount" | "paid_amount">,
): number {
  const total = Math.max(0, Number(bill.subtotal) - Number(bill.discount_amount || 0));
  return Math.max(0, Math.round(total - Number(bill.paid_amount || 0)));
}

export function mapOpenBillStatusToTableStatus(
  billStatus: OpenBillRecord["status"] | null,
): OutletTableRecord["status"] {
  if (!billStatus || billStatus === "cancelled" || billStatus === "settled") return "available";
  if (billStatus === "partially_paid") return "billing";
  return "occupied";
}

