import { supabase } from "@/integrations/supabase/client";
import type { OpenBillLine, OpenBillRecord, OutletTableRecord } from "@/lib/open-bill-types";
import {
  mapOpenBillStatusToTableStatus,
  openBillLinesSubtotal,
  openBillRemainingAmount,
} from "@/lib/open-bill-types";

const TABLES_CACHE_PREFIX = "kebabschoicepos_outlet_tables_";
const OPEN_BILLS_CACHE_PREFIX = "kebabschoicepos_open_bills_";

function isMissingRelationError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || "").toLowerCase();
  return (
    msg.includes("does not exist") ||
    msg.includes("could not find") ||
    msg.includes("schema cache") ||
    msg.includes("42p01")
  );
}

function readCache<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* non-blocking */
  }
}

function normalizeTable(row: Record<string, unknown>): OutletTableRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    outlet_id: String(row.outlet_id),
    table_number: String(row.table_number),
    table_name: row.table_name ? String(row.table_name) : null,
    zone: String(row.zone || "Indoor"),
    capacity: Number(row.capacity) || 4,
    status: (row.status as OutletTableRecord["status"]) || "available",
    is_active: row.is_active !== false,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function normalizeOpenBill(row: Record<string, unknown>): OpenBillRecord {
  const itemsRaw = row.items;
  const items = Array.isArray(itemsRaw) ? (itemsRaw as OpenBillLine[]) : [];
  const meta =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? (row.metadata as unknown as Record<string, unknown>)
      : {};
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    outlet_id: String(row.outlet_id),
    table_id: row.table_id ? String(row.table_id) : null,
    table_number: row.table_number ? String(row.table_number) : null,
    bill_label: row.bill_label ? String(row.bill_label) : null,
    order_channel: String(row.order_channel || "dine_in"),
    status: (row.status as OpenBillRecord["status"]) || "open",
    items,
    subtotal: Number(row.subtotal) || 0,
    discount_amount: Number(row.discount_amount) || 0,
    paid_amount: Number(row.paid_amount) || 0,
    cashier_id: row.cashier_id ? String(row.cashier_id) : null,
    cashier_name: row.cashier_name ? String(row.cashier_name) : null,
    notes: row.notes ? String(row.notes) : null,
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || new Date().toISOString()),
    discount_type: meta.discount_type as OpenBillRecord["discount_type"],
    discount_value: meta.discount_value != null ? Number(meta.discount_value) : undefined,
    order_notes: meta.order_notes ? String(meta.order_notes) : null,
    customer_queue_name: meta.customer_queue_name ? String(meta.customer_queue_name) : null,
    bom_done: meta.bom_done === true,
    split_group_id: meta.split_group_id ? String(meta.split_group_id) : null,
    split_next_index: meta.split_next_index != null ? Number(meta.split_next_index) : undefined,
    split_total_parts: meta.split_total_parts != null ? Number(meta.split_total_parts) : undefined,
    pending_sync: row.pending_sync === true || meta.pending_sync === true,
  };
}

export async function listOutletTables(
  outletId: string,
  businessId: string,
): Promise<OutletTableRecord[]> {
  const cacheKey = `${TABLES_CACHE_PREFIX}${outletId}`;
  try {
    const { data, error } = await supabase
      .from("outlet_tables" as any)
      .select("*")
      .eq("outlet_id", outletId)
      .eq("business_id", businessId)
      .eq("is_active", true)
      .order("table_number", { ascending: true });
    if (error) throw error;
    const list = (data || []).map((r) => normalizeTable(r as unknown as Record<string, unknown>));
    writeCache(cacheKey, list);
    return list;
  } catch (err) {
    if (!isMissingRelationError(err)) console.warn("[table-bill] listOutletTables:", err);
    return readCache<OutletTableRecord[]>(cacheKey) || [];
  }
}

export async function upsertOutletTable(
  input: Omit<OutletTableRecord, "id" | "created_at" | "updated_at"> & { id?: string },
): Promise<OutletTableRecord | null> {
  const payload = {
    ...input,
    updated_at: new Date().toISOString(),
  };
  try {
    const { data, error } = await supabase
      .from("outlet_tables" as any)
      .upsert(payload as never)
      .select("*")
      .single();
    if (error) throw error;
    return normalizeTable(data as unknown as Record<string, unknown>);
  } catch (err) {
    if (!isMissingRelationError(err)) console.warn("[table-bill] upsertOutletTable:", err);
    return null;
  }
}

export async function deleteOutletTable(id: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("outlet_tables" as any).delete().eq("id", id);
    if (error) throw error;
    return true;
  } catch (err) {
    if (!isMissingRelationError(err)) console.warn("[table-bill] deleteOutletTable:", err);
    return false;
  }
}

export async function generateOutletTables(params: {
  businessId: string;
  outletId: string;
  count: number;
  zone?: string;
  startAt?: number;
}): Promise<OutletTableRecord[]> {
  const start = params.startAt ?? 1;
  const zone = params.zone || "Indoor";
  const created: OutletTableRecord[] = [];
  for (let i = 0; i < params.count; i++) {
    const num = String(start + i);
    const row = await upsertOutletTable({
      business_id: params.businessId,
      outlet_id: params.outletId,
      table_number: num,
      table_name: `Meja ${num}`,
      zone,
      capacity: 4,
      status: "available",
      is_active: true,
    });
    if (row) created.push(row);
  }
  return created;
}

export async function listOpenBillsForOutlet(
  outletId: string,
  businessId: string,
): Promise<OpenBillRecord[]> {
  const cacheKey = `${OPEN_BILLS_CACHE_PREFIX}${outletId}`;
  try {
    const { data, error } = await supabase
      .from("open_bills" as any)
      .select("*")
      .eq("outlet_id", outletId)
      .eq("business_id", businessId)
      .in("status", ["open", "partially_paid"])
      .order("updated_at", { ascending: false });
    if (error) throw error;
    const list = (data || []).map((r) => normalizeOpenBill(r as unknown as Record<string, unknown>));
    writeCache(cacheKey, list);
    return list;
  } catch (err) {
    if (!isMissingRelationError(err)) console.warn("[table-bill] listOpenBillsForOutlet:", err);
    return readCache<OpenBillRecord[]>(cacheKey) || [];
  }
}

export async function saveOpenBill(
  bill: Partial<OpenBillRecord> & {
    business_id: string;
    outlet_id: string;
    items: OpenBillLine[];
  },
): Promise<OpenBillRecord | null> {
  const subtotal = openBillLinesSubtotal(bill.items);
  const paid = Number(bill.paid_amount) || 0;
  const discount = Number(bill.discount_amount) || 0;
  const remaining = openBillRemainingAmount({
    subtotal,
    discount_amount: discount,
    paid_amount: paid,
  });
  let status: OpenBillRecord["status"] = bill.status || "open";
  if (status !== "cancelled" && status !== "settled") {
    if (remaining <= 0 && subtotal - discount > 0) status = "settled";
    else if (paid > 0) status = "partially_paid";
    else status = "open";
  }

  const payload: Record<string, unknown> = {
    business_id: bill.business_id,
    outlet_id: bill.outlet_id,
    table_id: bill.table_id ?? null,
    table_number: bill.table_number ?? null,
    bill_label: bill.bill_label ?? bill.table_number ?? "Hold",
    order_channel: bill.order_channel || "dine_in",
    status,
    items: bill.items,
    subtotal,
    discount_amount: discount,
    paid_amount: paid,
    cashier_id: bill.cashier_id ?? null,
    cashier_name: bill.cashier_name ?? null,
    notes: bill.notes ?? null,
    updated_at: new Date().toISOString(),
    metadata: {
      discount_type: bill.discount_type,
      discount_value: bill.discount_value,
      order_notes: bill.order_notes,
      customer_queue_name: bill.customer_queue_name,
      bom_done: bill.bom_done === true,
      split_group_id: bill.split_group_id ?? null,
      split_next_index: bill.split_next_index,
      split_total_parts: bill.split_total_parts,
    },
  };
  if (bill.id && !String(bill.id).startsWith("local_")) payload.id = bill.id;

  const cacheKey = `${OPEN_BILLS_CACHE_PREFIX}${bill.outlet_id}`;

  try {
    let data;
    if (bill.id && !String(bill.id).startsWith("local_")) {
      const res = await supabase
        .from("open_bills" as any)
        .update(payload as never)
        .eq("id", bill.id)
        .select("*")
        .single();
      if (res.error) throw res.error;
      data = res.data;
    } else {
      payload.created_at = new Date().toISOString();
      const res = await supabase
        .from("open_bills" as any)
        .insert(payload as never)
        .select("*")
        .single();
      if (res.error) throw res.error;
      data = res.data;
    }
    const normalized = normalizeOpenBill(data as unknown as Record<string, unknown>);
    const cached = readCache<OpenBillRecord[]>(cacheKey) || [];
    const next = [normalized, ...cached.filter((b) => b.id !== normalized.id)].filter(
      (b) => b.status === "open" || b.status === "partially_paid",
    );
    writeCache(cacheKey, next);
    if (normalized.table_id || normalized.table_number) {
      await syncTableStatusFromBill(normalized);
    }
    return normalized;
  } catch (err) {
    if (!isMissingRelationError(err)) console.warn("[table-bill] saveOpenBill:", err);

    // Gagal tulis ke Supabase. Mengembalikan record lokal dengan id asli
    // seolah-olah ID itu ada di server adalah sukses palsu: pembayaran
    // berikutnya akan menargetkan baris yang tidak pernah ada. Semua record
    // fallback memakai id `local_` + penanda `pending_sync: true` agar
    // pemanggil dapat membedakan "tersimpan di server" vs "hanya lokal".
    const local: OpenBillRecord = {
      id: bill.id || `local_${Date.now()}`,
      business_id: bill.business_id,
      outlet_id: bill.outlet_id,
      table_id: bill.table_id ?? null,
      table_number: bill.table_number ?? null,
      bill_label: bill.bill_label ?? null,
      order_channel: bill.order_channel || "dine_in",
      status,
      items: bill.items,
      subtotal,
      discount_amount: discount,
      paid_amount: paid,
      cashier_id: bill.cashier_id ?? null,
      cashier_name: bill.cashier_name ?? null,
      notes: bill.notes ?? null,
      created_at: bill.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
      discount_type: bill.discount_type,
      discount_value: bill.discount_value,
      order_notes: bill.order_notes,
      customer_queue_name: bill.customer_queue_name,
      bom_done: bill.bom_done === true,
      split_group_id: bill.split_group_id ?? null,
      split_next_index: bill.split_next_index,
      split_total_parts: bill.split_total_parts,
      pending_sync: true,
    };
    const cached = readCache<OpenBillRecord[]>(cacheKey) || [];
    const replaced = cached.filter((b) => b.id !== local.id && b.id !== bill.id);
    writeCache(
      cacheKey,
      [local, ...replaced].filter(
        (b) => b.status === "open" || b.status === "partially_paid",
      ),
    );
    if (local.table_id || local.table_number) await syncTableStatusFromBill(local);
    return local;
  }
}

export async function syncTableStatusFromBill(bill: OpenBillRecord): Promise<void> {
  if (!bill.table_id && !bill.table_number) return;
  const tableStatus = mapOpenBillStatusToTableStatus(bill.status);
  const cacheKey = `${TABLES_CACHE_PREFIX}${bill.outlet_id}`;
  const cachedTables = readCache<OutletTableRecord[]>(cacheKey);
  if (cachedTables) {
    writeCache(
      cacheKey,
      cachedTables.map((table) =>
        table.id === bill.table_id ||
        (!bill.table_id && table.table_number === bill.table_number)
          ? { ...table, status: tableStatus }
          : table,
      ),
    );
  }
  try {
    let query = supabase
      .from("outlet_tables" as any)
      .update({ status: tableStatus, updated_at: new Date().toISOString() } as never);
    query = bill.table_id
      ? query.eq("id", bill.table_id)
      : query.eq("outlet_id", bill.outlet_id).eq("table_number", bill.table_number);
    const { error } = await query;
    if (error && !isMissingRelationError(error)) {
      console.warn("[table-bill] syncTableStatusFromBill:", error);
    }
  } catch {
    /* offline / missing table */
  }
}

export async function releaseTable(tableId: string): Promise<void> {
  if (typeof window !== "undefined") {
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (!key || !key.startsWith(TABLES_CACHE_PREFIX)) continue;
        const tables = readCache<OutletTableRecord[]>(key);
        if (!tables) continue;
        writeCache(
          key,
          tables.map((table) =>
            table.id === tableId ? { ...table, status: "available" } : table,
          ),
        );
      }
    } catch {}
  }
  try {
    const { error } = await supabase
      .from("outlet_tables" as any)
      .update({ status: "available", updated_at: new Date().toISOString() } as never)
      .eq("id", tableId);
    if (error && !isMissingRelationError(error)) {
      console.warn("[table-bill] releaseTable:", error);
    }
  } catch {
    /* ignore */
  }
}

function lineQtySum(lines: OpenBillLine[], cartItemId: string): number {
  return lines
    .filter((l) => l.cart_item_id === cartItemId)
    .reduce((acc, l) => acc + (Number(l.quantity) || 0), 0);
}

export function openBillKitchenDelta(previous: OpenBillLine[], next: OpenBillLine[]): OpenBillLine[] {
  const ids = new Set([...previous, ...next].map((l) => l.cart_item_id));
  const delta: OpenBillLine[] = [];
  for (const id of ids) {
    const diff = lineQtySum(next, id) - lineQtySum(previous, id);
    if (diff > 0) {
      const template = next.find((l) => l.cart_item_id === id) || previous.find((l) => l.cart_item_id === id);
      if (template) delta.push({ ...template, quantity: diff });
    }
  }
  return delta;
}

export function mergeOpenBillLines(a: OpenBillLine[], b: OpenBillLine[]): OpenBillLine[] {
  const merged = a.map((line) => ({ ...line }));
  for (const line of b) {
    const idx = merged.findIndex((x) => x.cart_item_id === line.cart_item_id);
    if (idx >= 0 && merged[idx]) {
      merged[idx] = {
        ...merged[idx]!,
        quantity: (Number(merged[idx]!.quantity) || 0) + (Number(line.quantity) || 0),
      };
    } else {
      merged.push({ ...line });
    }
  }
  return merged;
}

export async function moveOpenBillToTable(
  bill: OpenBillRecord,
  target: OutletTableRecord,
): Promise<OpenBillRecord | null> {
  if (bill.table_id && bill.table_id !== target.id) {
    await releaseTable(bill.table_id);
  }
  return saveOpenBill({
    ...bill,
    business_id: bill.business_id,
    outlet_id: bill.outlet_id,
    table_id: target.id,
    table_number: target.table_number,
    bill_label: target.table_name || `Meja ${target.table_number}`,
    items: bill.items,
  });
}

export async function applyOpenBillPayment(
  bill: OpenBillRecord,
  paymentAmount: number,
  nextItems?: OpenBillLine[],
  metadataPatch?: Partial<Pick<OpenBillRecord, "bom_done" | "split_group_id" | "split_next_index" | "split_total_parts">>,
): Promise<OpenBillRecord | null> {
  const items = nextItems ?? bill.items;
  const subtotal = openBillLinesSubtotal(items);
  const paid = (Number(bill.paid_amount) || 0) + Math.round(Number(paymentAmount) || 0);
  const discount = Number(bill.discount_amount) || 0;
  const remaining = Math.max(0, Math.round(subtotal - discount - paid));
  const status: OpenBillRecord["status"] =
    remaining <= 0 ? "settled" : "partially_paid";
  const saved = await saveOpenBill({
    ...bill,
    business_id: bill.business_id,
    outlet_id: bill.outlet_id,
    items,
    subtotal,
    paid_amount: paid,
    status,
    ...metadataPatch,
  });
  return saved;
}

export async function mergeOpenBillsInto(
  target: OpenBillRecord,
  source: OpenBillRecord,
): Promise<OpenBillRecord | null> {
  if (target.id === source.id) return target;
  const items = mergeOpenBillLines(target.items, source.items);
  const paid = (Number(target.paid_amount) || 0) + (Number(source.paid_amount) || 0);
  const merged = await saveOpenBill({
    ...target,
    business_id: target.business_id,
    outlet_id: target.outlet_id,
    items,
    paid_amount: paid,
  });
  await saveOpenBill({
    ...source,
    business_id: source.business_id,
    outlet_id: source.outlet_id,
    items: [],
    status: "cancelled",
    paid_amount: 0,
  });
  if (source.table_id) await releaseTable(source.table_id);
  return merged;
}

