export type PosShiftReportData = {
  outletName: string;
  cashierName: string;
  startTime: string;
  endTime: string;
  cashSales: number;
  qrisSales: number;
  cashOut: number;
  actualCash: number;
  expectedCash: number;
  difference: number;
};

const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

function wibDateTime(value: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export async function createPosShiftReportImage(data: PosShiftReportData): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 720;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Kartu laporan shift tidak dapat dirender.");

  context.fillStyle = "#F5F0DC";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#15803D";
  context.fillRect(0, 0, canvas.width, 138);
  context.fillStyle = "#FFFFFF";
  context.font = "700 42px Arial, sans-serif";
  context.fillText("KEBABSCHOICE", 64, 66);
  context.font = "500 25px Arial, sans-serif";
  context.fillText("Laporan Tutup Shift", 64, 108);

  context.fillStyle = "#17251B";
  context.font = "700 30px Arial, sans-serif";
  context.fillText(data.outletName || "Outlet", 64, 194);
  context.font = "500 22px Arial, sans-serif";
  context.fillText(`Kasir: ${data.cashierName || "Kasir"}`, 64, 236);
  context.fillStyle = "#526257";
  context.font = "500 19px Arial, sans-serif";
  context.fillText(
    `${wibDateTime(data.startTime)} WIB  —  ${wibDateTime(data.endTime)} WIB`,
    64,
    274,
  );

  context.strokeStyle = "#C9D3C7";
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(64, 314);
  context.lineTo(1016, 314);
  context.stroke();

  const rows: Array<[string, string]> = [
    ["Omzet Tunai", rupiah.format(data.cashSales)],
    ["Omzet QRIS / Non-tunai", rupiah.format(data.qrisSales)],
    ["Total Kas Keluar", rupiah.format(data.cashOut)],
    ["Uang Fisik", rupiah.format(data.actualCash)],
    ["Uang Sistem", rupiah.format(data.expectedCash)],
    ["Selisih", rupiah.format(data.difference)],
  ];
  rows.forEach(([label, value], index) => {
    const y = 366 + index * 52;
    context.fillStyle = index === rows.length - 1 ? "#15803D" : "#26352A";
    context.font = `${index === rows.length - 1 ? "700" : "500"} 23px Arial, sans-serif`;
    context.fillText(label, 64, y);
    context.textAlign = "right";
    context.fillText(value, 1016, y);
    context.textAlign = "left";
    if (index < rows.length - 1) {
      context.strokeStyle = "#D9DFD5";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(64, y + 20);
      context.lineTo(1016, y + 20);
      context.stroke();
    }
  });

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