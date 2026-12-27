import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  UtensilsCrossed,
  TrendingUp,
  Award,
  AlertTriangle,
  DollarSign,
  ArrowUpRight,
  Search,
  Filter,
  Package,
  Layers,
  Loader2,
  RefreshCw,
  Store,
  Calendar,
  Download,
  ChevronDown,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ChartTooltip,
} from "recharts";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { formatRupiah, type Snapshot } from "@/components/kebabschoicepos/data";
import {
  getComprehensiveAnalytics,
  exportToCSV,
  type MenuPerformanceItem,
  type BusinessAnalyticsSummary,
  type DateRangePreset,
} from "@/services/reports.service";
import { getOutletList } from "@/services/outlet.service";
import { resolveSalesOrderBusinessId } from "@/services/sales-orders.service";
import {
  ANALYTICS_LOAD_TIMEOUT_MS,
  buildSnapshotAnalyticsFallback,
  preferSnapshotWhenAnalyticsEmpty,
} from "@/lib/snapshot-analytics-fallback";
import type { AnalyticsFilter } from "@/services/reports.service";
import { toast } from "sonner";

const ANALYTICS_TIMEOUT_MS = ANALYTICS_LOAD_TIMEOUT_MS;

export function PerformanceMenuPage({ snapshot }: { snapshot?: Snapshot } = {}) {
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<BusinessAnalyticsSummary | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOutletId, setSelectedOutletId] = useState<string>("all");
  const [dateRange, setDateRange] = useState<DateRangePreset>("today");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const requestIdRef = useRef(0);
  const outletsLoadedBizRef = useRef<string>("");
  const [outletsList, setOutletsList] = useState<{ id: string; name: string }[]>(() =>
    (snapshot?.outlets || []).map((o) => ({ id: o.id, name: o.name })),
  );

  const loadData = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);

    const activeFilter: AnalyticsFilter = {
      outletId: selectedOutletId,
      dateRange,
      startDate: dateRange === "custom" ? startDate : undefined,
      endDate: dateRange === "custom" ? endDate : undefined,
    };

    try {
      const data = await Promise.race([
        (async () => {
          const bId = await resolveSalesOrderBusinessId(snapshot?.businessId);
          if (!bId) return null;

          const shouldFetchOutlets = outletsLoadedBizRef.current !== bId;
          const [analyticsRes, unifiedOutlets] = await Promise.all([
            getComprehensiveAnalytics(bId, activeFilter),
            shouldFetchOutlets ? getOutletList(bId).catch(() => []) : Promise.resolve([]),
          ]);

          if (shouldFetchOutlets && requestId === requestIdRef.current && unifiedOutlets.length > 0) {
            outletsLoadedBizRef.current = bId;
            setOutletsList(
              unifiedOutlets.map((o) => ({ id: o.id, name: o.name || o.outlet_name })),
            );
          }

          return analyticsRes;
        })(),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error("Analisis menu melewati batas waktu.")),
            ANALYTICS_TIMEOUT_MS,
          );
        }),
      ]);

      if (requestId === requestIdRef.current && data) {
        const fallbackBizId =
          snapshot?.businessId ||
          (typeof window !== "undefined"
            ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
            : "");
        setAnalytics(
          preferSnapshotWhenAnalyticsEmpty(snapshot, fallbackBizId, activeFilter, data),
        );
      }
    } catch (err) {
      console.error("Failed to load menu analytics:", err);
      if (requestId === requestIdRef.current) {
        const fallbackBizId =
          snapshot?.businessId ||
          (typeof window !== "undefined"
            ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
            : "");
        if (snapshot && fallbackBizId && (snapshot.orders?.length || 0) > 0) {
          setAnalytics(buildSnapshotAnalyticsFallback(snapshot, fallbackBizId, activeFilter));
        }
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [snapshot, selectedOutletId, dateRange, startDate, endDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const menuItems = analytics?.menuItems || [];

  // Filtered Menu Items
  const filteredItems = useMemo(() => {
    return menuItems.filter((item) => {
      const matchCategory =
        selectedCategory === "all" ||
        item.category.toLowerCase() === selectedCategory.toLowerCase();
      const matchSearch =
        item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.category.toLowerCase().includes(searchQuery.toLowerCase());
      return matchCategory && matchSearch;
    });
  }, [menuItems, selectedCategory, searchQuery]);

  // Aggregate Metrics
  const totalRevenue = useMemo(() => {
    const fromMenuRows = menuItems.reduce((acc, item) => acc + item.revenue, 0);
    // Total omzet header mengikuti total order (termasuk add-on) agar sama dengan
    // KPI Total Omzet; rincian per menu bisa sedikit lebih kecil bila order punya add-on.
    const fromAnalytics = analytics?.totalRevenue || 0;
    if (fromAnalytics > 0) return fromAnalytics;
    return fromMenuRows;
  }, [menuItems, analytics?.totalRevenue]);
  const totalSold = useMemo(
    () => menuItems.reduce((acc, item) => acc + item.soldCount, 0),
    [menuItems],
  );
  const itemsWithSales = useMemo(
    () => menuItems.filter((item) => item.soldCount > 0),
    [menuItems],
  );
  const bestSeller = useMemo(
    () => (itemsWithSales.length > 0 ? itemsWithSales[0] : null),
    [itemsWithSales],
  );
  const lowestSeller = useMemo(() => {
    if (itemsWithSales.length === 0) return null;
    return itemsWithSales[itemsWithSales.length - 1];
  }, [itemsWithSales]);

  const avgMargin = useMemo(() => {
    if (analytics?.marginPercentage && totalRevenue > 0) {
      return analytics.marginPercentage;
    }
    if (totalRevenue > 0 && menuItems.length > 0) {
      const totalProfit = menuItems.reduce(
        (acc, item) => acc + (item.soldCount > 0 ? Math.max(0, item.price - item.cost) * item.soldCount : 0),
        0,
      );
      return Math.round((totalProfit / totalRevenue) * 100);
    }
    const recipeWithCost = menuItems.filter((item) => item.cost > 0 && item.recipeItemsCount > 0);
    if (recipeWithCost.length === 0) return 0;
    const sum = recipeWithCost.reduce((acc, item) => acc + item.margin, 0);
    return Math.round(sum / recipeWithCost.length);
  }, [analytics?.marginPercentage, totalRevenue, menuItems]);

  // Unique categories
  const categories = useMemo(() => {
    const set = new Set(menuItems.map((item) => item.category));
    return ["all", ...Array.from(set)];
  }, [menuItems]);

  // Chart Data — seluruh menu katalog (nama utuh), terlaris lebih dulu
  const chartData = useMemo(() => {
    return [...menuItems].map((item) => ({
      name: item.name,
      Terjual: item.soldCount,
      Revenue: item.revenue / 1000000,
    }));
  }, [menuItems]);

  const handleExportCSV = () => {
    if (!analytics || filteredItems.length === 0) {
      toast.error("Tidak ada data menu untuk diekspor");
      return;
    }
    const headers = [
      "No",
      "Nama Menu",
      "Kategori",
      "Harga Jual",
      "HPP (Cost)",
      "Margin (%)",
      "Jumlah Terjual (Porsi)",
      "Total Revenue",
      "Status",
      "Recipe Items Count",
    ];

    const rows = filteredItems.map((item, idx) => [
      idx + 1,
      item.name,
      item.category,
      formatRupiah(item.price),
      formatRupiah(item.cost),
      `${item.margin}%`,
      item.soldCount,
      formatRupiah(item.revenue),
      item.status,
      item.recipeItemsCount,
    ]);

    const dateLabel =
      dateRange === "today"
        ? "Hari_Ini"
        : dateRange === "last_7_days"
          ? "7_Hari_Terakhir"
          : dateRange === "this_month"
            ? "Bulan_Ini"
            : `${startDate || "Awal"}_sd_${endDate || "Akhir"}`;

    const filename = `Laporan_Performa_Menu_${dateLabel}_${new Date().toISOString().split("T")[0]}`;
    const success = exportToCSV(filename, headers, rows);
    if (success) {
      toast.success("Laporan performa menu berhasil diekspor ke CSV!");
    } else {
      toast.error("Gagal mengekspor laporan CSV.");
    }
  };

  if (loading && !analytics) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="size-8 animate-spin text-primary" />
          <p className="text-sm font-bold text-muted-foreground">
            Memuat performa menu & Recipe BOM...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 w-full max-w-none">
      {/* Header */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-3.5 sm:p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-xl bg-muted text-foreground/70">
                <UtensilsCrossed className="w-4 h-4" />
              </div>
              <h1 className="text-xl sm:text-2xl font-black tracking-normal">Performa Menu</h1>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Analisis performa penjualan, margin resep, menu terlaris, dan pergerakan produk per cabang.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Filter Cabang Dropdown */}
            <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5 shadow-xs">
              <Store className="w-4 h-4 text-muted-foreground shrink-0" />
              <div className="flex flex-col items-start justify-center min-w-0">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground leading-none">
                  Cabang
                </span>
                <select
                  value={selectedOutletId}
                  onChange={(e) => setSelectedOutletId(e.target.value)}
                  className="p-0 m-0 pl-0 bg-transparent appearance-none leading-tight font-semibold text-sm text-foreground focus:outline-none cursor-pointer mt-0.5"
                >
                  <option value="all">Semua Cabang ({outletsList.length})</option>
                  {outletsList.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 self-center pointer-events-none" />
            </div>

            {/* Filter Rentang Tanggal */}
            <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5 shadow-xs">
              <Calendar className="w-4 h-4 text-muted-foreground shrink-0" />
              <div className="flex flex-col items-start justify-center min-w-0">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground leading-none">
                  Periode
                </span>
                <select
                  value={dateRange}
                  onChange={(e) => setDateRange(e.target.value as DateRangePreset)}
                  className="p-0 m-0 pl-0 bg-transparent appearance-none leading-tight font-semibold text-sm text-foreground focus:outline-none cursor-pointer mt-0.5"
                >
                  <option value="all">Semua Waktu</option>
                  <option value="today">Hari Ini</option>
                  <option value="last_7_days">7 Hari Terakhir</option>
                  <option value="this_month">Bulan Ini</option>
                  <option value="custom">Custom Range</option>
                </select>
              </div>
              <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 self-center pointer-events-none" />
            </div>

            {/* Custom Date Pickers */}
            {dateRange === "custom" && (
              <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background px-2.5 py-1.5 shadow-xs">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-foreground focus:outline-none cursor-pointer"
                />
                <span className="text-muted-foreground text-xs font-bold">-</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-foreground focus:outline-none cursor-pointer"
                />
              </div>
            )}

            {/* Export CSV Button */}
            <Button
              variant="default"
              size="sm"
              onClick={handleExportCSV}
              disabled={loading || filteredItems.length === 0}
              className="rounded-xl gap-1.5 font-bold shadow-xs cursor-pointer h-9"
            >
              <Download className="size-3.5" />
              Export CSV
            </Button>

            {/* Refresh Button */}
            <Button
              variant="outline"
              size="sm"
              onClick={loadData}
              disabled={loading}
              className="rounded-xl gap-1.5 font-bold cursor-pointer h-9"
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh Data
            </Button>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Total Menu Revenue */}
        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-3 overflow-hidden">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">Total Omzet Menu</p>
            <div className="w-7 h-7 shrink-0 rounded-lg bg-muted flex items-center justify-center text-foreground/70">
              <DollarSign className="w-3.5 h-3.5" />
            </div>
          </div>
          <h3 className="mt-1.5 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap text-foreground">
            {formatRupiah(totalRevenue)}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{totalSold} porsi menu terjual</p>
        </div>

        {/* Best Seller */}
        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-3 overflow-hidden">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">
              Menu Terlaris (Rank 1)
            </p>
            <div className="w-7 h-7 shrink-0 rounded-lg bg-muted flex items-center justify-center text-foreground/70">
              <Award className="w-3.5 h-3.5" />
            </div>
          </div>
          <h3 className="mt-1.5 text-sm sm:text-base font-bold text-foreground leading-snug">
            {bestSeller ? bestSeller.name : "-"}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground font-semibold whitespace-nowrap">
            {bestSeller
              ? `${bestSeller.soldCount} porsi (${formatRupiah(bestSeller.revenue)})`
              : "-"}
          </p>
        </div>

        {/* Slow Moving */}
        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-3 overflow-hidden">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">Menu Terendah</p>
            <div className="w-7 h-7 shrink-0 rounded-lg bg-muted flex items-center justify-center text-foreground/70">
              <AlertTriangle className="w-3.5 h-3.5" />
            </div>
          </div>
          <h3 className="mt-1.5 text-sm sm:text-base font-bold text-foreground leading-snug">
            {lowestSeller ? lowestSeller.name : "-"}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground font-semibold whitespace-nowrap">
            {lowestSeller ? `${lowestSeller.soldCount} porsi (${lowestSeller.growth})` : "-"}
          </p>
        </div>

        {/* Avg Margin */}
        <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-3 overflow-hidden">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <p className="text-xs font-semibold text-muted-foreground leading-snug">
              Rata-rata Margin Resep
            </p>
            <div className="w-7 h-7 shrink-0 rounded-lg bg-muted flex items-center justify-center text-foreground/70">
              <TrendingUp className="w-3.5 h-3.5" />
            </div>
          </div>
          <h3 className="mt-1.5 text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap text-foreground">
            {avgMargin}%
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Berdasarkan kalkulasi HPP resep</p>
        </div>
      </div>

      {/* Chart Section */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-3.5 sm:p-4 space-y-3">
        <div>
          <h2 className="text-sm sm:text-base font-black text-foreground">Menu Paling Populer (Volume Penjualan)</h2>
          <p className="text-xs text-muted-foreground">
            Jumlah porsi produk terjual pada periode terpilih
          </p>
        </div>

        <div className="h-56 w-full pt-1">
          {!chartData.some((c) => (Number(c.Terjual) || 0) > 0) ? (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-border/70 bg-muted/20 p-4 text-center">
              <UtensilsCrossed className="w-5 h-5 text-muted-foreground mb-1.5" />
              <p className="text-xs sm:text-sm font-semibold text-foreground">
                Belum ada transaksi pada periode terpilih
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Grafik volume penjualan menu akan tampil otomatis setelah ada pesanan.
              </p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: -16, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="name" fontSize={12} interval={0} />
                <YAxis fontSize={12} domain={[0, "auto"]} allowDecimals={false} />
                <ChartTooltip
                  formatter={(val: any, name: string) => [
                    name === "Revenue" ? `${formatRupiah(Number(val) * 1000000)}` : `${val} porsi`,
                    name === "Revenue" ? "Omzet" : "Terjual",
                  ]}
                />
                <Bar dataKey="Terjual" fill="var(--primary)" maxBarSize={48} radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Table Section */}
      <div className="bg-card rounded-2xl border border-border/60 shadow-sm p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm sm:text-base font-black text-foreground">Detail Performa per Menu</h2>
            <p className="text-xs text-muted-foreground">
              Ringkasan harga jual, HPP bahan baku, margin, volume terjual, dan total pendapatan per menu.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative w-48">
              <Search className="size-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Cari menu..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 text-xs rounded-xl"
              />
            </div>

            {/* Category Filter */}
            <div className="flex items-center gap-1 bg-secondary rounded-xl p-1 text-xs">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 rounded-lg font-bold capitalize transition-colors ${
                    selectedCategory === cat
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {cat === "all" ? "Semua" : cat}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="bg-muted border-b border-border text-muted-foreground font-black uppercase">
              <tr>
                <th className="py-2.5 px-3">Nama Menu</th>
                <th className="py-2.5 px-3">Kategori</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Harga Jual</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">HPP (Cost)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Margin (%)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Terjual</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Revenue</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Status</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap sticky right-0 z-20 bg-muted border-l border-border shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)]">
                  Recipe BOM
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredItems.map((item, index) => (
                <tr key={item.id} className="hover:bg-secondary/40 transition-colors">
                  <td className="py-2.5 px-3 font-bold text-foreground">
                    <div className="flex items-center gap-2">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary font-black text-xs">
                        #{index + 1}
                      </span>
                      <span>{item.name}</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold">
                      {item.category}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-medium text-foreground tabular-nums whitespace-nowrap">
                    {formatRupiah(item.price)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-normal text-muted-foreground tabular-nums whitespace-nowrap">
                    {formatRupiah(item.cost)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                      item.price > 0 && item.margin < 0 ? "text-destructive" : "text-foreground"
                    }`}
                  >
                    {item.price > 0 ? `${item.margin}%` : "0%"}
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-foreground tabular-nums whitespace-nowrap">
                    {item.soldCount}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-foreground tabular-nums whitespace-nowrap">
                    {formatRupiah(item.revenue)}
                  </td>
                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                    {totalSold > 0 && item.status === "best_seller" ? (
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
                        Best Seller
                      </span>
                    ) : totalSold > 0 && item.status === "growth" ? (
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground/80">
                        Growth
                      </span>
                    ) : totalSold > 0 && item.status === "slow_moving" ? (
                      <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive">
                        Slow Moving
                      </span>
                    ) : (
                      <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                        Normal
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-center whitespace-nowrap sticky right-0 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)] border-l border-border z-10">
                    {item.recipeItemsCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
                        <Package className="size-3.5 text-muted-foreground" /> {item.recipeItemsCount} Bahan
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">BOM belum diatur</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
