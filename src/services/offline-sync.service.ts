import { supabase } from "@/integrations/supabase/client";

export interface CachedCatalogData {
  outlet_id: string;
  business_id: string;
  products: any[];
  categories: any[];
  variant_groups?: any[];
  cached_at: string;
}

export interface OfflineTransaction {
  idempotency_key: string;
  order_number: string;
  business_id: string;
  outlet_id: string;
  shift_id?: string | null;
  cash_amount?: number;
  cashier_name: string;
  customer_id?: string | null;
  customer_name?: string | null;
  payment_method: string;
  total: number;
  created_at: string;
  items: any[];
  status: "pending" | "syncing" | "failed";
  error_message?: string;
  retry_count: number;
  raw_order_payload: any;
  raw_order_items_payload: any[];
  stock_depletions?: Array<{
    inventory_item_id: string;
    quantity: number;
    unit: string;
    product_name: string;
  }>;
  product_depletions?: Array<{
    product_id: string;
    quantity: number;
  }>;
}

export interface NetworkSyncStatus {
  isOnline: boolean;
  online: boolean;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
}

const DB_NAME = "kebabschoicepos_offline_db";
const DB_VERSION = 2;
const FALLBACK_TX_STORAGE_KEY = "kebabschoicepos_pending_transactions_fallback";

// Check SSR safety
export function isClient(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  return true;
}

export function isIndexedDBSupported(): boolean {
  return isClient() && typeof indexedDB !== "undefined";
}

let lastServerRequestSuccess = true;

export function reportNetworkSuccess(): void {
  lastServerRequestSuccess = true;
  const online = isOnline();
  const wasOnline = currentNetworkStatus.isOnline;
  currentNetworkStatus.isOnline = online;
  currentNetworkStatus.online = online;
  if (!wasOnline && online) {
    notifyStatusSubscribers();
  }
}

export function reportNetworkFailure(error?: any): void {
  // STRICT RULE: Only mark offline if the browser's navigator.onLine is explicitly false!
  // Never mark offline due to Supabase query, schema, RLS, 400, or 404 errors.
  if (typeof window !== "undefined" && typeof navigator !== "undefined" && navigator.onLine === false) {
    lastServerRequestSuccess = false;
    if (currentNetworkStatus.isOnline || currentNetworkStatus.online) {
      currentNetworkStatus.isOnline = false;
      currentNetworkStatus.online = false;
      notifyStatusSubscribers();
    }
  }
}

export function isOnline(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return true;
  // Strictly return true unless the browser navigator explicitly reports false
  return navigator.onLine !== false;
}

// In-memory status state
let currentNetworkStatus: NetworkSyncStatus = {
  isOnline: isOnline(),
  online: isOnline(),
  pendingCount: 0,
  isSyncing: false,
  lastSyncedAt: null,
};

const statusSubscribers = new Set<(status: NetworkSyncStatus) => void>();

function notifyStatusSubscribers() {
  const online = isOnline();
  currentNetworkStatus.isOnline = online;
  currentNetworkStatus.online = online;
  const snapshot: NetworkSyncStatus = { ...currentNetworkStatus };
  statusSubscribers.forEach((fn) => {
    try {
      fn(snapshot);
    } catch (e) {
      console.warn("[OfflineSync] Subscriber error:", e);
    }
  });
}

/**
 * Open or create IndexedDB instance for offline storage
 */
export function openOfflineDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDBSupported()) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains("cached_catalog")) {
          db.createObjectStore("cached_catalog", { keyPath: "outlet_id" });
        }
        if (!db.objectStoreNames.contains("pending_transactions")) {
          const store = db.createObjectStore("pending_transactions", {
            keyPath: "idempotency_key",
          });
          store.createIndex("status", "status", { unique: false });
          store.createIndex("created_at", "created_at", { unique: false });
        }
        if (!db.objectStoreNames.contains("pending_operations")) {
          const opStore = db.createObjectStore("pending_operations", {
            keyPath: "idempotency_key",
          });
          opStore.createIndex("kind", "kind", { unique: false });
          opStore.createIndex("created_at", "created_at", { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        console.warn("[OfflineDB] Open request error:", request.error);
        resolve(null);
      };
    } catch (err) {
      console.warn("[OfflineDB] Exception opening IndexedDB:", err);
      resolve(null);
    }
  });
}

/**
 * Cache outlet catalog (menus, categories, variants) into IndexedDB
 */
export async function cacheOutletCatalog(
  outletId: string,
  catalog: {
    businessId?: string | null;
    products: any[];
    categories?: any[];
    variantGroups?: any[];
  },
): Promise<void> {
  const db = await openOfflineDatabase();
  const effectiveId = outletId || "all";

  const entry: CachedCatalogData = {
    outlet_id: effectiveId,
    business_id: catalog.businessId || "",
    products: catalog.products || [],
    categories: catalog.categories || [],
    variant_groups: catalog.variantGroups || [],
    cached_at: new Date().toISOString(),
  };

  if (!db) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(`kebabschoicepos_catalog_${effectiveId}`, JSON.stringify(entry));
      }
    } catch {}
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("cached_catalog", "readwrite");
      const store = tx.objectStore("cached_catalog");
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (e) {
      console.warn("[OfflineDB] cacheOutletCatalog error:", e);
      resolve();
    }
  });
}

/**
 * Get cached catalog for an outlet from IndexedDB
 */
export async function getCachedOutletCatalog(outletId: string): Promise<CachedCatalogData | null> {
  const effectiveId = outletId || "all";
  const db = await openOfflineDatabase();

  if (!db) {
    try {
      if (typeof localStorage !== "undefined") {
        const raw = localStorage.getItem(`kebabschoicepos_catalog_${effectiveId}`);
        return raw ? JSON.parse(raw) : null;
      }
    } catch {}
    return null;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("cached_catalog", "readonly");
      const store = tx.objectStore("cached_catalog");
      const request = store.get(effectiveId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

/**
 * Queue a new transaction in IndexedDB pending_transactions store.
 *
 * Idempotent by `idempotency_key`: re-queueing the same key never creates a
 * second copy. Without this, a checkout that retries (double tap, restored
 * page) could enqueue the same sale twice and both copies would later insert
 * as separate orders whenever their order_number differed.
 */
export async function queueOfflineTransaction(transaction: OfflineTransaction): Promise<void> {
  const db = await openOfflineDatabase();

  if (!db) {
    try {
      if (typeof localStorage !== "undefined") {
        const existing: OfflineTransaction[] = JSON.parse(
          localStorage.getItem(FALLBACK_TX_STORAGE_KEY) || "[]",
        );
        const deduped = existing.filter((t) => t.idempotency_key !== transaction.idempotency_key);
        deduped.push(transaction);
        localStorage.setItem(FALLBACK_TX_STORAGE_KEY, JSON.stringify(deduped));
      }
    } catch {}
    await refreshPendingCount();
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_transactions", "readwrite");
      const store = tx.objectStore("pending_transactions");
      // put() is an upsert on the idempotency_key primary key, so the same
      // transaction can never be stored twice.
      store.put(transaction);
      tx.oncomplete = async () => {
        await refreshPendingCount();
        resolve();
      };
      tx.onerror = async () => {
        await refreshPendingCount();
        resolve();
      };
    } catch (e) {
      resolve();
    }
  });
}

/**
 * Get all pending transactions waiting to be synced
 */
export async function getPendingTransactions(): Promise<OfflineTransaction[]> {
  const db = await openOfflineDatabase();

  if (!db) {
    try {
      if (typeof localStorage !== "undefined") {
        return JSON.parse(localStorage.getItem(FALLBACK_TX_STORAGE_KEY) || "[]");
      }
    } catch {}
    return [];
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_transactions", "readonly");
      const store = tx.objectStore("pending_transactions");
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => resolve([]);
    } catch (e) {
      resolve([]);
    }
  });
}

/**
 * Persist a sync failure onto the queued transaction: bump retry_count so a
 * permanently-rejected order is visible in the UI instead of retrying forever
 * with no trace, and record the last error message for the cashier.
 *
 * The transaction is NEVER removed here — the sale must stay on the device
 * until the server truly accepts it.
 */
export async function markPendingTransactionFailed(
  idempotencyKey: string,
  errorMessage: string,
): Promise<void> {
  const db = await openOfflineDatabase();

  const apply = (items: OfflineTransaction[]): OfflineTransaction[] =>
    items.map((t) =>
      t.idempotency_key === idempotencyKey
        ? {
            ...t,
            status: "failed",
            retry_count: (Number(t.retry_count) || 0) + 1,
            error_message: String(errorMessage || "").slice(0, 500),
          }
        : t,
    );

  if (!db) {
    try {
      if (typeof localStorage !== "undefined") {
        const existing: OfflineTransaction[] = JSON.parse(
          localStorage.getItem(FALLBACK_TX_STORAGE_KEY) || "[]",
        );
        localStorage.setItem(FALLBACK_TX_STORAGE_KEY, JSON.stringify(apply(existing)));
      }
    } catch {
      // Storage unavailable (private mode / quota): the queue itself is unaffected.
    }
    await refreshPendingCount();
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_transactions", "readwrite");
      const store = tx.objectStore("pending_transactions");
      const req = store.get(idempotencyKey);
      req.onsuccess = () => {
        const row = req.result as OfflineTransaction | undefined;
        if (!row) return;
        store.put(apply([row])[0] as OfflineTransaction);
      };
      tx.oncomplete = async () => {
        await refreshPendingCount();
        resolve();
      };
      tx.onerror = () => resolve();
    } catch (e) {
      resolve();
    }
  });
}

/**
 * Remove a successfully synced transaction by its idempotency_key
 */
export async function removePendingTransaction(idempotencyKey: string): Promise<void> {
  const db = await openOfflineDatabase();

  if (!db) {
    try {
      if (typeof localStorage !== "undefined") {
        const existing: OfflineTransaction[] = JSON.parse(
          localStorage.getItem(FALLBACK_TX_STORAGE_KEY) || "[]",
        );
        const filtered = existing.filter((t) => t.idempotency_key !== idempotencyKey);
        localStorage.setItem(FALLBACK_TX_STORAGE_KEY, JSON.stringify(filtered));
      }
    } catch {}
    await refreshPendingCount();
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_transactions", "readwrite");
      const store = tx.objectStore("pending_transactions");
      store.delete(idempotencyKey);
      tx.oncomplete = async () => {
        await refreshPendingCount();
        resolve();
      };
      tx.onerror = () => resolve();
    } catch (e) {
      resolve();
    }
  });
}

/**
 * Clear all pending transactions
 */
export async function clearPendingTransactions(): Promise<void> {
  const db = await openOfflineDatabase();

  if (!db) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(FALLBACK_TX_STORAGE_KEY);
      }
    } catch {}
    await refreshPendingCount();
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("pending_transactions", "readwrite");
      const store = tx.objectStore("pending_transactions");
      store.clear();
      tx.oncomplete = async () => {
        await refreshPendingCount();
        resolve();
      };
      tx.onerror = () => resolve();
    } catch (e) {
      resolve();
    }
  });
}

/**
 * Refresh count of pending transactions and notify subscribers
 */
export async function refreshPendingCount(): Promise<number> {
  const pending = await getPendingTransactions();
  let opCount = 0;
  try {
    const opsMod = await import("@/services/offline-sync-operations");
    opCount = await opsMod.countPendingOperations();
  } catch {
    opCount = 0;
  }
  currentNetworkStatus.pendingCount = pending.length + opCount;
  currentNetworkStatus.isOnline = isOnline();
  notifyStatusSubscribers();
  return currentNetworkStatus.pendingCount;
}

/**
 * Synchronize all pending transactions sequentially to Supabase
 * Uses idempotency_key and order_number to guarantee exactly-once processing (no duplicates)
 */
export async function syncPendingTransactions(
  onProgress?: (synced: number, total: number) => void,
): Promise<{ success: number; failed: number }> {
  if (!isOnline()) {
    return { success: 0, failed: 0 };
  }

  if (currentNetworkStatus.isSyncing) {
    return { success: 0, failed: 0 };
  }

  currentNetworkStatus.isSyncing = true;
  notifyStatusSubscribers();

  try {
    const opsMod = await import("@/services/offline-sync-operations");
    await opsMod.syncPendingOperations();
  } catch (opsErr) {
    console.warn("[OfflineSync] pending operations sync warning:", opsErr);
  }

  const pending = await getPendingTransactions();
  if (pending.length === 0) {
    currentNetworkStatus.isSyncing = false;
    currentNetworkStatus.lastSyncedAt = new Date().toISOString();
    notifyStatusSubscribers();
    return { success: 0, failed: 0 };
  }

  // Sort sequentially by created_at
  pending.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  let successCount = 0;
  let failedCount = 0;

  const opsHelpers = await import("@/services/offline-sync-operations");

  for (let i = 0; i < pending.length; i++) {
    let tx = pending[i];
    if (!tx) continue;
    tx = opsHelpers.patchOfflineTransactionShiftIds(tx);

    try {
      // 1. Idempotency Check: Verify if order_number already exists in Supabase strictly within this business
      let dupQuery = supabase
        .from("sales_orders")
        .select("id")
        .eq("order_number", tx.order_number);
      if (tx.business_id) {
        dupQuery = dupQuery.eq("business_id", tx.business_id);
      }
      const { data: existingOrder } = await dupQuery.maybeSingle();

      let orderId = existingOrder?.id;

      if (!orderId) {
        // 2. Insert sales_orders record
        const orderPayload = { ...tx.raw_order_payload };
        let { data: newOrder, error: orderErr } = await supabase
          .from("sales_orders")
          .insert(orderPayload)
          .select("id")
          .single();

        if (orderErr) {
          const resolvedOutletId = orderPayload.outlet_id || tx.outlet_id || null;
          const schemaSafePayload: Record<string, any> = {
            business_id: orderPayload.business_id || tx.business_id,
            order_number: orderPayload.order_number || tx.order_number,
            total: Number(orderPayload.total) || 0,
            payment_method: String(orderPayload.payment_method || "cash").toLowerCase(),
            status: "paid",
            channel: orderPayload.channel || "dine_in",
            paid_at: orderPayload.paid_at || tx.created_at || new Date().toISOString(),
          };
          if (resolvedOutletId) schemaSafePayload.outlet_id = resolvedOutletId;
          if (orderPayload.customer_id) schemaSafePayload.customer_id = orderPayload.customer_id;

          let retry = await supabase
            .from("sales_orders")
            .insert(schemaSafePayload as any)
            .select("id")
            .single();

          if (retry.error) {
            // Keep outlet_id strictly preserved so orders remain correctly attributed to branch
            if (resolvedOutletId) {
              schemaSafePayload.outlet_id = resolvedOutletId;
            }
            retry = await supabase
              .from("sales_orders")
              .insert(schemaSafePayload as any)
              .select("id")
              .single();
          }
          newOrder = retry.data;
          orderErr = retry.error;
        }

        if (orderErr || !newOrder) {
          throw new Error(orderErr?.message || "Gagal insert sales_order");
        }
        orderId = newOrder.id;

        // 3. Insert sales_order_items
        if (Array.isArray(tx.raw_order_items_payload) && tx.raw_order_items_payload.length > 0) {
          const itemsToInsert = tx.raw_order_items_payload.map((item) => ({
            ...item,
            order_id: orderId,
          }));
          const { error: itemsErr } = await supabase.from("sales_order_items").insert(itemsToInsert as any);
          if (itemsErr) {
            console.warn("[offline-sync] sales_order_items insert warning, retrying with core fields:", itemsErr.message);
            const coreItems = itemsToInsert.map((it: any) => ({
              order_id: it.order_id,
              product_id: it.product_id,
              name: it.name,
              variant_name: it.variant_name || null,
              notes: it.notes || null,
              quantity: it.quantity,
              unit_price: it.unit_price,
              subtotal: it.subtotal,
            }));
            await supabase.from("sales_order_items").insert(coreItems as any);
          }
        }

        // 4. Record stock movements if available
        if (Array.isArray(tx.stock_depletions) && tx.stock_depletions.length > 0) {
          for (const dep of tx.stock_depletions) {
            try {
              let invQuery = (supabase.from("inventory_items") as any)
                .select("id, stock, name, unit, cost_price, yield_per_unit, yield_unit")
                .eq("id", dep.inventory_item_id)
                .eq("business_id", tx.business_id);
              if (tx.outlet_id && tx.outlet_id !== "all") {
                invQuery = invQuery.eq("outlet_id", tx.outlet_id);
              }
              let { data: currentInv, error: invLookupErr } = await invQuery.maybeSingle();
              if (!currentInv && !invLookupErr && tx.outlet_id && tx.outlet_id !== "all") {
                // Fallback if ingredient is central/shared without outlet_id match
                const fallbackInv = await (supabase.from("inventory_items") as any)
                  .select("id, stock, name, unit, cost_price, yield_per_unit, yield_unit")
                  .eq("id", dep.inventory_item_id)
                  .eq("business_id", tx.business_id)
                  .maybeSingle();
                currentInv = fallbackInv.data;
                invLookupErr = fallbackInv.error;
              }
              if (invLookupErr) {
                console.error("[OfflineSync] Inventory lookup failed:", invLookupErr.message);
                continue;
              }

              if (currentInv) {
                const invRow = currentInv as any;
                const updatedStock = Math.max(0, (Number(invRow.stock) || 0) - dep.quantity);

                const { error: stockUpdateErr } = await supabase
                  .from("inventory_items")
                  .update({ stock: updatedStock, updated_at: new Date().toISOString() })
                  .eq("id", dep.inventory_item_id);
                if (stockUpdateErr) {
                  console.error("[OfflineSync] Inventory stock update failed:", stockUpdateErr.message);
                  continue;
                }

                const movementNote = `Offline Sync POS #${tx.order_number}: ${dep.product_name}`;
                const historicUnitCost = Number(invRow.cost_price) || 0;
                const movementCreatedAt = new Date().toISOString();
                const snapshotNotes = JSON.stringify({
                  note: movementNote,
                  item_name: invRow.name || null,
                  unit_cost: historicUnitCost,
                  cost_per_unit: historicUnitCost,
                  cost_price: historicUnitCost,
                  yield_per_unit: Number(invRow.yield_per_unit) || null,
                  yield_unit: invRow.yield_unit || null,
                  product_name: dep.product_name,
                  order_number: tx.order_number,
                });

                const { error: movementError } = await supabase.from("stock_movements" as any).insert({
                  business_id: tx.business_id,
                  inventory_item_id: dep.inventory_item_id,
                  outlet_id: tx.outlet_id && tx.outlet_id !== "all" ? tx.outlet_id : null,
                  order_id: orderId,
                  reference_id: orderId,
                  reference_type: "pos_order",
                  type: "pos_sale",
                  movement_type: "pos_sale",
                  quantity: dep.quantity,
                  unit: dep.unit,
                  remaining_stock: updatedStock,
                  notes: snapshotNotes,
                  created_at: movementCreatedAt,
                });
                if (movementError) {
                  console.error(
                    "[OfflineSync] stock_movements insert failed:",
                    movementError.message,
                    movementError.details || "",
                  );
                  const { error: retryError } = await supabase.from("stock_movements" as any).insert({
                    business_id: tx.business_id,
                    inventory_item_id: dep.inventory_item_id,
                    outlet_id: tx.outlet_id && tx.outlet_id !== "all" ? tx.outlet_id : null,
                    reference_id: orderId,
                    reference_type: "pos_order",
                    type: "pos_sale",
                    quantity: dep.quantity,
                    notes: snapshotNotes,
                    created_at: movementCreatedAt,
                  });
                  if (retryError) {
                    console.error("[OfflineSync] stock_movements retry failed:", retryError.message);
                  }
                }
              }
            } catch (invErr) {
              console.warn("[OfflineSync] Inventory stock depletion warning:", invErr);
            }
          }
        }

        // 5. Update products stock
        if (Array.isArray(tx.product_depletions) && tx.product_depletions.length > 0) {
          for (const pDep of tx.product_depletions) {
            try {
              const { data: pRow } = await supabase
                .from("products")
                .select("id, stock")
                .eq("id", pDep.product_id)
                .maybeSingle();
              if (pRow) {
                const newPStock = Math.max(0, (Number(pRow.stock) || 0) - pDep.quantity);
                await supabase
                  .from("products")
                  .update({ stock: newPStock, updated_at: new Date().toISOString() })
                  .eq("id", pDep.product_id);
              }
            } catch {}
          }
        }

        // 6. Idempotent update of pos_shifts cash_sales & expected_ending_cash for offline cash orders
        // Runs strictly inside `if (!orderId)` (newly inserted order only) to guarantee zero double-counting.
        const isCashTx =
          String(tx.payment_method || "").toLowerCase() === "cash" ||
          String(tx.payment_method || "").toLowerCase() === "tunai";
        const cashToAdd = Number(tx.cash_amount ?? tx.total) || 0;
        if (isCashTx && cashToAdd > 0 && tx.business_id) {
          try {
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            const validShiftUuid = tx.shift_id && uuidRegex.test(tx.shift_id) ? tx.shift_id : null;
            const validOutletUuid = tx.outlet_id && uuidRegex.test(tx.outlet_id) ? tx.outlet_id : null;

            let shiftRow: any = null;
            if (validShiftUuid) {
              const { data: byId } = await supabase
                .from("pos_shifts" as any)
                .select("id, starting_cash, opening_cash, cash_sales, total_cash_in, total_cash_out, expected_ending_cash")
                .eq("id", validShiftUuid)
                .eq("business_id", tx.business_id)
                .maybeSingle();
              shiftRow = byId;
            }
            if (!shiftRow && validOutletUuid) {
              const { data: byOutlet } = await supabase
                .from("pos_shifts" as any)
                .select("id, starting_cash, opening_cash, cash_sales, total_cash_in, total_cash_out, expected_ending_cash")
                .eq("business_id", tx.business_id)
                .eq("outlet_id", validOutletUuid)
                .eq("status", "open")
                .order("created_at", { ascending: false })
                .limit(1);
              shiftRow = byOutlet?.[0] || null;
            }

            if (shiftRow?.id) {
              const baseStartCash = Number(shiftRow.starting_cash ?? shiftRow.opening_cash) || 0;
              const newCashSales = (Number(shiftRow.cash_sales) || 0) + cashToAdd;
              const totalCashIn = Number(shiftRow.total_cash_in) || 0;
              const totalCashOut = Number(shiftRow.total_cash_out) || 0;
              const newExpected = baseStartCash + newCashSales + totalCashIn - totalCashOut;

              // Revenue totals, not just cash: a shift that took QRIS/transfer
              // used to keep `total_sales = 0` forever.
              const orderTotal = Number(tx.total) || 0;
              const newTotalSales = (Number(shiftRow.total_sales) || 0) + orderTotal;
              const newTotalOrders = (Number(shiftRow.total_orders) || 0) + 1;

              await supabase
                .from("pos_shifts" as any)
                .update({
                  cash_sales: newCashSales,
                  expected_ending_cash: newExpected,
                  total_sales: newTotalSales,
                  total_orders: newTotalOrders,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", shiftRow.id)
                .eq("business_id", tx.business_id);
            }
          } catch (shiftSyncErr) {
            console.warn("[OfflineSync] pos_shifts cash_sales sync warning:", shiftSyncErr);
          }
        }
      }

      // Order successfully synced to Supabase (or already existed) -> remove from IndexedDB
      await removePendingTransaction(tx.idempotency_key);
      successCount++;
      reportNetworkSuccess();
    } catch (err: any) {
      console.warn(`[OfflineSync] Transaction #${tx.order_number} sync failed:`, err);
      failedCount++;
      // Record the failure on the queued row so the cashier can see which
      // offline sales still need attention. It stays in the queue.
      await markPendingTransactionFailed(
        tx.idempotency_key,
        err?.message || "Gagal sinkron ke server",
      ).catch(() => {});
      reportNetworkFailure(err);
    }

    if (onProgress) {
      onProgress(i + 1, pending.length);
    }
  }

  currentNetworkStatus.isSyncing = false;
  currentNetworkStatus.lastSyncedAt = new Date().toISOString();
  await refreshPendingCount();

  return { success: successCount, failed: failedCount };
}

/**
 * Drain the queue once at app start and whenever the app returns to the
 * foreground.
 *
 * The browser "online" event is NOT enough: a tablet that was switched off
 * while offline, whose process was killed by Android, or that woke up already
 * connected never fires it — its queued sales would sit on the device
 * indefinitely while HQ sees nothing. Returns a cleanup function.
 */
export function startOfflineAutoSync(): () => void {
  if (!isClient()) return () => {};

  let stopped = false;
  const drain = (reason: string) => {
    if (stopped || !isOnline() || currentNetworkStatus.isSyncing) return;
    console.log(`[OfflineSync] Auto-sync (${reason})`);
    syncPendingTransactions().catch((err) => {
      console.warn("[OfflineSync] Auto-sync failed:", err);
    });
  };

  // 1. Immediately after boot (give IndexedDB/Supabase a moment to warm up).
  const bootTimer = window.setTimeout(() => drain("startup"), 1500);

  // 2. Android resume / iOS active.
  let removeAppListener: (() => void) | null = null;
  import("@capacitor/app")
    .then(({ App }) => {
      if (stopped) return;
      App.addListener("appStateChange", ({ isActive }: { isActive: boolean }) => {
        if (isActive) drain("resume");
      })
        .then((handle) => {
          removeAppListener = () => {
            try {
              handle.remove();
            } catch {
              // Listener already gone.
            }
          };
        })
        .catch(() => {});
    })
    .catch(() => {
      // Plain web build: @capacitor/app is a no-op shim, nothing to do.
    });

  // 3. Document becoming visible again (web + Android WebView).
  const handleVisibility = () => {
    if (document.visibilityState === "visible") drain("visible");
  };
  document.addEventListener("visibilitychange", handleVisibility);

  return () => {
    stopped = true;
    window.clearTimeout(bootTimer);
    document.removeEventListener("visibilitychange", handleVisibility);
    try {
      removeAppListener?.();
    } catch {
      // Listener already gone.
    }
  };
}

/**
 * Subscribe to network and sync status changes
 */
export function subscribeNetworkStatus(callback: (status: NetworkSyncStatus) => void): () => void {
  statusSubscribers.add(callback);
  callback({ ...currentNetworkStatus });

  // Initialize browser listeners once
  if (isClient()) {
    const handleOnline = () => {
      currentNetworkStatus.isOnline = true;
      currentNetworkStatus.online = true;
      notifyStatusSubscribers();
      // Auto-sync when coming back online
      syncPendingTransactions().catch(() => {});
    };

    const handleOffline = () => {
      currentNetworkStatus.isOnline = false;
      currentNetworkStatus.online = false;
      notifyStatusSubscribers();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // Initial pending count refresh
    refreshPendingCount().catch(() => {});

    return () => {
      statusSubscribers.delete(callback);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }

  return () => {
    statusSubscribers.delete(callback);
  };
}

export function getNetworkStatus(): NetworkSyncStatus {
  const online = isOnline();
  currentNetworkStatus.isOnline = online;
  currentNetworkStatus.online = online;
  return { ...currentNetworkStatus };
}
