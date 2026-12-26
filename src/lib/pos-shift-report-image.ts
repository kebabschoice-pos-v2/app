import {
  buildSopComplianceLines,
  computeShiftLedgerSummary,
  computeShiftSopCompliance,
  formatShiftDepositText,
  formatShiftDifferenceText,
  formatShiftReportRupiah,
  formatShiftReportWibRange,
  normalizeShiftReportOutletName,
  SHIFT_REPORT_COLORS,
  sortShiftCashItems,
  sortShiftDamageItems,
  sortShiftStockInItems,
  type PosShiftReportData,
} from "./pos-shift-report-data";

export type { PosShiftReportData } from "./pos-shift-report-data";

const C = SHIFT_REPORT_COLORS;
const FONT = "Arial, Helvetica, sans-serif";
const WIDTH = 1080;
const PAD = 56;
const CONTENT_W = WIDTH - PAD * 2;
const HEADER_H = 84;

type TextBlock = { text: string; maxWidth: number; font: string; lineHeight: number };

function wrapLines(ctx: CanvasRenderingContext2D, text: string, font: string, maxWidth: number): string[] {
  ctx.font = font;
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) current = candidate;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, font: string, maxWidth: number): string {
  ctx.font = font;
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

export async function createPosShiftReportImage(data: PosShiftReportData): Promise<File> {
  const measureCanvas = document.createElement("canvas");
  measureCanvas.width = WIDTH;
  measureCanvas.height = 10;
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) throw new Error("Kartu laporan shift tidak dapat dirender.");

  const summary = computeShiftLedgerSummary(data);
  const cashOutList = sortShiftCashItems(data.cashOutItems);
  const stockInList = sortShiftStockInItems(data.stockInItems);
  const damageList = sortShiftDamageItems(data.damageItems);
  const sopView = computeShiftSopCompliance(data.sopDueSlots, data.sopCompletedSlotIds);
  const sopLines = buildSopComplianceLines(sopView);
  const shiftNotes = String(data.shiftNotes || "").trim();
  const deposit = formatShiftDepositText(summary);
  const outletName = normalizeShiftReportOutletName(data.outletName);

  const summaryRows: Array<[string, string]> = [
    ["Modal Awal", formatShiftReportRupiah(summary.startingCash)],
    ["Omzet Tunai", `+ ${formatShiftReportRupiah(summary.cashSales)}`],
  ];
  if (summary.totalCashIn > 0) {
    summaryRows.push(["Total Kas Masuk", `+ ${formatShiftReportRupiah(summary.totalCashIn)}`]);
  }
  summaryRows.push(
    ["Omzet QRIS / Non-tunai", formatShiftReportRupiah(summary.qrisSales)],
    ["Total Kas Keluar", `- ${formatShiftReportRupiah(summary.totalCashOut)}`],
    ["Uang Sistem", formatShiftReportRupiah(summary.expectedCash)],
    ["Uang Fisik", formatShiftReportRupiah(summary.actualCash)],
  );

  const ROW_H = 50;
  const summaryBoxH = 62 + summaryRows.length * ROW_H + 22;
  const ringkasanBoxH = 220;
  const sectionHeaderH = 48;
  const noteLines = shiftNotes ? wrapLines(mctx, shiftNotes, `500 20px ${FONT}`, CONTENT_W - 56) : [];
  const noteBoxH = shiftNotes ? noteLines.length * 34 + 28 : 0;

  // Hitung tinggi total (layout deterministik).
  const infoH = 50 + 44 + 26 + 4;
  const cashOutH = cashOutList.length > 0 ? sectionHeaderH + cashOutList.length * 42 + 16 : 0;
  const stockInH = stockInList.length > 0 ? sectionHeaderH + stockInList.length * 46 + 16 : 0;
  const damageH =
    damageList.length > 0
      ? sectionHeaderH +
        damageList.reduce((h, d) => h + (d.summary ? 52 : 34), 0) +
        16
      : 0;
  const sopH =
    sopLines.length > 0
      ? sopView.allDone
        ? 50
        : sectionHeaderH + sopView.missedSlots.length * 40 + 10
      : 0;
  const notesH = shiftNotes ? sectionHeaderH + noteBoxH + 16 : 0;
  const totalH =
    HEADER_H +
    infoH +
    summaryBoxH +
    24 +
    ringkasanBoxH +
    24 +
    cashOutH +
    stockInH +
    damageH +
    sopH +
    notesH +
    66;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = totalH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Kartu laporan shift tidak dapat dirender.");

  // Latar putih
  ctx.fillStyle = C.white;
  ctx.fillRect(0, 0, WIDTH, totalH);

  // HEADER RAMPING 1 baris
  ctx.fillStyle = C.forest;
  ctx.fillRect(0, 0, WIDTH, HEADER_H);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `800 28px ${FONT}`;
  ctx.textBaseline = "middle";
  ctx.fillText("KEBAB'S CHOICE  •  Laporan Tutup Shift", PAD, HEADER_H / 2);
  ctx.textBaseline = "alphabetic";

  let y = HEADER_H + 30;
  ctx.fillStyle = C.headingText;
  ctx.font = `800 36px ${FONT}`;
  ctx.fillText(fitText(ctx, outletName, `800 36px ${FONT}`, CONTENT_W), PAD, y + 26);
  y += 50;
  ctx.fillStyle = C.muted;
  ctx.font = `500 22px ${FONT}`;
  ctx.fillText(
    fitText(
      ctx,
      `Kasir: ${data.cashierName || "Kasir"}  •  ${formatShiftReportWibRange(data.startTime, data.endTime)}`,
      `500 22px ${FONT}`,
      CONTENT_W,
    ),
    PAD,
    y + 14,
  );
  y += 44;
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, y);
  ctx.lineTo(WIDTH - PAD, y);
  ctx.stroke();
  y += 26;

  // RINGKASAN KAS
  roundRect(ctx, PAD, y, CONTENT_W, summaryBoxH, 18);
  ctx.fillStyle = C.white;
  ctx.fill();
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = C.forest;
  ctx.font = `800 24px ${FONT}`;
  ctx.fillText("RINGKASAN KAS", PAD + 28, y + 44);
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAD + 28, y + 58);
  ctx.lineTo(WIDTH - PAD - 28, y + 58);
  ctx.stroke();
  summaryRows.forEach(([label, value], idx) => {
    const rowY = y + 62 + idx * ROW_H;
    const bold = label === "Uang Sistem" || label === "Uang Fisik";
    ctx.fillStyle = C.headingText;
    ctx.font = `${bold ? "800" : "500"} 24px ${FONT}`;
    ctx.textAlign = "left";
    ctx.fillText(label, PAD + 28, rowY + 32);
    ctx.textAlign = "right";
    ctx.fillText(value, WIDTH - PAD - 28, rowY + 32);
    ctx.textAlign = "left";
    if (idx < summaryRows.length - 1) {
      ctx.beginPath();
      ctx.moveTo(PAD + 28, rowY + ROW_H - 4);
      ctx.lineTo(WIDTH - PAD - 28, rowY + ROW_H - 4);
      ctx.stroke();
    }
  });
  y += summaryBoxH + 24;

  // KOTAK RINGKASAN hijau muda: Selisih Laci + Setoran Tunai
  roundRect(ctx, PAD, y, CONTENT_W, ringkasanBoxH, 18);
  ctx.fillStyle = C.forestSoft;
  ctx.fill();
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 1;
  ctx.stroke();
  const diffTone = summary.differenceSign === 0 ? C.forest : C.red;
  ctx.fillStyle = C.muted;
  ctx.font = `600 22px ${FONT}`;
  ctx.fillText("Selisih Laci", PAD + 28, y + 46);
  ctx.fillStyle = diffTone;
  ctx.font = `800 34px ${FONT}`;
  ctx.textAlign = "right";
  ctx.fillText(formatShiftDifferenceText(summary), WIDTH - PAD - 28, y + 50);
  ctx.textAlign = "left";
  ctx.strokeStyle = C.hairline;
  ctx.beginPath();
  ctx.moveTo(PAD + 28, y + 86);
  ctx.lineTo(WIDTH - PAD - 28, y + 86);
  ctx.stroke();
  ctx.fillStyle = C.muted;
  ctx.font = `600 22px ${FONT}`;
  ctx.fillText("Setoran Tunai", PAD + 28, y + 126);
  ctx.fillStyle = deposit.tone === "forest" ? C.forest : C.red;
  ctx.font = `800 34px ${FONT}`;
  ctx.textAlign = "right";
  ctx.fillText(deposit.amountText, WIDTH - PAD - 28, y + 130);
  ctx.textAlign = "left";
  ctx.fillStyle = deposit.tone === "forest" ? C.muted : C.red;
  ctx.font = `500 19px ${FONT}`;
  ctx.fillText(deposit.hint, PAD + 28, y + 168);
  ctx.fillStyle = C.muted;
  ctx.font = `500 18px ${FONT}`;
  ctx.fillText("Rumus: Modal Awal + Omzet Tunai + Kas Masuk − Kas Keluar = Uang Sistem", PAD + 28, y + 200);
  y += ringkasanBoxH + 24;

  // RINCIAN KAS KELUAR (auto-hide)
  if (cashOutList.length > 0) {
    ctx.fillStyle = C.forest;
    ctx.font = `800 24px ${FONT}`;
    ctx.fillText("RINCIAN KAS KELUAR", PAD, y + 26);
    y += sectionHeaderH;
    for (const item of cashOutList) {
      ctx.fillStyle = C.muted;
      ctx.font = `600 21px ${FONT}`;
      ctx.fillText(item.time, PAD, y + 24);
      ctx.fillStyle = C.headingText;
      ctx.font = `500 22px ${FONT}`;
      ctx.fillText(fitText(ctx, item.notes, `500 22px ${FONT}`, CONTENT_W - 80 - 200), PAD + 80, y + 24);
      ctx.fillStyle = C.red;
      ctx.font = `800 22px ${FONT}`;
      ctx.textAlign = "right";
      ctx.fillText(`- ${formatShiftReportRupiah(item.amount)}`, WIDTH - PAD, y + 24);
      ctx.textAlign = "left";
      y += 42;
    }
    y += 16;
  }

  // STOK MASUK / RESTOCK (GUDANG) (auto-hide)
  if (stockInList.length > 0) {
    ctx.fillStyle = C.forest;
    ctx.font = `800 24px ${FONT}`;
    ctx.fillText("STOK MASUK / RESTOCK (GUDANG)", PAD, y + 26);
    y += sectionHeaderH;
    for (const item of stockInList) {
      ctx.fillStyle = C.muted;
      ctx.font = `600 21px ${FONT}`;
      ctx.fillText(item.time, PAD, y + 24);
      ctx.fillStyle = C.headingText;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText(fitText(ctx, item.name, `700 22px ${FONT}`, CONTENT_W - 80 - 230), PAD + 80, y + 24);
      ctx.fillStyle = C.forest;
      ctx.font = `800 22px ${FONT}`;
      ctx.textAlign = "right";
      ctx.fillText(item.qtyText, WIDTH - PAD, y + 24);
      ctx.textAlign = "left";
      y += 46;
    }
    y += 16;
  }

  // LAPORAN KERUSAKAN (auto-hide)
  if (damageList.length > 0) {
    ctx.fillStyle = C.forest;
    ctx.font = `800 24px ${FONT}`;
    ctx.fillText("LAPORAN KERUSAKAN", PAD, y + 26);
    y += sectionHeaderH;
    for (const item of damageList) {
      ctx.fillStyle = C.muted;
      ctx.font = `600 21px ${FONT}`;
      ctx.fillText(item.time, PAD, y + 24);
      ctx.fillStyle = C.headingText;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText(fitText(ctx, item.title, `700 22px ${FONT}`, CONTENT_W - 80 - 170), PAD + 80, y + 24);
      ctx.fillStyle = item.resolved ? C.forest : C.red;
      ctx.font = `800 21px ${FONT}`;
      ctx.textAlign = "right";
      ctx.fillText(item.statusLabel, WIDTH - PAD, y + 24);
      ctx.textAlign = "left";
      y += 34;
      if (item.summary) {
        ctx.fillStyle = C.muted;
        ctx.font = `500 19px ${FONT}`;
        ctx.fillText(fitText(ctx, item.summary, `500 19px ${FONT}`, CONTENT_W - 80), PAD + 80, y + 12);
        y += 18;
      }
    }
    y += 16;
  }

  // KEPATUHAN SOP
  if (sopLines.length > 0) {
    if (sopView.allDone) {
      ctx.fillStyle = C.forest;
      ctx.font = `800 24px ${FONT}`;
      ctx.fillText(sopLines[0] || sopView.summaryLine || sopView.headerLine, PAD, y + 28);
      y += 50;
    } else {
      ctx.fillStyle = C.forest;
      ctx.font = `800 24px ${FONT}`;
      ctx.fillText(sopView.headerLine, PAD, y + 26);
      y += sectionHeaderH;
      for (const slot of sopView.missedSlots) {
        ctx.fillStyle = C.headingText;
        ctx.font = `700 22px ${FONT}`;
        ctx.fillText(fitText(ctx, `${slot.time}  ${slot.title}`, `700 22px ${FONT}`, CONTENT_W - 220), PAD, y + 22);
        ctx.fillStyle = C.red;
        ctx.font = `800 20px ${FONT}`;
        ctx.textAlign = "right";
        ctx.fillText("Belum Dikerjakan", WIDTH - PAD, y + 22);
        ctx.textAlign = "left";
        y += 40;
      }
      y += 10;
    }
  }

  // CATATAN SHIFT (auto-hide)
  if (shiftNotes) {
    ctx.fillStyle = C.forest;
    ctx.font = `800 24px ${FONT}`;
    ctx.fillText("CATATAN SHIFT", PAD, y + 26);
    y += sectionHeaderH;
    roundRect(ctx, PAD, y, CONTENT_W, noteBoxH, 14);
    ctx.fillStyle = C.white;
    ctx.fill();
    ctx.strokeStyle = C.borderGrey;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = C.headingText;
    ctx.font = `500 20px ${FONT}`;
    noteLines.forEach((line, idx) => {
      ctx.fillText(line, PAD + 24, y + 34 + idx * 34);
    });
    y += noteBoxH + 16;
  }

  // Footer
  ctx.fillStyle = C.muted;
  ctx.font = `500 17px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText("Kebab's Choice POS  •  Laporan dibuat otomatis di perangkat kasir", WIDTH / 2, totalH - 24);
  ctx.textAlign = "left";

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error("Gagal membuat gambar PNG."))),
      "image/png",
    );
  });
  const safeOutlet = (data.outletName || "outlet")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return new File([blob], `laporan-shift-${safeOutlet || "outlet"}.png`, { type: "image/png" });
}
