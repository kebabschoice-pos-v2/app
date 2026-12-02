/**
 * Internal POS Analytics AI Assistant Service
 * Single Source of Truth Analytics & Natural Language Query Engine
 * Provides instant, accurate answers from active business data (online & offline fallback).
 * Zero UI emojis — minimalist TOMORO enterprise style.
 */

export interface AiShiftSummary {
  outletId?: string | null;
  outletName: string;
  status: "open" | "closed";
  cashierName?: string | null;
  startTime?: string | null;
  openingCash?: number;
}

export interface AiTopProductItem {
  id?: string;
  name: string;
  category?: string;
  price: number;
  soldCount: number;
  revenue: number;
}

export interface AiOutletPerformanceItem {
  id: string;
  name: string;
  orders: number;
  revenue: number;
}

export interface AiContextData {
  businessName?: string;
  metrics?: {
    todayRevenue?: number;
    todayOrders?: number;
    orders?: number;
    totalRevenue?: number;
    avgHealth?: number;
    lowStock?: number;
    customerGrowth?: number;
    totalCost?: number;
    grossProfit?: number;
    marginPercentage?: number;
    topProducts?: AiTopProductItem[];
    outletPerformances?: AiOutletPerformanceItem[];
  };
  products?: Array<{
    id: string;
    name: string;
    category?: string;
    price: number;
    cost_price?: number;
    stock: number;
  }>;
  inventory?: Array<{
    id: string;
    name: string;
    category?: string;
    unit?: string;
    stock: number;
    minimum_stock: number;
    health_score?: number;
  }>;
  customers?: Array<{
    id: string;
    name: string;
    visits: number;
    total_spend: number;
    favorite_product?: string | null;
  }>;
  outlets?: Array<{
    id: string;
    name: string;
    active?: boolean;
  }>;
  orders?: Array<{
    id: string;
    order_number: string;
    total: number;
    status?: string;
    outlet_id?: string | null;
    payment_method?: string;
    created_at?: string;
  }>;
  shifts?: AiShiftSummary[];
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(Number(amount) || 0));
}

function isSameJakartaDay(isoDate: string | undefined, refDate: Date = new Date()): boolean {
  if (!isoDate) return false;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return false;
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return fmt.format(parsed) === fmt.format(refDate);
  } catch {
    return parsed.toDateString() === refDate.toDateString();
  }
}

/**
 * Generate accurate, data-driven internal AI response based on active POS & HQ business data.
 */
export function generateInternalAiInsight(userPrompt: string, context: AiContextData): string {
  const q = (userPrompt || "").toLowerCase().trim();
  const metrics = context.metrics || {};
  const products = context.products || [];
  const inventory = context.inventory || [];
  const customers = context.customers || [];
  const outlets = context.outlets || [];
  const allOrders = (context.orders || []).filter(
    (o) => !o.status || o.status === "paid",
  );
  const shifts = context.shifts || [];

  const todayOrdersList = allOrders.filter((o) => isSameJakartaDay(o.created_at));
  const computedTodayRev = todayOrdersList.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const computedAllRev = allOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);

  const todayRevenue =
    metrics.todayRevenue !== undefined ? Number(metrics.todayRevenue) || 0 : computedTodayRev;
  const todayOrderCount =
    metrics.todayOrders !== undefined
      ? Number(metrics.todayOrders) || 0
      : todayOrdersList.length;
  const totalOrders = Number(metrics.orders) || allOrders.length || 0;
  const totalRevenue = Number(metrics.totalRevenue) || computedAllRev || todayRevenue;

  const lowStockItems = inventory
    .filter(
      (item) =>
        Number(item.stock) <= Number(item.minimum_stock) || (item.health_score ?? 100) < 55,
    )
    .sort((a, b) => Number(a.stock) - Number(b.stock));

  const topProducts: AiTopProductItem[] =
    Array.isArray(metrics.topProducts) && metrics.topProducts.length > 0
      ? metrics.topProducts
      : [];

  const outletPerformances: AiOutletPerformanceItem[] = (() => {
    if (Array.isArray(metrics.outletPerformances) && metrics.outletPerformances.length > 0) {
      return [...metrics.outletPerformances].sort((a, b) => b.revenue - a.revenue);
    }
    if (outlets.length === 0) return [];
    const map = new Map<string, AiOutletPerformanceItem>();
    for (const o of outlets) {
      map.set(o.id, { id: o.id, name: o.name, orders: 0, revenue: 0 });
    }
    const fallbackOutId = outlets[0]?.id;
    for (const ord of todayOrdersList.length > 0 ? todayOrdersList : allOrders) {
      const targetId = ord.outlet_id && map.has(ord.outlet_id) ? ord.outlet_id : fallbackOutId;
      if (targetId && map.has(targetId)) {
        const cur = map.get(targetId)!;
        cur.orders += 1;
        cur.revenue += Number(ord.total) || 0;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  })();

  const openShifts = shifts.filter((s) => s.status === "open");

  // 1. QUERY: STATUS SHIFT CABANG / KASIR BERTUGAS
  if (
    q.includes("shift") ||
    q.includes("kasir aktif") ||
    q.includes("kasir bertugas") ||
    q.includes("status cabang") ||
    q.includes("buka kasir") ||
    q.includes("laci kas")
  ) {
    if (shifts.length === 0 && outlets.length === 0) {
      return "Belum ada cabang outlet yang terdaftar untuk memantau status shift kasir.";
    }

    const effectiveShifts: AiShiftSummary[] =
      shifts.length > 0
        ? shifts
        : outlets.map((o) => ({
            outletId: o.id,
            outletName: o.name,
            status: "closed" as const,
          }));

    let response = `**Status Shift Cabang Saat Ini**\n\n`;
    response += `- Ringkasan: **${openShifts.length} cabang aktif (Shift Buka)** dari ${effectiveShifts.length} cabang terdaftar\n`;
    for (const s of effectiveShifts) {
      if (s.status === "open") {
        response += `- **${s.outletName}**: Shift Aktif — Kasir: **${s.cashierName || "Kasir POS"}**${
          s.openingCash ? ` (Modal awal ${formatRupiah(s.openingCash)})` : ""
        }\n`;
      } else {
        response += `- **${s.outletName}**: Shift Tutup\n`;
      }
    }
    response += `\n**Rekomendasi:** ${
      openShifts.length > 0
        ? "Pastikan rekonsiliasi kas fisik dilakukan saat penutupan shift malam."
        : "Buka shift kasir di menu POS > Shift sebelum menerima pesanan pelanggan."
    }`;
    return response;
  }

  // 2. QUERY: OMZET HARI INI / PENJUALAN / TRANSAKSI
  if (
    q.includes("omzet") ||
    q.includes("omset") ||
    q.includes("pendapatan") ||
    q.includes("revenue") ||
    q.includes("penjualan hari ini") ||
    q.includes("transaksi hari ini") ||
    q.includes("berapa penjualan")
  ) {
    const aovToday = todayOrderCount > 0 ? Math.round(todayRevenue / todayOrderCount) : 0;
    let response = `**Ringkasan Omzet & Transaksi Hari Ini**\n\n`;
    response += `- Omzet Hari Ini: **${formatRupiah(todayRevenue)}**\n`;
    response += `- Jumlah Transaksi Hari Ini: **${todayOrderCount} transaksi lunas**\n`;
    response += `- Rata-rata Nilai Struk (AOV): **${formatRupiah(aovToday)}**\n`;
    if (totalOrders > todayOrderCount) {
      response += `- Total Akumulasi Tercatat: **${formatRupiah(totalRevenue)}** (${totalOrders} transaksi)\n`;
    }
    if (openShifts.length > 0) {
      response += `- Shift Kasir Aktif: **${openShifts.map((s) => s.outletName).join(", ")}**\n`;
    }
    response += `\n**Rekomendasi:** ${
      todayRevenue > 0
        ? "Pertahankan kecepatan layanan di jam ramai dan tawarkan menu paket/bundling untuk menaikkan nilai rata-rata transaksi."
        : "Belum ada transaksi lunas hari ini. Pastikan shift cabang sudah dibuka dan katalog menu aktif tersedia di POS."
    }`;
    return response;
  }

  // 3. QUERY: MENU PALING LAKU / PRODUK TERLARIS
  if (
    q.includes("paling laku") ||
    q.includes("terlaris") ||
    q.includes("menu favorit") ||
    q.includes("top menu") ||
    q.includes("produk unggulan") ||
    q.includes("menu populer")
  ) {
    if (topProducts.length > 0) {
      const top = topProducts[0]!;
      let response = `**Menu Terlaris Berdasarkan Data Transaksi**\n\n`;
      response += `- Peringkat 1: **${top.name}** — **${top.soldCount} porsi** (${formatRupiah(top.revenue)})\n`;
      if (topProducts.length > 1) {
        for (let i = 1; i < Math.min(topProducts.length, 5); i++) {
          const item = topProducts[i]!;
          response += `- Peringkat ${i + 1}: **${item.name}** — ${item.soldCount} porsi (${formatRupiah(item.revenue)})\n`;
        }
      }
      response += `\n**Rekomendasi:** Pastikan stok bahan baku resep (BOM) untuk **${top.name}** mencukupi sebelum jam sibuk.`;
      return response;
    }

    if (products.length === 0) {
      return "Belum ada data menu aktif di katalog maupun riwayat penjualan produk.";
    }

    if (allOrders.length === 0) {
      let response = `**Status Menu Terlaris**\n\n`;
      response += `Belum ada porsi menu terjual pada periode aktif. Saat ini terdapat **${products.length} menu aktif** siap jual di katalog:\n`;
      for (const p of products.slice(0, 4)) {
        response += `- **${p.name}** (${formatRupiah(p.price)} · Stok ${p.stock})\n`;
      }
      return response;
    }

    const fallbackTop = products[0]!;
    const estQty = Math.max(todayOrderCount || allOrders.length, 1);
    return (
      `**Menu Unggulan Aktif**\n\n` +
      `- Menu Utama: **${fallbackTop.name}** (${formatRupiah(fallbackTop.price)})\n` +
      `- Aktivitas Pesanan: **${estQty} transaksi tercatat**\n` +
      `- Sisa Stok Katalog: **${fallbackTop.stock ?? 0} porsi**\n\n` +
      `**Rekomendasi:** Pantau detail kontribusi tiap menu di halaman **Laporan > Performa Menu**.`
    );
  }

  // 4. QUERY: STOK MENIPIS / BAHAN BAKU PERLU DIBELI / RESTOCK
  if (
    q.includes("stok") ||
    q.includes("bahan") ||
    q.includes("restock") ||
    q.includes("perlu dibeli") ||
    q.includes("harus dibeli") ||
    q.includes("habis") ||
    q.includes("kritis")
  ) {
    if (inventory.length === 0) {
      return "Belum ada item bahan baku yang terdaftar di modul Stok & Bahan HQ.";
    }

    if (lowStockItems.length === 0) {
      return (
        `**Status Stok Bahan Baku Aman**\n\n` +
        `Seluruh **${inventory.length} bahan baku** saat ini berada di atas batas stok minimum. Belum ada item kritis yang wajib di-restock segera.`
      );
    }

    let response = `**Daftar Stok Bahan Baku Menipis (${lowStockItems.length} Item)**\n\n`;
    for (const item of lowStockItems.slice(0, 6)) {
      const unit = item.unit || "unit";
      const statusLabel = Number(item.stock) <= 0 ? "Habis" : "Menipis";
      response += `- **${item.name}**: sisa **${item.stock} ${unit}** (Min. ${item.minimum_stock} ${unit} · ${statusLabel})\n`;
    }
    if (lowStockItems.length > 6) {
      response += `- ...serta ${lowStockItems.length - 6} bahan lainnya.\n`;
    }
    response += `\n**Rekomendasi:** Segera buat pengadaan di menu **Produk & Stok > Purchase Order (PO)** atau gunakan saldo **Alokasi & Celengan** untuk belanja ulang bahan.`;
    return response;
  }

  // 5. QUERY: PERFORMA CABANG / OUTLET TERTINGGI
  if (
    q.includes("outlet") ||
    q.includes("cabang") ||
    q.includes("paling ramai") ||
    q.includes("teramai")
  ) {
    if (outletPerformances.length === 0) {
      return "Belum ada data cabang outlet aktif.";
    }

    const topBranch = outletPerformances[0]!;
    let response = `**Performa Cabang Outlet**\n\n`;
    for (let i = 0; i < Math.min(outletPerformances.length, 5); i++) {
      const br = outletPerformances[i]!;
      response += `- **${i + 1}. ${br.name}**: **${formatRupiah(br.revenue)}** (${br.orders} transaksi)\n`;
    }
    response += `\n**Rekomendasi:** ${
      topBranch.revenue > 0
        ? `Cabang **${topBranch.name}** mencatat kontribusi tertinggi. Pastikan ketersediaan stok cabang selalu terjaga.`
        : "Belum ada transaksi tercatat pada cabang aktif di periode ini."
    }`;
    return response;
  }

  // 6. QUERY: KEUNTUNGAN / MARGIN / PROFIT / HPP
  if (
    q.includes("keuntungan") ||
    q.includes("untung") ||
    q.includes("margin") ||
    q.includes("profit") ||
    q.includes("laba") ||
    q.includes("hpp")
  ) {
    const matchedProd = products.find((p) => q.includes(p.name.toLowerCase()));
    if (matchedProd) {
      const cost =
        Number(matchedProd.cost_price) > 0
          ? Number(matchedProd.cost_price)
          : Math.round((matchedProd.price || 0) * 0.42);
      const margin = Math.max(0, (matchedProd.price || 0) - cost);
      const pct = matchedProd.price > 0 ? Math.round((margin / matchedProd.price) * 100) : 0;
      return (
        `**Analisis Margin Menu: ${matchedProd.name}**\n\n` +
        `- Harga Jual: **${formatRupiah(matchedProd.price)}**\n` +
        `- HPP Resep (BOM): **${formatRupiah(cost)}**\n` +
        `- Estimasi Margin Kotor: **${formatRupiah(margin)} (${pct}%)**`
      );
    }

    const revBase = todayRevenue > 0 ? todayRevenue : totalRevenue;
    const costVal = Number(metrics.totalCost) || 0;
    const profitVal =
      metrics.grossProfit !== undefined ? Number(metrics.grossProfit) : Math.max(0, revBase - costVal);
    const marginPct =
      revBase > 0 ? Number(metrics.marginPercentage) || Math.round((profitVal / revBase) * 100) : 0;

    return (
      `**Ringkasan Margin & Laba Kotor**\n\n` +
      `- Basis Omzet: **${formatRupiah(revBase)}**\n` +
      `- Estimasi HPP Bahan (BOM): **${formatRupiah(costVal)}**\n` +
      `- Laba Kotor: **${formatRupiah(profitVal)} (${marginPct}%)**\n\n` +
      `**Rekomendasi:** Cek pembagian otomatis modal bahan, biaya operasional, dan laba bersih di halaman **Alokasi & Celengan**.`
    );
  }

  // 7. QUERY: PELANGGAN / MEMBER CRM
  if (
    q.includes("pelanggan") ||
    q.includes("crm") ||
    q.includes("member") ||
    q.includes("customer")
  ) {
    if (customers.length === 0) {
      return "Belum ada member CRM terdaftar. Kasir dapat memilih atau menginput nama pelanggan saat transaksi di POS untuk mencatat riwayat otomatis.";
    }
    const topCust = customers[0]!;
    let response = `**Ringkasan Pelanggan CRM**\n\n`;
    response += `- Total Pelanggan Terdata: **${customers.length} pelanggan**\n`;
    response += `- Pelanggan Teraktif: **${topCust.name}** (${topCust.visits}x kunjungan · ${formatRupiah(topCust.total_spend)})\n`;
    if (topCust.favorite_product) {
      response += `- Menu Favorit: **${topCust.favorite_product}**\n`;
    }
    return response;
  }

  // 8. DEFAULT EXECUTIVE SUMMARY (LIVE DATA)
  const topMenuText =
    topProducts[0]
      ? `${topProducts[0].name} (${topProducts[0].soldCount} porsi)`
      : products[0]
        ? `${products[0].name} (belum ada penjualan hari ini)`
        : "Belum ada menu";
  const shiftSummaryText =
    openShifts.length > 0
      ? `${openShifts.length} cabang aktif (${openShifts.map((s) => s.outletName).join(", ")})`
      : "Belum ada shift cabang yang sedang buka";

  let response = `**Ringkasan Operasional Bisnis${context.businessName ? ` — ${context.businessName}` : ""}**\n\n`;
  response += `- Omzet Hari Ini: **${formatRupiah(todayRevenue)}** (${todayOrderCount} transaksi)\n`;
  response += `- Menu Terlaris: **${topMenuText}**\n`;
  response += `- Stok Menipis: **${lowStockItems.length} bahan** dari ${inventory.length} bahan terdaftar\n`;
  response += `- Status Shift Cabang: **${shiftSummaryText}**\n\n`;
  response += `**Prioritas Tindakan:**\n`;
  if (lowStockItems.length > 0) {
    response += `1. Restock segera **${lowStockItems
      .slice(0, 2)
      .map((i) => i.name)
      .join(", ")}** yang sudah menyentuh batas minimum.\n`;
  } else {
    response += `1. Stok bahan baku terpantau aman di atas batas minimum.\n`;
  }
  if (openShifts.length === 0 && outlets.length > 0) {
    response += `2. Pastikan kasir membuka shift aktif sebelum melayani transaksi di outlet.\n`;
  } else {
    response += `2. Pantau ritme transaksi kasir dan ketersediaan menu unggulan di jam ramai.\n`;
  }

  return response;
}
