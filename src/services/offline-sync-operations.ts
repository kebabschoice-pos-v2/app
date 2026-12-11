import { supabase } from "@/integrations/supabase/client";
import { isLikelyNetworkError, isShiftClientId } from "@/lib/network-errors";
import type { OfflineTransaction } from "@/services/offline-sync.service";
import {
  getPendingTransactions,
  markPendingTransactionFailed,
  openOfflineDatabase,
  queueOfflineTransaction,
  refreshPendingCount,
  removePendingTransaction,
} from "@/services/offline-sync.service";

export type OfflineOperationKind =
  | "shift_upsert"
  | "shift_close"
  | "shift_cashier_patch"
  | "cash_movement"
  | "stock_request"
  | "open_bill_upsert"
  | "login_activity";

export interface OfflineOperation {
  idempotency_key: string;
  kind: OfflineOperationKind;
  business_id: string;
  outlet_id?: string | null;
  client_shift_id?: string | null;
  created_at: string;
  status: "pending" | "syncing" | "failed";
  retry_count: number;
  error_message?: string;
  payload: Record<string, unknown>;
}

const FALLBACK_OPS_KEY = "kebabschoicepos_pending_operations_fallback";
const SHIFT_REMAP_KEY = "kebabschoicepos_shift_id_remap";

const KIND_ORDER: Record<OfflineOperationKind, number> = {
  shift_upsert: 10,
  shift_cashier_patch: 20,
  cash_movement: 30,
  stock_request: 40,
  open_bill_upsert: 50,
  login_activity: 60,
  shift_close: 90,
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function readShiftIdRemap(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(SHIFT_REMAP_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function writeShiftIdRemap(map: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SHIFT_REMAP_KEY, JSON.stringify(map));
  } catch {}
}

export function remapShiftId(shiftId: string | null | undefined): string | null {
  if (!shiftId) return null;
  if (isUuid(shiftId)) return shiftId;
  if (isShiftClientId(shiftId)) {
    const mapped = readShiftIdRemap()[shiftId];
    return mapped && isUuid(mapped) ? mapped : null;
  }
  return null;
}

async function readFallbackOps(): Promise<OfflineOperation[]> {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(FALLBACK_OPS_KEY) || "[]");
  } catch {
    return [];
  }
}

async function writeFallbackOps(ops: OfflineOperation[]): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(FALLBACK_OPS_KEY, JSON.stringify(ops));
  } catch {}
}

export async function getPendingOperations(): Promise<OfflineOperation[]> {
  const db = await openOfflineDatabase();
  if (!db) return readFallbackOps();

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_operations", "readonly");
      const store = tx.objectStore("pending_operations");
      const request = store.getAll();
      request.onsuccess = () => resolve((request.result || []) as OfflineOperation[]);
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function queueOfflineOperation(op: OfflineOperation): Promise<void> {
  const db = await openOfflineDatabase();
  if (!db) {
    const existing = await readFallbackOps();
    const deduped = existing.filter((o) => o.idempotency_key !== op.idempotency_key);
    deduped.push({ ...op, status: "pending", retry_count: op.retry_count || 0 });
    await writeFallbackOps(deduped);
    await refreshPendingCount();
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_operations", "readwrite");
      tx.objectStore("pending_operations").put({
        ...op,
        status: op.status || "pending",
        retry_count: op.retry_count || 0,
      });
      tx.oncomplete = async () => {
        await refreshPendingCount();
        resolve();
      };
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function removePendingOperation(idempotencyKey: string): Promise<void> {
  const db = await openOfflineDatabase();
  if (!db) {
    const next = (await readFallbackOps()).filter((o) => o.idempotency_key !== idempotencyKey);
    await writeFallbackOps(next);
    await refreshPendingCount();
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_operations", "readwrite");
      tx.objectStore("pending_operations").delete(idempotencyKey);
      tx.oncomplete = async () => {
        await refreshPendingCount();
        resolve();
      };
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function markPendingOperationFailed(idempotencyKey: string, message: string): Promise<void> {
  const db = await openOfflineDatabase();
  const apply = (rows: OfflineOperation[]) =>
    rows.map((o) =>
      o.idempotency_key === idempotencyKey
        ? {
            ...o,
            status: "failed" as const,
            retry_count: (Number(o.retry_count) || 0) + 1,
            error_message: String(message || "").slice(0, 500),
          }
        : o,
    );

  if (!db) {
    await writeFallbackOps(apply(await readFallbackOps()));
    await refreshPendingCount();
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_operations", "readwrite");
      const store = tx.objectStore("pending_operations");
      const req = store.get(idempotencyKey);
      req.onsuccess = () => {
        const row = req.result as OfflineOperation | undefined;
        if (row) store.put(apply([row])[0]);
      };
      tx.oncomplete = async () => {
        await refreshPendingCount();
        resolve();
      };
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function queueOfflineShiftUpsert(input: {
  idempotency_key: string;
  business_id: string;
  outlet_id?: string | null;
  client_shift_id: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineOperation({
    idempotency_key: input.idempotency_key,
    kind: "shift_upsert",
    business_id: input.business_id,
    outlet_id: input.outlet_id,
    client_shift_id: input.client_shift_id,
    created_at: new Date().toISOString(),
    status: "pending",
    retry_count: 0,
    payload: input.payload,
  });
}

export async function queueOfflineShiftClose(input: {
  idempotency_key: string;
  business_id: string;
  outlet_id?: string | null;
  client_shift_id: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineOperation({
    idempotency_key: input.idempotency_key,
    kind: "shift_close",
    business_id: input.business_id,
    outlet_id: input.outlet_id,
    client_shift_id: input.client_shift_id,
    created_at: new Date().toISOString(),
    status: "pending",
    retry_count: 0,
    payload: input.payload,
  });
}

export async function queueOfflineShiftCashierPatch(input: {
  idempotency_key: string;
  business_id: string;
  outlet_id?: string | null;
  client_shift_id?: string | null;
  shift_id?: string | null;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineOperation({
    idempotency_key: input.idempotency_key,
    kind: "shift_cashier_patch",
    business_id: input.business_id,
    outlet_id: input.outlet_id,
    client_shift_id: input.client_shift_id,
    created_at: new Date().toISOString(),
    status: "pending",
    retry_count: 0,
    payload: { ...input.payload, shift_id: input.shift_id },
  });
}

export async function queueOfflineCashMovement(input: {
  idempotency_key: string;
  business_id: string;
  outlet_id?: string | null;
  client_shift_id?: string | null;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineOperation({
    idempotency_key: input.idempotency_key,
    kind: "cash_movement",
    business_id: input.business_id,
    outlet_id: input.outlet_id,
    client_shift_id: input.client_shift_id,
    created_at: new Date().toISOString(),
    status: "pending",
    retry_count: 0,
    payload: input.payload,
  });
}

export async function queueOfflineStockRequest(input: {
  idempotency_key: string;
  business_id: string;
  outlet_id?: string | null;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineOperation({
    idempotency_key: input.idempotency_key,
    kind: "stock_request",
    business_id: input.business_id,
    outlet_id: input.outlet_id,
    created_at: new Date().toISOString(),
    status: "pending",
    retry_count: 0,
    payload: input.payload,
  });
}

export async function queueOfflineOpenBillUpsert(input: {
  idempotency_key: string;
  business_id: string;
  outlet_id?: string | null;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineOperation({
    idempotency_key: input.idempotency_key,
    kind: "open_bill_upsert",
    business_id: input.business_id,
    outlet_id: input.outlet_id,
    created_at: new Date().toISOString(),
    status: "pending",
    retry_count: 0,
    payload: input.payload,
  });
}

export async function queueOfflineLoginActivity(input: {
  idempotency_key: string;
  business_id: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  await queueOfflineOperation({
    idempotency_key: input.idempotency_key,
    kind: "login_activity",
    business_id: input.business_id,
    created_at: new Date().toISOString(),
    status: "pending",
    retry_count: 0,
    payload: input.payload,
  });
}

async function resolveShiftUuid(
  businessId: string,
  clientShiftId?: string | null,
  shiftUuid?: string | null,
): Promise<string | null> {
  if (shiftUuid && isUuid(shiftUuid)) return shiftUuid;
  if (clientShiftId) {
    const mapped = remapShiftId(clientShiftId);
    if (mapped) return mapped;
    const { data } = await supabase
      .from("pos_shifts" as any)
      .select("id")
      .eq("business_id", businessId)
      .eq("client_shift_id", clientShiftId)
      .maybeSingle();
    if ((data as any)?.id) {
      const id = String((data as any).id);
      const remap = readShiftIdRemap();
      remap[clientShiftId] = id;
      writeShiftIdRemap(remap);
      return id;
    }
  }
  return null;
}

async function syncShiftUpsert(op: OfflineOperation): Promise<void> {
  const clientShiftId = op.client_shift_id || String(op.payload.client_shift_id || "");
  if (!clientShiftId) throw new Error("client_shift_id wajib untuk shift_upsert");

  const existing = await resolveShiftUuid(op.business_id, clientShiftId);
  if (existing) return;

  const insertPayload = { ...op.payload, client_shift_id: clientShiftId };
  const { data, error } = await supabase
    .from("pos_shifts" as any)
    .insert(insertPayload as never)
    .select("id")
    .single();
  if (error) {
    const dup = await supabase
      .from("pos_shifts" as any)
      .select("id")
      .eq("business_id", op.business_id)
      .eq("client_shift_id", clientShiftId)
      .maybeSingle();
    if ((dup.data as any)?.id) return;
    throw error;
  }
  const id = String((data as any)?.id || "");
  if (!id) throw new Error("shift insert tanpa id");
  const remap = readShiftIdRemap();
  remap[clientShiftId] = id;
  writeShiftIdRemap(remap);
}

async function syncShiftClose(op: OfflineOperation): Promise<void> {
  const clientShiftId = op.client_shift_id || String(op.payload.client_shift_id || "");
  const shiftId = await resolveShiftUuid(
    op.business_id,
    clientShiftId,
    String(op.payload.shift_id || "") || null,
  );
  if (!shiftId) throw new Error("Shift belum ter-backfill");
  const patch = { ...op.payload };
  delete patch.client_shift_id;
  delete patch.shift_id;
  const { data, error } = await supabase
    .from("pos_shifts" as any)
    .update(patch as never)
    .eq("id", shiftId)
    .eq("business_id", op.business_id)
    .eq("status", "open")
    .select("id");
  if (error) throw error;
  if (!data?.length) {
    const closed = await supabase
      .from("pos_shifts" as any)
      .select("id, status")
      .eq("id", shiftId)
      .maybeSingle();
    if ((closed.data as any)?.status !== "closed") {
      throw new Error("Gagal menutup shift (tidak ditemukan / sudah ditutup di tempat lain)");
    }
  }
}

async function syncShiftCashierPatch(op: OfflineOperation): Promise<void> {
  const shiftId = await resolveShiftUuid(
    op.business_id,
    op.client_shift_id,
    String(op.payload.shift_id || "") || null,
  );
  if (!shiftId) throw new Error("Shift untuk patch kasir belum tersedia");
  const patch: Record<string, unknown> = {};
  if (op.payload.cashier_name) patch.cashier_name = op.payload.cashier_name;
  if (op.payload.cashier_id) patch.cashier_id = op.payload.cashier_id;
  if (op.payload.notes) patch.notes = op.payload.notes;
  patch.updated_at = new Date().toISOString();
  const { error } = await supabase
    .from("pos_shifts" as any)
    .update(patch as never)
    .eq("id", shiftId)
    .eq("business_id", op.business_id);
  if (error) throw error;
}

async function syncCashMovement(op: OfflineOperation): Promise<void> {
  const idem = op.idempotency_key;
  const { data: existing } = await supabase
    .from("cash_movements" as any)
    .select("id")
    .eq("business_id", op.business_id)
    .eq("idempotency_key", idem)
    .maybeSingle();
  if ((existing as any)?.id) return;

  const shiftId = await resolveShiftUuid(
    op.business_id,
    op.client_shift_id || String(op.payload.client_shift_id || ""),
    String(op.payload.shift_id || "") || null,
  );
  const payload: Record<string, unknown> = {
    ...op.payload,
    business_id: op.business_id,
    shift_id: shiftId,
    idempotency_key: idem,
    client_shift_id: op.client_shift_id || op.payload.client_shift_id || null,
  };
  const { error } = await supabase.from("cash_movements" as any).insert(payload as never);
  if (error) {
    if (String(error.message || "").toLowerCase().includes("duplicate")) return;
    throw error;
  }

  const moveType = payload.type;
  const moveAmount = Number(payload.amount) || 0;
  if (shiftId && (moveType === "in" || moveType === "out") && moveAmount > 0) {
    const { data: shiftRow } = await supabase
      .from("pos_shifts" as any)
      .select("total_cash_in, total_cash_out, expected_ending_cash, opening_cash, starting_cash, cash_sales")
      .eq("id", shiftId)
      .maybeSingle();
    if (shiftRow) {
      const amt = moveAmount;
      const base = Number((shiftRow as any).opening_cash ?? (shiftRow as any).starting_cash) || 0;
      const cashSales = Number((shiftRow as any).cash_sales) || 0;
      const cashIn = (Number((shiftRow as any).total_cash_in) || 0) + (moveType === "in" ? amt : 0);
      const cashOut = (Number((shiftRow as any).total_cash_out) || 0) + (moveType === "out" ? amt : 0);
      await supabase
        .from("pos_shifts" as any)
        .update({
          total_cash_in: cashIn,
          total_cash_out: cashOut,
          expected_ending_cash: base + cashSales + cashIn - cashOut,
          updated_at: new Date().toISOString(),
        } as never)
        .eq("id", shiftId);
    }
  }
}

async function syncStockRequest(op: OfflineOperation): Promise<void> {
  const clientRequestId = op.idempotency_key;
  const { data: existing } = await supabase
    .from("outlet_stock_requests" as any)
    .select("id")
    .eq("business_id", op.business_id)
    .eq("client_request_id", clientRequestId)
    .maybeSingle();
  if ((existing as any)?.id) return;
  const rows = Array.isArray(op.payload.rows) ? op.payload.rows : [op.payload];
  const payload = rows.map((row: any) => ({
    ...row,
    business_id: op.business_id,
    client_request_id: clientRequestId,
  }));
  const { error } = await supabase.from("outlet_stock_requests" as any).insert(payload as never);
  if (error) throw error;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("stock-requests:updated"));
  }
}

async function syncOpenBillUpsert(op: OfflineOperation): Promise<void> {
  const bill = op.payload.bill as Record<string, unknown>;
  if (!bill) throw new Error("open_bill payload.bill wajib");
  const billId = bill.id ? String(bill.id) : null;
  if (billId && isUuid(billId)) {
    const { error } = await supabase.from("open_bills" as any).update(bill as never).eq("id", billId);
    if (error) throw error;
    return;
  }
  const insertPayload = { ...bill };
  delete insertPayload.id;
  const { data, error } = await supabase
    .from("open_bills" as any)
    .insert(insertPayload as never)
    .select("id")
    .single();
  if (error) throw error;
  const newId = String((data as any)?.id || "");
  if (newId && op.payload.hold_id && typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem("kebabschoicepos_held_orders");
      if (raw) {
        const held = JSON.parse(raw) as Array<{ id: string; openBillId?: string }>;
        const next = held.map((h) =>
          h.id === op.payload.hold_id ? { ...h, openBillId: newId } : h,
        );
        localStorage.setItem("kebabschoicepos_held_orders", JSON.stringify(next));
      }
    } catch {}
  }
}

async function syncLoginActivity(op: OfflineOperation): Promise<void> {
  const clientEventId = String(op.payload.client_event_id || op.idempotency_key);
  const { data: existing } = await supabase
    .from("pos_login_activity" as any)
    .select("id")
    .eq("business_id", op.business_id)
    .eq("client_event_id", clientEventId)
    .maybeSingle();
  if ((existing as any)?.id) return;
  const { error } = await supabase.from("pos_login_activity" as any).insert(op.payload as never);
  if (error) throw error;
}

export async function remapShiftIdsInPendingTransactions(): Promise<void> {
  const pending = await getPendingTransactions();
  let changed = false;
  for (const tx of pending) {
    if (!tx.shift_id || !isShiftClientId(tx.shift_id)) continue;
    const mapped = remapShiftId(tx.shift_id);
    if (!mapped) continue;
    tx.shift_id = mapped;
    if (tx.raw_order_payload && typeof tx.raw_order_payload === "object") {
      (tx.raw_order_payload as any).shift_id = mapped;
    }
    changed = true;
    await queueOfflineTransaction(tx);
  }
  if (changed) await refreshPendingCount();
}

export async function remapShiftIdsInPendingOperations(): Promise<void> {
  const ops = await getPendingOperations();
  for (const op of ops) {
    if (op.payload.shift_id && isShiftClientId(String(op.payload.shift_id))) {
      const mapped = remapShiftId(String(op.payload.shift_id));
      if (mapped) op.payload.shift_id = mapped;
    }
    await queueOfflineOperation(op);
  }
}

export async function syncPendingOperations(): Promise<{ success: number; failed: number }> {
  const ops = (await getPendingOperations()).slice().sort((a, b) => {
    const ka = KIND_ORDER[a.kind] ?? 50;
    const kb = KIND_ORDER[b.kind] ?? 50;
    if (ka !== kb) return ka - kb;
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  });

  let success = 0;
  let failed = 0;

  for (const op of ops) {
    try {
      switch (op.kind) {
        case "shift_upsert":
          await syncShiftUpsert(op);
          break;
        case "shift_close":
          await syncShiftClose(op);
          break;
        case "shift_cashier_patch":
          await syncShiftCashierPatch(op);
          break;
        case "cash_movement":
          await syncCashMovement(op);
          break;
        case "stock_request":
          await syncStockRequest(op);
          break;
        case "open_bill_upsert":
          await syncOpenBillUpsert(op);
          break;
        case "login_activity":
          await syncLoginActivity(op);
          break;
        default:
          throw new Error(`Jenis operasi tidak dikenal: ${op.kind}`);
      }
      await removePendingOperation(op.idempotency_key);
      success++;
    } catch (err: any) {
      failed++;
      const msg = err?.message || "Gagal sinkron";
      if (!isLikelyNetworkError(err) && op.kind === "shift_close" && msg.includes("belum")) {
        // Shift belum terbuat — biarkan dalam antrean
      } else {
        await markPendingOperationFailed(op.idempotency_key, msg);
      }
    }
  }

  await remapShiftIdsInPendingTransactions();
  return { success, failed };
}

export async function countPendingOperations(): Promise<number> {
  return (await getPendingOperations()).length;
}

export function patchOfflineTransactionShiftIds(tx: OfflineTransaction): OfflineTransaction {
  if (!tx.shift_id) return tx;
  const mapped = remapShiftId(tx.shift_id);
  if (mapped && mapped !== tx.shift_id) {
    const next = { ...tx, shift_id: mapped };
    if (next.raw_order_payload && typeof next.raw_order_payload === "object") {
      (next.raw_order_payload as any).shift_id = mapped;
    }
    return next;
  }
  return tx;
}
