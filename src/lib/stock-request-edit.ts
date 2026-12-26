/**
 * v2.0.133 (Fitur E): validasi & normalisasi hasil edit Permintaan Stok "pending".
 * Murni (tanpa import) agar dipakai bersama UI POS, UI HQ, dan tes unit.
 */
export interface StockRequestEditItem {
  id?: string;
  inventory_item_id?: string | null;
  item_name: string;
  qty: number;
  unit: string;
  notes?: string | null;
  urgency?: "normal" | "urgent";
}

export const STOCK_REQUEST_UNIT_OPTIONS = [
  "pcs",
  "pack",
  "tiang",
  "kg",
  "gr",
  "gram",
  "liter",
  "ml",
  "dus",
  "pouch",
  "botol",
  "lembar",
  "porsi",
  "dirigen",
] as const;

export function normalizeStockRequestUnit(unit: unknown): string {
  const text = String(unit ?? "").trim().toLowerCase();
  return text || "pcs";
}

export function validateStockRequestEdit(items: StockRequestEditItem[] | null | undefined): {
  valid: boolean;
  reason?: string;
  items: StockRequestEditItem[];
  notesSummary: string | null;
} {
  const list = Array.isArray(items) ? items : [];
  const cleaned: StockRequestEditItem[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const name = String(raw.item_name ?? "").trim();
    const qty = Number(raw.qty);
    if (!name || !Number.isFinite(qty) || qty <= 0) continue;
    cleaned.push({
      id: raw.id,
      inventory_item_id: raw.inventory_item_id ?? null,
      item_name: name,
      qty: Math.round(qty * 1000) / 1000,
      unit: normalizeStockRequestUnit(raw.unit),
      notes: raw.notes?.trim() || null,
      urgency: raw.urgency === "urgent" ? "urgent" : "normal",
    });
  }
  if (cleaned.length === 0) {
    return { valid: false, reason: "Minimal 1 item dengan quantity lebih dari 0.", items: [], notesSummary: null };
  }
  const notesList = Array.from(
    new Set(cleaned.map((i) => i.notes).filter((n): n is string => Boolean(n && n.trim()))),
  );
  return { valid: true, items: cleaned, notesSummary: notesList.length ? notesList.join("; ") : null };
}

/** Status yang boleh diedit: hanya pending (belum diproses HQ). */
export function canEditStockRequestStatus(status: unknown): boolean {
  return String(status || "").toLowerCase() === "pending";
}
