import { sanitizeEscPosText } from "./receipt-format";
import {
  buildSopComplianceLines,
  computeShiftLedgerSummary,
  computeShiftSopCompliance,
  formatShiftDepositText,
  formatShiftDifferenceText,
  formatShiftReportWibRange,
  normalizeShiftReportOutletName,
  sortShiftCashItems,
  sortShiftDamageItems,
  sortShiftStockInItems,
  type PosShiftReportData,
} from "./pos-shift-report-data";

export type { PosShiftReportData } from "./pos-shift-report-data";

export type PosShiftCloseReportData = PosShiftReportData;

const WIDTH = 32;
const DIVIDER = "-".repeat(WIDTH);

const rupiahPlain = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "decimal", maximumFractionDigits: 0 }).format(Math.round(n));

function wrapText(text: string, max = WIDTH): string[] {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (cand.length <= max || !cur) cur = cand;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** ESC/POS 58mm — laporan tutup shift all-in-one (v2.0.133). */
export function encodeEscPosShiftCloseReport(data: PosShiftCloseReportData): Uint8Array {
  const enc = new TextEncoder();
  const lines: string[] = [];
  const push = (t: string) => {
    for (const line of String(t).split("\n")) lines.push(sanitizeEscPosText(line));
  };
  const labelValue = (left: string, right: string) => {
    const space = Math.max(1, WIDTH - left.length - right.length);
    push(`${left}${" ".repeat(space)}${right}`);
  };

  const summary = computeShiftLedgerSummary(data);
  const deposit = formatShiftDepositText(summary);
  const cashOutList = sortShiftCashItems(data.cashOutItems);
  const stockInList = sortShiftStockInItems(data.stockInItems);
  const damageList = sortShiftDamageItems(data.damageItems);
  const sopView = computeShiftSopCompliance(data.sopDueSlots, data.sopCompletedSlotIds);
  const sopLines = buildSopComplianceLines(sopView);
  const shiftNotes = String(data.shiftNotes || "").trim();

  push("KEBAB'S CHOICE • LAPORAN TUTUP SHIFT");
  push(DIVIDER);
  push(normalizeShiftReportOutletName(data.outletName));
  push(`Kasir: ${data.cashierName || "Kasir"}`);
  push(`Waktu: ${formatShiftReportWibRange(data.startTime, data.endTime)}`);
  push(DIVIDER);

  // RINGKASAN KAS
  push("RINGKASAN KAS");
  labelValue("Modal Awal", `Rp ${rupiahPlain(summary.startingCash)}`);
  labelValue("Omzet Tunai", `+ Rp ${rupiahPlain(summary.cashSales)}`);
  if (summary.totalCashIn > 0) {
    labelValue("Total Kas Masuk", `+ Rp ${rupiahPlain(summary.totalCashIn)}`);
  }
  labelValue("QRIS / Non-tunai", `Rp ${rupiahPlain(summary.qrisSales)}`);
  labelValue("Total Kas Keluar", `- Rp ${rupiahPlain(summary.totalCashOut)}`);
  labelValue("Uang Sistem", `Rp ${rupiahPlain(summary.expectedCash)}`);
  labelValue("Uang Fisik", `Rp ${rupiahPlain(summary.actualCash)}`);
  push(DIVIDER);

  // SELISIH LACI & SETORAN TUNAI
  labelValue("Selisih Laci", formatShiftDifferenceText(summary));
  labelValue("Setoran Tunai", deposit.amountText);
  for (const hintLine of wrapText(deposit.hint)) push(`  ${hintLine}`);
  push(DIVIDER);

  // RINCIAN KAS KELUAR (auto-hide)
  if (cashOutList.length > 0) {
    push("RINCIAN KAS KELUAR");
    for (const item of cashOutList) {
      const base = `${item.time} ${item.notes}`;
      const amountText = `- Rp ${rupiahPlain(item.amount)}`;
      push(base.length + amountText.length + 1 <= WIDTH ? `${base} ${amountText}` : base);
      if (base.length + amountText.length + 1 > WIDTH) {
        for (const l of wrapText(item.notes, WIDTH - 6)) push(`  ${l}`);
        push(`  ${amountText}`);
      }
    }
    push(DIVIDER);
  }

  // STOK MASUK / RESTOCK (auto-hide)
  if (stockInList.length > 0) {
    push("STOK MASUK / RESTOCK");
    for (const item of stockInList) {
      const head = `${item.time} ${item.name}`;
      const qty = item.qtyText;
      if (head.length + qty.length + 1 <= WIDTH) push(`${head} ${qty}`);
      else {
        push(head);
        push(`  ${qty}`);
      }
    }
    push(DIVIDER);
  }

  // LAPORAN KERUSAKAN (auto-hide)
  if (damageList.length > 0) {
    push("LAPORAN KERUSAKAN");
    for (const item of damageList) {
      const status = `[${item.statusLabel}]`;
      const head = `${item.time} ${item.title}`;
      if (head.length + status.length + 1 <= WIDTH) push(`${head} ${status}`);
      else {
        push(head);
        push(`  ${status}`);
      }
    }
    push(DIVIDER);
  }

  // KEPATUHAN SOP
  if (sopLines.length > 0) {
    for (const line of sopLines) {
      for (const l of wrapText(line)) push(l);
    }
    push(DIVIDER);
  }

  // CATATAN SHIFT (auto-hide)
  if (shiftNotes) {
    push("CATATAN SHIFT");
    for (const l of wrapText(shiftNotes, WIDTH - 2)) push(`  ${l}`);
    push(DIVIDER);
  }

  push("KEBABSCHOICE POS");

  const bytes: number[] = [0x1b, 0x40, 0x1b, 0x61, 0x01];
  for (const line of lines) {
    bytes.push(...enc.encode(line));
    bytes.push(0x0a);
  }
  bytes.push(0x1b, 0x61, 0x00);
  bytes.push(...enc.encode("\n\n\n"));
  bytes.push(0x1d, 0x56, 0x00);
  return new Uint8Array(bytes);
}
