/**
 * Celengan Belanja Bahan Baku (BOM pocket) — helper murni.
 *
 * Dipakai bersama oleh /money-allocation, /purchase-orders, dan service
 * inventory supaya saldo yang tampil di UI, yang dipotong saat PO diterima,
 * dan yang tercatat di riwayat selalu memakai rumus yang sama.
 *
 * Tanpa import apa pun agar bisa diuji langsung oleh scripts/test-integration.mjs
 * (transpile per file tanpa module resolver).
 *
 * Rumus saldo satu bahan:
 *   saldo = max(0, totalEarned - spent + manualAdded)
 * di mana `totalEarned` adalah nilai HPP bahan yang "ditabung" dari penjualan,
 * `spentAmounts[itemId]` total belanja yang sudah memakai celengan, dan
 * `manualAdded[itemId]` suntikan saldo owner.
 */

/** Satu baris celengan bahan baku. */
export type BomPocket = {
  item_id: string;
  item_name?: string | null;
  /** unit inventory (pcs / pack / gram / ml / tiang) */
  unit?: string | null;
  /** harga per unit inventory (bukan per pack) */
  unit_cost?: number | string | null;
  /** nilai HPP yang sudah terkumpul dari penjualan */
  totalEarned?: number | string | null;
  /** belanja yang sudah memakai celengan */
  spent?: number | string | null;
  /** suntikan saldo manual owner */
  added?: number | string | null;
};

export type PocketSpendLine = {
  inventory_item_id?: string | null;
  item_name?: string | null;
  quantity?: number | string | null;
  unit?: string | string | null;
  unit_cost?: number | string | null;
};

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Saldo celengan satu bahan; tidak pernah negatif. */
export function pocketBalance(pocket: BomPocket | null | undefined): number {
  if (!pocket) return 0;
  const balance = num(pocket.totalEarned) - num(pocket.spent) + num(pocket.added);
  return Math.max(0, Math.round(balance));
}

/** Saldo celengan dari peta mentah `spent_amounts` / `manual_added`. */
export function pocketBalanceFromMaps(
  pocket: { item_id: string; totalEarned?: number | string | null },
  maps: {
    spent_amounts?: Record<string, number> | null;
    manual_added?: Record<string, number> | null;
  },
): number {
  const itemId = String(pocket.item_id || "");
  return pocketBalance({
    item_id: itemId,
    totalEarned: pocket.totalEarned,
    spent: maps.spent_amounts?.[itemId] ?? 0,
    added: maps.manual_added?.[itemId] ?? 0,
  });
}

export type PocketDeductionLine = {
  inventory_item_id: string;
  item_name: string;
  /** nominal yang diambil dari celengan baris ini */
  pocket_amount: number;
  /** bagian yang harus ditutup dari kas/modal */
  cash_amount: number;
  /** saldo celengan sebelum potong */
  balance_before: number;
  /** saldo celengan sesudah potong */
  balance_after: number;
};

export type PocketDeductionPlan = {
  /** total belanja PO */
  total_amount: number;
  /** total yang benar-benar dipotong dari celengan */
  pocket_deducted: number;
  /** total yang ditutup dari kas / modal tambahan */
  shortfall: number;
  /** total saldo celengan bahan sebelum PO */
  available_balance: number;
  /** ikhtisar per bahan (ditambah bahan tanpa celengan bila ada) */
  lines: PocketDeductionLine[];
};

/**
 * Rencana potong celengan untuk sebuah Purchase Order.
 *
 * Aturan:
 *  - Setiap baris PO dipetakan ke celengan bahan yang sama (id dulu, lalu nama).
 *  - Potongan per bahan TIDAK PERNAH melebihi saldo celengan bahan itu, sehingga
 *    tidak ada saldo minus yang tersembunyi.
 *  - Bila total PO > saldo celengan, sisa ditutup dari kas/modal dan dilaporkan
 *    eksplisit lewat `shortfall` (UI wajib menampilkannya).
 *  - Saldo dihitung sekali per bahan: dua baris PO untuk bahan yang sama berbagi
 *    saldo yang sama, berurutan.
 *  - Baris PO tanpa `inventory_item_id` atau tanpa celengan tetap dihitung
 *    sebagai `cash_amount` penuh pada baris virtual.
 */
export function planPocketDeduction(input: {
  lines: PocketSpendLine[];
  pockets: BomPocket[];
  spent_amounts?: Record<string, number> | null;
  manual_added?: Record<string, number> | null;
  /** batasi potongan hanya sampai nominal ini (mis. total PO yang sudah dibulatkan) */
  totalOverride?: number | null;
}): PocketDeductionPlan {
  const pockets = Array.isArray(input.pockets) ? input.pockets : [];
  const spentAmounts = input.spent_amounts || {};
  const manualAdded = input.manual_added || {};

  const byId = new Map<string, BomPocket>();
  const byName = new Map<string, BomPocket>();
  for (const pocket of pockets) {
    const id = String(pocket?.item_id || "").trim();
    if (!id) continue;
    if (!byId.has(id)) byId.set(id, pocket);
    const name = String(pocket?.item_name || "").trim().toLowerCase();
    if (name && !byName.has(name)) byName.set(name, pocket);
  }

  // Saldo berjalan per item (agar dua baris PO untuk bahan yang sama tidak
  // memotong melebihi saldo yang tersedia).
  const runningBalance = new Map<string, number>();
  const balanceOf = (pocket: BomPocket): number => {
    const id = String(pocket.item_id);
    if (!runningBalance.has(id)) {
      runningBalance.set(id, pocketBalanceFromMaps(pocket, { spent_amounts: spentAmounts, manual_added: manualAdded }));
    }
    return runningBalance.get(id) ?? 0;
  };

  const lines: PocketDeductionLine[] = [];
  let totalAmount = 0;
  let pocketDeducted = 0;
  let shortfall = 0;

  for (const raw of Array.isArray(input.lines) ? input.lines : []) {
    const quantity = num(raw?.quantity);
    const unitCost = num(raw?.unit_cost);
    const lineTotal = Math.round(quantity * unitCost);
    if (lineTotal <= 0) continue;
    totalAmount += lineTotal;

    const itemId = String(raw?.inventory_item_id || "").trim();
    const nameKey = String(raw?.item_name || "").trim().toLowerCase();
    const pocket = (itemId ? byId.get(itemId) : undefined) || (nameKey ? byName.get(nameKey) : undefined);

    if (!pocket) {
      shortfall += lineTotal;
      lines.push({
        inventory_item_id: itemId,
        item_name: String(raw?.item_name || "").trim() || "Bahan tanpa celengan",
        pocket_amount: 0,
        cash_amount: lineTotal,
        balance_before: 0,
        balance_after: 0,
      });
      continue;
    }

    const before = balanceOf(pocket);
    const take = Math.min(before, lineTotal);
    const cashAmount = lineTotal - take;
    runningBalance.set(String(pocket.item_id), before - take);
    pocketDeducted += take;
    shortfall += cashAmount;

    lines.push({
      inventory_item_id: String(pocket.item_id),
      item_name: String(raw?.item_name || pocket.item_name || "").trim() || "Bahan",
      pocket_amount: take,
      cash_amount: cashAmount,
      balance_before: before,
      balance_after: before - take,
    });
  }

  // Total override: bila pemanggil sudah punya total PO otoritatif (mis. dari
  // purchase_orders.total_amount), selisih pembulatan tidak boleh muncul sebagai
  // shortfall palsu.
  const override = input.totalOverride;
  if (override !== null && override !== undefined && Number.isFinite(Number(override))) {
    const authoritative = Math.max(0, Math.round(Number(override)));
    if (authoritative > totalAmount) {
      shortfall += authoritative - totalAmount;
      totalAmount = authoritative;
    }
  }

  const availableBalance = pockets.reduce(
    (sum, pocket) =>
      sum + pocketBalanceFromMaps(pocket, { spent_amounts: spentAmounts, manual_added: manualAdded }),
    0,
  );

  return {
    total_amount: totalAmount,
    pocket_deducted: Math.round(pocketDeducted),
    shortfall: Math.max(0, Math.round(shortfall)),
    available_balance: Math.max(0, Math.round(availableBalance)),
    lines,
  };
}

/**
 * Gabungan `spent_amounts` baru setelah potongan PO. Hanya bahan yang benar-benar
 * terpotong yang berubah, sehingga potongan dari sumber lain tidak tertimpa.
 */
export function applyPocketDeductionToSpent(
  current: Record<string, number> | null | undefined,
  plan: Pick<PocketDeductionPlan, "lines">,
): Record<string, number> {
  const next: Record<string, number> = { ...(current || {}) };
  for (const line of plan.lines || []) {
    const id = String(line.inventory_item_id || "").trim();
    if (!id || line.pocket_amount <= 0) continue;
    next[id] = Math.round((next[id] || 0) + line.pocket_amount);
  }
  return next;
}

/** ID riwayat yang deterministik: satu PO hanya boleh muncul sekali. */
export function pocketDeductionHistoryId(poId: string): string {
  return `po-pocket-${String(poId || "").trim()}`;
}

/** Apakah riwayat sudah memuat potongan untuk PO ini (guard idempoten UI). */
export function hasPocketDeductionHistory(
  history: Array<{ id?: string | null; reference_id?: string | null }> | null | undefined,
  poId: string,
): boolean {
  const target = pocketDeductionHistoryId(poId);
  const raw = String(poId || "").trim();
  return (history || []).some(
    (row) => String(row?.id || "") === target || String(row?.reference_id || "") === raw,
  );
}
