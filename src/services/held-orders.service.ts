import type { OpenBillLine, OpenBillRecord } from "@/lib/open-bill-types";
import { openBillLinesSubtotal } from "@/lib/open-bill-types";
import { isLikelyNetworkError } from "@/lib/network-errors";
import { queueOfflineOpenBillUpsert } from "@/services/offline-sync-operations";
import { isOnline } from "@/services/offline-sync.service";
import { listOpenBillsForOutlet, saveOpenBill } from "@/services/table-bill.service";
import { supabase } from "@/integrations/supabase/client";

export const HELD_ORDERS_STORAGE_KEY = "kebabschoicepos_held_orders";
export const HELD_ORDERS_META_KEY = "kebabschoicepos_held_orders_meta";
export const HELD_ORDERS_SCHEMA_VERSION = 2;

const LEGACY_HELD_ORDER_KEYS = [
  "kebabschoice_held_orders",
  "kebabschoicepos_held_orders_v1",
] as const;

type HeldOrdersStorageMeta = {
  v: number;
  removedHoldIds: string[];
  removedOpenBillIds: string[];
};

function emptyHeldOrdersMeta(): HeldOrdersStorageMeta {
  return { v: HELD_ORDERS_SCHEMA_VERSION, removedHoldIds: [], removedOpenBillIds: [] };
}

function readHeldOrdersMeta(): HeldOrdersStorageMeta {
  if (typeof window === "undefined") return emptyHeldOrdersMeta();
  try {
    const raw = localStorage.getItem(HELD_ORDERS_META_KEY);
    if (!raw) return emptyHeldOrdersMeta();
    const parsed = JSON.parse(raw) as Partial<HeldOrdersStorageMeta>;
    return {
      v: Number(parsed.v) || HELD_ORDERS_SCHEMA_VERSION,
      removedHoldIds: Array.isArray(parsed.removedHoldIds)
        ? parsed.removedHoldIds.map(String)
        : [],
      removedOpenBillIds: Array.isArray(parsed.removedOpenBillIds)
        ? parsed.removedOpenBillIds.map(String)
        : [],
    };
  } catch {
    return emptyHeldOrdersMeta();
  }
}

function writeHeldOrdersMeta(meta: HeldOrdersStorageMeta): void {
  if (typeof window === "undefined") return;
  try {
    const cap = 400;
    const trimmed: HeldOrdersStorageMeta = {
      v: HELD_ORDERS_SCHEMA_VERSION,
      removedHoldIds: meta.removedHoldIds.slice(-cap),
      removedOpenBillIds: meta.removedOpenBillIds.slice(-cap),
    };
    localStorage.setItem(HELD_ORDERS_META_KEY, JSON.stringify(trimmed));
  } catch {}
}

/** Tandai hold/bill supaya tidak muncul lagi setelah dipulihkan, dibayar, atau dihapus. */
export function tombstoneHeldOrder(holdId: string, openBillId?: string | null): void {
  const id = String(holdId || "").trim();
  if (!id) return;
  const meta = readHeldOrdersMeta();
  if (!meta.removedHoldIds.includes(id)) meta.removedHoldIds.push(id);
  const ob = String(openBillId || "").trim();
  if (ob && !meta.removedOpenBillIds.includes(ob)) meta.removedOpenBillIds.push(ob);
  writeHeldOrdersMeta(meta);
}

function isValidHeldOrderPayload(order: HeldOrderPayload): boolean {
  if (!order?.id) return false;
  if (!Array.isArray(order.items) || order.items.length === 0) return false;
  return true;
}

export function purgeAndSortHeldOrders(orders: HeldOrderPayload[]): HeldOrderPayload[] {
  const meta = readHeldOrdersMeta();
  const removedH = new Set(meta.removedHoldIds);
  const removedOb = new Set(meta.removedOpenBillIds);
  const seen = new Set<string>();
  const out: HeldOrderPayload[] = [];
  for (const h of orders) {
    if (!isValidHeldOrderPayload(h)) continue;
    if (removedH.has(h.id)) continue;
    if (h.openBillId && removedOb.has(h.openBillId)) continue;
    if (seen.has(h.id)) continue;
    seen.add(h.id);
    out.push(h);
  }
  return out.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

function migrateLegacyHeldOrderKeys(): HeldOrderPayload[] | null {
  if (typeof window === "undefined") return null;
  for (const key of LEGACY_HELD_ORDER_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as HeldOrderPayload[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        localStorage.removeItem(key);
        return parsed;
      }
      localStorage.removeItem(key);
    } catch {
      try {
        localStorage.removeItem(key);
      } catch {}
    }
  }
  return null;
}

export type HeldOrderPayload = {
  id: string;
  createdAt: string;
  outletId?: string;
  openBillId?: string;
  orderType: string;
  tableNumber?: string;
  customerQueueName?: string;
  ojolOrderCode?: string;
  orderNotes?: string;
  items: unknown[];
  discountType: "nominal" | "percent";
  discountValue: number;
  customerPhone?: string;
  paymentMethod?: "cash" | "qris" | "ewallet" | "card";
  heldFromPayment?: boolean;
  qrisPendingSnapshot?: Record<string, unknown> | null;
};

export function readHeldOrdersFromStorage(): HeldOrderPayload[] {
  if (typeof window === "undefined") return [];
  try {
    const legacy = migrateLegacyHeldOrderKeys();
    const raw = localStorage.getItem(HELD_ORDERS_STORAGE_KEY);
    const parsed = legacy || (raw ? (JSON.parse(raw) as HeldOrderPayload[]) : []);
    const cleaned = purgeAndSortHeldOrders(Array.isArray(parsed) ? parsed : []);
    if (cleaned.length !== (Array.isArray(parsed) ? parsed.length : 0) || legacy) {
      writeHeldOrdersToStorage(cleaned);
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function writeHeldOrdersToStorage(orders: HeldOrderPayload[]): void {
  if (typeof window === "undefined") return;
  try {
    const cleaned = purgeAndSortHeldOrders(orders);
    localStorage.setItem(HELD_ORDERS_STORAGE_KEY, JSON.stringify(cleaned));
  } catch {}
}

function orderChannelFromHeld(hold: HeldOrderPayload): string {
  return String(hold.orderType || "take_away");
}

export function buildOpenBillInputFromHeld(
  hold: HeldOrderPayload,
  lines: OpenBillLine[],
  businessId: string,
  outletId: string,
): Parameters<typeof saveOpenBill>[0] {
  const sub = openBillLinesSubtotal(lines);
  const disc =
    hold.discountType === "percent"
      ? Math.round(sub * (Number(hold.discountValue) / 100))
      : Math.round(Number(hold.discountValue) || 0);
  return {
    business_id: businessId,
    outlet_id: outletId,
    table_id: null,
    bill_label:
      hold.customerQueueName ||
      `Hold ${new Date(hold.createdAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`,
    order_channel: orderChannelFromHeld(hold) as OpenBillRecord["order_channel"],
    items: lines,
    subtotal: Math.round(sub),
    discount_amount: disc,
    status: "open",
  };
}

/** Simpan hold ke open_bills (online) atau antrean offline-sync. */
export async function syncHeldOrderToOpenBill(input: {
  hold: HeldOrderPayload;
  businessId: string;
  outletId: string;
  lines: OpenBillLine[];
}): Promise<string | null> {
  const billInput = buildOpenBillInputFromHeld(
    input.hold,
    input.lines,
    input.businessId,
    input.outletId,
  );
  const idempotency = `hold_ob_${input.hold.id}`;

  if (!isOnline()) {
    await queueOfflineOpenBillUpsert({
      idempotency_key: idempotency,
      business_id: input.businessId,
      outlet_id: input.outletId,
      payload: { hold_id: input.hold.id, bill: billInput },
    });
    return null;
  }

  try {
    const bill = await saveOpenBill(billInput);
    // `pending_sync` = saveOpenBill gagal ke Supabase dan hanya menimpan lokal
    // dengan id `local_...`. Jangan kembalikan id itu sebagai openBillId server;
    // antrekan ke offline-sync agar tersinkron ulang saat koneksi pulih.
    if (bill?.pending_sync || (bill && String(bill.id).startsWith("local_"))) {
      await queueOfflineOpenBillUpsert({
        idempotency_key: idempotency,
        business_id: input.businessId,
        outlet_id: input.outletId,
        payload: { hold_id: input.hold.id, bill: billInput },
      });
      return null;
    }
    return bill?.id ?? null;
  } catch (err) {
    if (isLikelyNetworkError(err as { message?: string })) {
      await queueOfflineOpenBillUpsert({
        idempotency_key: idempotency,
        business_id: input.businessId,
        outlet_id: input.outletId,
        payload: { hold_id: input.hold.id, bill: billInput },
      });
      return null;
    }
    console.warn("[held-orders] open_bills sync:", err);
    return null;
  }
}

export async function cancelOpenBillById(billId: string, reason?: string): Promise<void> {
  if (!billId) return;
  try {
    await supabase
      .from("open_bills" as any)
      .update({
        status: "cancelled",
        notes: reason ? `Pembatalan Hold: ${reason.trim()}` : null,
        updated_at: new Date().toISOString(),
      } as never)
      .eq("id", billId);
  } catch (err) {
    if (!isLikelyNetworkError(err as { message?: string })) {
      console.warn("[held-orders] cancel open bill:", err);
    }
  }
}

/** Gabungkan cache lokal dengan open_bills (tanpa meja) dari Supabase. */
export async function hydrateHeldOrdersFromOpenBills(input: {
  businessId: string;
  outletId: string;
  local: HeldOrderPayload[];
  openBillLinesToCartItems: (lines: OpenBillLine[]) => unknown[];
}): Promise<HeldOrderPayload[]> {
  const meta = readHeldOrdersMeta();
  const removedOb = new Set(meta.removedOpenBillIds);
  const removedHold = new Set(meta.removedHoldIds);
  const bills = await listOpenBillsForOutlet(input.outletId, input.businessId);
  const holdBills = bills.filter(
    (b) => !b.table_id && b.status === "open" && !removedOb.has(b.id),
  );
  const byBillId = new Map<string, HeldOrderPayload>();
  for (const h of input.local) {
    if (h.openBillId) byBillId.set(h.openBillId, h);
  }

  const merged: HeldOrderPayload[] = purgeAndSortHeldOrders([...input.local]);
  for (const bill of holdBills) {
    if (byBillId.has(bill.id)) continue;
    const existsLocal = merged.some((h) => h.openBillId === bill.id);
    if (existsLocal) continue;
    const syntheticId = `hold_ob_${bill.id}`;
    if (removedHold.has(syntheticId)) continue;
    const sub = Number(bill.subtotal) || openBillLinesSubtotal(bill.items || []);
    merged.push({
      id: syntheticId,
      createdAt: bill.created_at || bill.updated_at || new Date().toISOString(),
      outletId: input.outletId,
      openBillId: bill.id,
      orderType: String(bill.order_channel || "take_away"),
      customerQueueName: bill.bill_label || undefined,
      items: input.openBillLinesToCartItems(bill.items || []) as unknown[],
      discountType: "nominal",
      discountValue: Number(bill.discount_amount) || 0,
      orderNotes: undefined,
    });
  }
  return merged.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}
