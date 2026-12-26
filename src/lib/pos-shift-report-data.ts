/**
 * v2.0.133 (Fitur C): Builder data & helper murni Laporan Tutup Shift All-in-One.
 *
 * Semua fungsi di sini TANPA import (murni) supaya bisa diuji langsung dari
 * scripts/test-integration.mjs dan dipakai bersama oleh renderer PNG
 * (pos-shift-report-image.ts) serta struk thermal 58 mm (pos-shift-report-escpos.ts).
 */

export type ShiftReportCashMovement = {
  id?: string;
  type: "in" | "out";
  amount: number;
  notes?: string | null;
  createdAt: string;
};

export type ShiftReportStockIn = {
  id?: string;
  at: string;
  itemName: string;
  qty: number;
  unit: string;
  notes?: string | null;
};

export type ShiftReportDamage = {
  id?: string;
  at: string;
  title: string;
  summary?: string | null;
  /** true bila tiket sudah selesai/resolved. */
  resolved: boolean;
  status?: string | null;
};

export type ShiftReportSopSlot = {
  id: string;
  time: string;
  title: string;
};

export interface PosShiftReportData {
  outletName: string;
  cashierName: string;
  startTime: string;
  endTime: string;
  /** v2.0.133: modal awal laci (opening_cash). Opsional untuk kompatibilitas. */
  startingCash?: number;
  cashSales: number;
  qrisSales: number;
  cashOut: number;
  /** Total kas masuk shift (opsional). */
  totalCashIn?: number;
  actualCash: number;
  expectedCash: number;
  difference: number;
  /** Daftar kas keluar shift ini (tersaring by shift). */
  cashOutItems?: ShiftReportCashMovement[];
  /** Daftar kas masuk shift ini (tersaring by shift). */
  cashInItems?: ShiftReportCashMovement[];
  /** Stok masuk / restock gudang pada hari/rentang shift. */
  stockInItems?: ShiftReportStockIn[];
  /** Laporan kerusakan / maintenance pada hari/rentang shift. */
  damageItems?: ShiftReportDamage[];
  /** Slot SOP yang sudah lewat jadwal sampai jam tutup shift. */
  sopDueSlots?: ShiftReportSopSlot[];
  /** Slot SOP yang sudah selesai hari ini (WIB). */
  sopCompletedSlotIds?: string[];
  /** Catatan tutup shift dari kasir. */
  shiftNotes?: string | null;
}

export const SHIFT_REPORT_COLORS = {
  white: "#FFFFFF",
  forest: "#01420F",
  forestSoft: "#ECF7EE",
  red: "#B91C1C",
  headingText: "#26352A",
  muted: "#526257",
  hairline: "#D9DFD5",
  borderGrey: "#CBD5E1",
} as const;

const idrFormat = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function formatShiftReportRupiah(n: number | null | undefined): string {
  return idrFormat.format(Math.round(Number(n) || 0));
}

export function formatShiftReportQty(n: number | null | undefined): string {
  const v = Number(n) || 0;
  const rounded = Math.round(v * 100) / 100;
  return rounded.toLocaleString("id-ID", { maximumFractionDigits: 2 });
}

/** Jam WIB "HH:mm" dari ISO/epoch. */
export function formatShiftReportWibTime(input: string | number | Date | null | undefined): string {
  if (input === null || input === undefined || input === "") return "--:--";
  const ms = input instanceof Date ? input.getTime() : new Date(input).getTime();
  if (!Number.isFinite(ms)) return "--:--";
  const d = new Date(ms + 7 * 60 * 60 * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** Rentang waktu ringkas WIB: "25 Des 2026 09:00 – 17:05". */
export function formatShiftReportWibRange(startTime: string, endTime: string): string {
  const fmt = (iso: string) => {
    const ms = new Date(iso).getTime();
    if (!Number.isFinite(ms)) return "-";
    try {
      return new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ms));
    } catch {
      return "-";
    }
  };
  return `${fmt(startTime)} – ${fmt(endTime)} WIB`;
}

/** Bersihkan nama cabang: buang pemisah " - " (pakai helper formatReceiptStoreTitle di caller bila ada). */
export function normalizeShiftReportOutletName(raw: string | null | undefined): string {
  const text = String(raw || "").replace(/\s+[–—-]\s+/g, " ").replace(/\s+/g, " ").trim();
  return text || "Outlet";
}

export type ShiftLedgerSummary = {
  startingCash: number;
  cashSales: number;
  totalCashIn: number;
  qrisSales: number;
  totalCashOut: number;
  expectedCash: number;
  actualCash: number;
  difference: number;
  /** Selisih laci: label & tone untuk pewarnaan. */
  differenceLabel: "Pas" | "Lebih" | "Kurang";
  differenceSign: 0 | 1 | -1;
  /** Setoran tunai = Uang Fisik − Modal Awal. */
  deposit: number;
  /** true bila modal laci kurang (deposit < 0) → perlu top-up. */
  needsTopUp: boolean;
  topUpAmount: number;
};

/**
 * Hitung ringkasan kas konsisten untuk PNG & thermal:
 * Uang Sistem = Modal Awal + Omzet Tunai + Total Kas Masuk − Total Kas Keluar.
 * Selisih Laci = Uang Fisik − Uang Sistem.
 * Setoran Tunai = Uang Fisik − Modal Awal.
 */
export function computeShiftLedgerSummary(data: PosShiftReportData): ShiftLedgerSummary {
  const startingCash = Math.round(Number(data.startingCash) || 0);
  const cashSales = Math.round(Number(data.cashSales) || 0);
  const totalCashIn =
    Math.round(Number(data.totalCashIn) || 0) ||
    Math.round((data.cashInItems || []).reduce((s, m) => s + (Number(m.amount) || 0), 0));
  const qrisSales = Math.round(Number(data.qrisSales) || 0);
  const totalCashOut =
    Math.round(Number(data.cashOut) || 0) ||
    Math.round((data.cashOutItems || []).reduce((s, m) => s + (Number(m.amount) || 0), 0));
  // expectedCash dari caller diutamakan (sudah sesuai rumus); fallback hitung.
  const computedExpected = startingCash + cashSales + totalCashIn - totalCashOut;
  const expectedCash =
    data.expectedCash !== undefined && data.expectedCash !== null
      ? Math.round(Number(data.expectedCash) || 0)
      : computedExpected;
  const actualCash = Math.round(Number(data.actualCash) || 0);
  const difference =
    data.difference !== undefined && data.difference !== null && data.startingCash !== undefined
      ? Math.round(Number(data.difference) || 0)
      : actualCash - expectedCash;
  const differenceSign: 0 | 1 | -1 = difference === 0 ? 0 : difference > 0 ? 1 : -1;
  const deposit = actualCash - startingCash;
  return {
    startingCash,
    cashSales,
    totalCashIn,
    qrisSales,
    totalCashOut,
    expectedCash,
    actualCash,
    difference,
    differenceLabel: difference === 0 ? "Pas" : difference > 0 ? "Lebih" : "Kurang",
    differenceSign,
    deposit,
    needsTopUp: deposit < 0,
    topUpAmount: deposit < 0 ? Math.abs(deposit) : 0,
  };
}

export function formatShiftDifferenceText(summary: Pick<ShiftLedgerSummary, "difference" | "differenceSign" | "differenceLabel">): string {
  const abs = formatShiftReportRupiah(Math.abs(summary.difference));
  if (summary.differenceSign === 0) return "Rp 0 (Pas)";
  if (summary.differenceSign > 0) return `+ ${abs} (Lebih)`;
  return `- ${abs} (Kurang)`;
}

export function formatShiftDepositText(summary: Pick<ShiftLedgerSummary, "deposit" | "needsTopUp">): {
  amountText: string;
  hint: string;
  tone: "forest" | "red";
} {
  if (!summary.needsTopUp) {
    return {
      amountText: formatShiftReportRupiah(summary.deposit),
      hint: "Disetor ke owner (modal awal tetap di laci)",
      tone: "forest",
    };
  }
  return {
    amountText: `- ${formatShiftReportRupiah(Math.abs(summary.deposit))}`,
    hint: `Modal laci kurang — perlu top-up ${formatShiftReportRupiah(Math.abs(summary.deposit))}`,
    tone: "red",
  };
}

/** "11:20  Daging Kebab  +2 tiang (4.000 gr)" — konversi kemasan opsional. */
export function formatStockInLine(item: ShiftReportStockIn): {
  time: string;
  name: string;
  qtyText: string;
} {
  const time = formatShiftReportWibTime(item.at);
  const name = String(item.itemName || "Bahan").trim();
  const qty = formatShiftReportQty(item.qty);
  const unit = String(item.unit || "").trim();
  return {
    time,
    name,
    qtyText: unit ? `+${qty} ${unit}` : `+${qty}`,
  };
}

/** Urutkan kas keluar & masuk berdasarkan waktu asc, format jam HH:mm. */
export function sortShiftCashItems(items: ShiftReportCashMovement[] | null | undefined): Array<{
  time: string;
  notes: string;
  amount: number;
}> {
  return (items || [])
    .map((m) => ({
      time: formatShiftReportWibTime(m.createdAt),
      notes: String(m.notes || "").trim() || (m.type === "out" ? "Kas keluar" : "Kas masuk"),
      amount: Math.round(Number(m.amount) || 0),
      _ts: new Date(m.createdAt).getTime() || 0,
    }))
    .sort((a, b) => a._ts - b._ts)
    .map(({ time, notes, amount }) => ({ time, notes, amount }));
}

export function sortShiftStockInItems(items: ShiftReportStockIn[] | null | undefined): Array<{
  time: string;
  name: string;
  qtyText: string;
  notes?: string;
}> {
  return (items || [])
    .map((item) => {
      const line = formatStockInLine(item);
      return { ...line, notes: item.notes || undefined, _ts: new Date(item.at).getTime() || 0 };
    })
    .sort((a, b) => a._ts - b._ts)
    .map(({ time, name, qtyText, notes }) => ({ time, name, qtyText, notes }));
}

export function sortShiftDamageItems(items: ShiftReportDamage[] | null | undefined): Array<{
  time: string;
  title: string;
  summary: string;
  statusLabel: "Terbuka" | "Selesai";
  resolved: boolean;
}> {
  return (items || [])
    .map((item) => {
      const resolved = Boolean(item.resolved);
      const rawSummary = String(item.summary || "").replace(/\s+/g, " ").trim();
      return {
        time: formatShiftReportWibTime(item.at),
        title: String(item.title || "Kendala").trim(),
        summary: rawSummary.length > 90 ? `${rawSummary.slice(0, 87)}…` : rawSummary,
        statusLabel: resolved ? ("Selesai" as const) : ("Terbuka" as const),
        resolved,
        _ts: new Date(item.at).getTime() || 0,
      };
    })
    .sort((a, b) => a._ts - b._ts)
    .map(({ time, title, summary, statusLabel, resolved }) => ({ time, title, summary, statusLabel, resolved }));
}

export type SopComplianceView = {
  dueSlots: ShiftReportSopSlot[];
  completedSlots: ShiftReportSopSlot[];
  missedSlots: ShiftReportSopSlot[];
  allDone: boolean;
  summaryLine: string | null;
  headerLine: string;
};

/**
 * Kepatuhan SOP untuk laporan tutup shift:
 * - semua selesai → 1 baris "KEPATUHAN SOP  —  X/X Semua Selesai"
 * - ada terlewat → header "KEPATUHAN SOP (X/Y SELESAI)" + daftar missed.
 */
export function computeShiftSopCompliance(
  dueSlots: ShiftReportSopSlot[] | null | undefined,
  completedSlotIds: string[] | null | undefined,
): SopComplianceView {
  const due = (dueSlots || []).filter((s) => s && s.id && s.time);
  const completedSet = new Set((completedSlotIds || []).filter(Boolean));
  const completedSlots = due.filter((s) => completedSet.has(s.id));
  const missedSlots = due.filter((s) => !completedSet.has(s.id));
  const allDone = due.length > 0 && missedSlots.length === 0;
  return {
    dueSlots: due,
    completedSlots,
    missedSlots,
    allDone,
    summaryLine: allDone ? `KEPATUHAN SOP  —  ${completedSlots.length}/${due.length} Semua Selesai` : null,
    headerLine: `KEPATUHAN SOP (${completedSlots.length}/${due.length} SELESAI)`,
  };
}

/** Dedupe stok masuk dari beberapa sumber (stock_requests + stock_movements). */
export function dedupeStockInItems(items: ShiftReportStockIn[]): ShiftReportStockIn[] {
  const seen = new Set<string>();
  const out: ShiftReportStockIn[] = [];
  for (const item of items) {
    const key = [
      String(item.itemName || "").trim().toLowerCase(),
      Math.round((Number(item.qty) || 0) * 1000),
      String(item.unit || "").trim().toLowerCase(),
      Math.floor((new Date(item.at).getTime() || 0) / 60_000),
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Ambil semua slot SOP yang jadwalnya sudah lewat/tepat pada `upToMinutes` (jam tutup shift WIB). */
export function pickDueSopSlots(
  slots: Array<{ id: string; time: string; title: string; enabled?: boolean }> | null | undefined,
  upToMinutes: number,
): ShiftReportSopSlot[] {
  const parse = (t: string) => {
    const m = String(t || "").trim().match(/^(\d{1,2})[:.]?(\d{2})$/);
    if (!m) return 0;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  return (slots || [])
    .filter((s) => s && s.enabled !== false && parse(s.time) <= upToMinutes)
    .sort((a, b) => parse(a.time) - parse(b.time))
    .map((s) => ({ id: s.id, time: s.time, title: s.title }));
}

/** Format kepatuhan SOP jadi baris-baris teks (dipakai thermal & laporan teks). */
export function buildSopComplianceLines(view: SopComplianceView): string[] {
  if (view.dueSlots.length === 0) return [];
  if (view.allDone) return [view.summaryLine || `KEPATUHAN SOP  —  ${view.completedSlots.length}/${view.dueSlots.length} Semua Selesai`];
  return [
    view.headerLine,
    ...view.missedSlots.map((s) => `  ${s.time} ${s.title} — Belum Dikerjakan`),
  ];
}

/** Menit jam WIB (0–1439) dari ISO/epoch — dipakai pemilihan slot SOP sampai jam tutup. */
export function getWibClockMinutes(input: string | number | Date | null | undefined): number {
  const ms = input instanceof Date ? input.getTime() : new Date(input ?? Date.now()).getTime();
  if (!Number.isFinite(ms)) return 0;
  const d = new Date(ms + 7 * 60 * 60 * 1000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
