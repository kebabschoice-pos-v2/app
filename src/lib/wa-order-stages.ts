/**
 * Alur 4 tahap pesanan WhatsApp di POS.
 *
 * Tanpa import apa pun supaya bisa diuji langsung oleh tests integrasi
 * (scripts/test-integration.mjs mentranspile per file tanpa module resolver).
 *
 *   1. awaiting_payment  Menunggu Bayar   — QRIS sudah dikirim ke WA
 *   2. paid              Diproses         — kasir konfirmasi dana masuk; omzet &
 *                                          potong stok sudah tercatat lunas
 *   3. ready             Siap Diambil     — masakan matang, kasir klik "Siap Diambil"
 *   4. completed         Selesai          — pelanggan sudah mengambil pesanan
 */

export const WA_ORDER_STAGES = ["awaiting_payment", "paid", "ready", "completed"] as const;
export const POS_WA_UNREAD_UPDATED_EVENT = "pos-wa-orders:unread-updated";

export type WaOrderStage = (typeof WA_ORDER_STAGES)[number];

/** Status non-aktif: tidak lagi tampil di panel Pesanan WA. */
export const WA_ORDER_CLOSED_STAGES = ["expired", "cancelled"] as const;

export type WaOrderClosedStage = (typeof WA_ORDER_CLOSED_STAGES)[number];

/** Status yang tetap tampil di panel Pesanan WA milik kasir. */
export const WA_ORDER_ACTIVE_STAGES: WaOrderStage[] = ["awaiting_payment", "paid", "ready"];

export const WA_ORDER_STAGE_LABEL: Record<WaOrderStage, string> = {
  awaiting_payment: "Menunggu Bayar",
  paid: "Diproses",
  ready: "Siap Diambil",
  completed: "Selesai",
};

/** Label tab ringkas di panel Pesanan WA. */
export const WA_ORDER_STAGE_TAB_ORDER: WaOrderStage[] = ["awaiting_payment", "paid", "ready"];

export const WA_ORDER_STAGE_HINT: Record<WaOrderStage, string> = {
  awaiting_payment: "QRIS sudah dikirim ke WhatsApp pelanggan.",
  paid: "Pembayaran lunas — omzet & stok tercatat. Pesanan menunggu dimasak.",
  ready: "Makanan siap. Kabari pelanggan lewat WhatsApp lalu tunggu diambil.",
  completed: "Pesanan sudah diambil pelanggan.",
};

export function isWaOrderStage(value: unknown): value is WaOrderStage {
  return typeof value === "string" && (WA_ORDER_STAGES as readonly string[]).includes(value);
}

export function isWaOrderActiveStatus(value: unknown): value is WaOrderStage {
  return isWaOrderStage(value) && value !== "completed";
}

/** Status berikutnya dalam alur; null saat sudah Selesai / dibatalkan. */
export function nextWaOrderStage(value: unknown): WaOrderStage | null {
  if (!isWaOrderStage(value)) return null;
  if (value === "completed") return null;
  return WA_ORDER_STAGES[WA_ORDER_STAGES.indexOf(value) + 1] ?? null;
}

/** Label aksi tombol untuk memajukan pesanan ke tahap berikutnya. */
export function waOrderAdvanceActionLabel(value: unknown): string {
  const next = nextWaOrderStage(value);
  if (next === "paid") return "Konfirmasi Lunas";
  if (next === "ready") return "Siap Diambil";
  if (next === "completed") return "Sudah Diambil / Selesai";
  return "";
}

/** Tombol "Kabari WA" hanya bermakna saat pesanan sudah siap diambil. */
export function canNotifyWaReady(value: unknown): boolean {
  return value === "ready";
}

function formatIdr(amount: number): string {
  return `Rp ${Math.round(Number(amount) || 0).toLocaleString("id-ID")}`;
}

/**
 * Pesan WhatsApp siap kirim untuk pelanggan: nomor order + nama outlet bahwa
 * pesanan sudah siap diambil. Tanpa emoji, satu paragraf pendek.
 */
export function buildWaOrderReadyMessage(input: {
  orderNumber: string;
  outletName?: string | null;
  customerName?: string | null;
  grandTotal?: number | null;
}): string {
  const orderNumber = String(input.orderNumber || "").trim() || "-";
  const outletName = String(input.outletName || "").trim() || "Outlet";
  const customerName = String(input.customerName || "").trim();
  const lines: string[] = [];
  lines.push(`Halo${customerName ? ` ${customerName}` : ""}, pesanan Anda sudah SIAP DIAMBIL.`);
  lines.push("");
  lines.push(`No. Order: ${orderNumber}`);
  lines.push(`Outlet: ${outletName}`);
  if (Number(input.grandTotal) > 0) lines.push(`Total: ${formatIdr(Number(input.grandTotal))}`);
  lines.push("");
  lines.push("Silakan tunjukkan pesan ini ke kasir saat mengambil pesanan. Terima kasih.");
  return lines.join("\n");
}

/** wa.me tanpa nomor = pilih chat di WhatsApp; dengan nomor = chat langsung. */
export function buildWaOrderReadyUrl(message: string, rawPhone?: string | null): string {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  const phone =
    digits.length >= 9
      ? digits.startsWith("0")
        ? `62${digits.slice(1)}`
        : digits.startsWith("8")
          ? `62${digits}`
          : digits
      : "";
  const text = encodeURIComponent(message);
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}

/** Hitung jumlah pesanan aktif per tahap untuk badge tab panel WA. */
export function countWaOrderStages(
  rows: Array<{ status?: string | null; expires_at?: string | null }>,
  nowMs = Date.now(),
): Record<WaOrderStage, number> {
  const counts: Record<WaOrderStage, number> = {
    awaiting_payment: 0,
    paid: 0,
    ready: 0,
    completed: 0,
  };
  for (const row of rows) {
    if (!isWaOrderStage(row.status)) continue;
    // Menunggu Bayar yang sudah lewat tenggat tidak lagi dihitung aktif.
    if (row.status === "awaiting_payment" && row.expires_at) {
      const expiresAt = new Date(row.expires_at).getTime();
      if (Number.isFinite(expiresAt) && expiresAt < nowMs) continue;
    }
    counts[row.status] += 1;
  }
  return counts;
}

export function totalWaOrderActive(counts: Record<WaOrderStage, number>): number {
  return WA_ORDER_STAGE_TAB_ORDER.reduce((total, stage) => total + (counts[stage] || 0), 0);
}

/**
 * v2.0.149: optimistic UI transition for a WA pending order row.
 * Returns the row immediately updated (status + ready_at / completed_at) so
 * the cashier sees the new stage in < 50 ms before the network write finishes.
 */
export type WaOrderOptimisticPatch = {
  status: WaOrderStage;
  updated_at: string;
  ready_at?: string | null;
  completed_at?: string | null;
};

export function buildWaOrderOptimisticPatch(
  status: WaOrderStage,
  nowIso: string = new Date().toISOString(),
): WaOrderOptimisticPatch {
  const patch: WaOrderOptimisticPatch = { status, updated_at: nowIso };
  if (status === "ready") patch.ready_at = nowIso;
  if (status === "completed") patch.completed_at = nowIso;
  return patch;
}

/** Tab tujuan otomatis setelah status berubah (Siap Diambil / Selesai). */
export function resolveWaOrderAutoStage(status: WaOrderStage): WaOrderStage | null {
  if (status === "ready") return "ready";
  if (status === "completed") return null; // pesanan hilang dari tab aktif
  if (status === "paid") return "paid";
  return null;
}

/**
 * Pure helper to apply optimistic stage change on a list of rows.
 * Used by PosWaPendingLayer and unit tests (no React dependency).
 */
export function applyWaOrderOptimisticStage<
  T extends { id: string; status?: string | null; updated_at?: string | null; ready_at?: string | null; completed_at?: string | null },
>(rows: readonly T[], rowId: string, status: WaOrderStage, nowIso: string = new Date().toISOString()): T[] {
  const patch = buildWaOrderOptimisticPatch(status, nowIso);
  return rows.map((item) => (item.id === rowId ? { ...item, ...patch } : item));
}

/** Rollback a row to its previous snapshot after an actual Supabase failure. */
export function rollbackWaOrderOptimisticStage<
  T extends { id: string; status?: string | null; updated_at?: string | null; ready_at?: string | null; completed_at?: string | null },
>(rows: readonly T[], previous: T): T[] {
  return rows.map((item) => (item.id === previous.id ? { ...item, ...previous } : item));
}
