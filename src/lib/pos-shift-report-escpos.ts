import { sanitizeEscPosText } from "./receipt-format";

export type PosShiftCloseReportData = {
  outletName: string;
  cashierName: string;
  startTime: string;
  endTime: string;
  startingCash: number;
  cashSales: number;
  cashOrderCount: number;
  qrisSales: number;
  qrisOrderCount: number;
  totalNetSales: number;
  totalCashIn: number;
  totalCashOut: number;
  cashInNotes?: string[];
  cashOutNotes?: string[];
  expectedCash: number;
  actualCash: number;
  difference: number;
};

const rupiahPlain = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "decimal", maximumFractionDigits: 0 }).format(
    Math.round(n),
  );

function wibShort(iso: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** ESC/POS 58mm — laporan tutup shift kasir. */
export function encodeEscPosShiftCloseReport(data: PosShiftCloseReportData): Uint8Array {
  const width = 32;
  const enc = new TextEncoder();
  const lines: string[] = [];
  const push = (t: string) => lines.push(sanitizeEscPosText(t));
  const div = "-".repeat(width);
  const diffLabel =
    data.difference === 0 ? "PAS" : data.difference > 0 ? "LEBIH" : "KURANG";

  push("LAPORAN TUTUP SHIFT");
  push(div);
  push(data.outletName || "Outlet");
  push(`Kasir: ${data.cashierName || "Kasir"}`);
  push(`Buka : ${wibShort(data.startTime)} WIB`);
  push(`Tutup: ${wibShort(data.endTime)} WIB`);
  push(div);
  push(`Modal Awal Laci: Rp ${rupiahPlain(data.startingCash)}`);
  push(
    `Tunai: ${data.cashOrderCount}x Rp ${rupiahPlain(data.cashSales)}`,
  );
  push(
    `QRIS : ${data.qrisOrderCount}x Rp ${rupiahPlain(data.qrisSales)}`,
  );
  push(`Total Penjualan: Rp ${rupiahPlain(data.totalNetSales)}`);
  push(div);
  push(`Kas Masuk Shift: Rp ${rupiahPlain(data.totalCashIn)}`);
  for (const note of (data.cashInNotes || []).slice(0, 4)) {
    if (note.trim()) push(`  + ${note.trim().slice(0, 28)}`);
  }
  push(`Kas Keluar Shift: Rp ${rupiahPlain(data.totalCashOut)}`);
  for (const note of (data.cashOutNotes || []).slice(0, 4)) {
    if (note.trim()) push(`  - ${note.trim().slice(0, 28)}`);
  }
  push(div);
  push(`Tunai Seharusnya: Rp ${rupiahPlain(data.expectedCash)}`);
  push(`Tunai Fisik Kasir: Rp ${rupiahPlain(data.actualCash)}`);
  push(`Selisih (${diffLabel}): Rp ${rupiahPlain(Math.abs(data.difference))}`);
  push(div);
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