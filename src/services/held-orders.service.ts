import type { OpenBillLine, OpenBillRecord } from "@/lib/open-bill-types";
import { openBillLinesSubtotal } from "@/lib/open-bill-types";
import { isLikelyNetworkError } from "@/lib/network-errors";
import { queueOfflineOpenBillUpsert } from "@/services/offline-sync-operations";
import { isOnline } from "@/services/offline-sync.service";
import { listOpenBillsForOutlet, saveOpenBill } from "@/services/table-bill.service";
import { supabase } from "@/integrations/supabase/client";

export const HELD_ORDERS_STORAGE_KEY = "kebabschoicepos_held_orders";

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
    const raw = localStorage.getItem(HELD_ORDERS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as HeldOrderPayload[]) : [];
  } catch {
    return [];
  }
}

export function writeHeldOrdersToStorage(orders: HeldOrderPayload[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(HELD_ORDERS_STORAGE_KEY, JSON.stringify(orders));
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
  const bills = await listOpenBillsForOutlet(input.outletId, input.businessId);
  const holdBills = bills.filter((b) => !b.table_id && b.status === "open");
  const byBillId = new Map<string, HeldOrderPayload>();
  for (const h of input.local) {
    if (h.openBillId) byBillId.set(h.openBillId, h);
  }

  const merged: HeldOrderPayload[] = [...input.local];
  for (const bill of holdBills) {
    if (byBillId.has(bill.id)) continue;
    const existsLocal = merged.some((h) => h.openBillId === bill.id);
    if (existsLocal) continue;
    const sub = Number(bill.subtotal) || openBillLinesSubtotal(bill.items || []);
    merged.push({
      id: `hold_ob_${bill.id}`,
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
