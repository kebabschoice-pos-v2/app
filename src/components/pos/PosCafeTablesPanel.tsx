import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Table as TableIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OpenBillRecord, OutletTableRecord } from "@/lib/open-bill-types";
import { openBillRemainingAmount } from "@/lib/open-bill-types";
import {
  listOpenBillsForOutlet,
  listOutletTables,
  mergeOpenBillsInto,
  moveOpenBillToTable,
  openBillKitchenDelta,
  saveOpenBill,
} from "@/services/table-bill.service";
import {
  cartItemsToOpenBillLines,
  openBillLinesToCartItems,
} from "@/lib/cart-open-bill-bridge";
import type { CartItem } from "@/components/kebabschoicepos/data";
import { formatRupiah } from "@/components/kebabschoicepos/data";

function formatDwell(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "-";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m} m`;
  return `${Math.floor(m / 60)}j ${m % 60}m`;
}

type Props = {
  businessId: string;
  outletId: string;
  cart: CartItem[];
  discountType: "nominal" | "percent";
  discountValue: number;
  orderNotes?: string;
  customerQueueName?: string;
  cashierName?: string;
  cashierId?: string | null;
  onLoadCart: (items: CartItem[], bill: OpenBillRecord | null) => void;
  onKitchenDelta: (orderLabel: string, deltaLines: ReturnType<typeof openBillKitchenDelta>) => void;
  onRequestCheckout: (bill: OpenBillRecord) => void;
};

export function PosCafeTablesPanel({
  businessId,
  outletId,
  cart,
  discountType,
  discountValue,
  orderNotes,
  customerQueueName,
  cashierName,
  cashierId,
  onLoadCart,
  onKitchenDelta,
  onRequestCheckout,
}: Props) {
  const [tables, setTables] = useState<OutletTableRecord[]>([]);
  const [bills, setBills] = useState<OpenBillRecord[]>([]);
  const [zone, setZone] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [selectedBill, setSelectedBill] = useState<OpenBillRecord | null>(null);
  const [moveMode, setMoveMode] = useState(false);
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeSource, setMergeSource] = useState<OpenBillRecord | null>(null);

  const refresh = useCallback(async () => {
    if (!businessId || !outletId) return;
    setLoading(true);
    try {
      const [t, b] = await Promise.all([
        listOutletTables(outletId, businessId),
        listOpenBillsForOutlet(outletId, businessId),
      ]);
      setTables(t);
      setBills(b.filter((x) => x.status === "open" || x.status === "partially_paid"));
    } finally {
      setLoading(false);
    }
  }, [businessId, outletId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const zones = useMemo(() => {
    const z = new Set<string>();
    for (const t of tables) z.add(t.zone || "Indoor");
    return ["all", ...Array.from(z)];
  }, [tables]);

  const billByTableId = useMemo(() => {
    const m = new Map<string, OpenBillRecord>();
    for (const b of bills) {
      if (b.table_id) m.set(b.table_id, b);
    }
    return m;
  }, [bills]);

  const filteredTables = useMemo(
    () => tables.filter((t) => zone === "all" || (t.zone || "Indoor") === zone),
    [tables, zone],
  );

  const discountAmountFor = (subtotal: number) =>
    discountType === "percent" ? (subtotal * discountValue) / 100 : discountValue;

  const handleSaveCartToTable = async (table: OutletTableRecord) => {
    if (cart.length === 0) {
      return;
    }
    const existing = billByTableId.get(table.id);
    const prevItems = existing?.items || [];
    const nextItems = existing
      ? [...prevItems, ...cartItemsToOpenBillLines(cart)]
      : cartItemsToOpenBillLines(cart);
    const subtotal = nextItems.reduce((a, l) => a + l.unit_price * l.quantity, 0);
    const saved = await saveOpenBill({
      id: existing?.id,
      business_id: businessId,
      outlet_id: outletId,
      table_id: table.id,
      table_number: table.table_number,
      bill_label: table.table_name || `Meja ${table.table_number}`,
      order_channel: "dine_in",
      items: nextItems,
      discount_amount: discountAmountFor(subtotal),
      discount_type: discountType,
      discount_value: discountValue,
      paid_amount: existing?.paid_amount || 0,
      cashier_id: cashierId ?? null,
      cashier_name: cashierName ?? null,
      order_notes: orderNotes,
      customer_queue_name: customerQueueName,
    });
    if (saved) {
      if (saved.pending_sync || String(saved.id).startsWith("local_")) {
        toast.warning("Tagihan meja belum tersinkron ke server", {
          description:
            "Data tersimpan sementara di perangkat ini karena koneksi gagal. Sambungkan ulang sebelum menerima pembayaran.",
          duration: 12000,
        });
      }
      const delta = openBillKitchenDelta(prevItems, nextItems);
      if (delta.length) onKitchenDelta(saved.bill_label || table.table_number, delta);
      onLoadCart([], saved);
      await refresh();
    }
  };

  const openTable = (table: OutletTableRecord) => {
    const bill = billByTableId.get(table.id);
    if (moveMode && selectedBill && table.status === "available") {
      void moveOpenBillToTable(selectedBill, table).then((moved) => {
        if (moved) {
          if (moved.pending_sync || String(moved.id).startsWith("local_")) {
            toast.warning("Pemindahan meja belum tersinkron ke server", {
              description: "Perpindahan tagihan hanya tersimpan lokal karena koneksi gagal.",
              duration: 12000,
            });
          }
          setMoveMode(false);
          setSelectedBill(moved);
          void refresh();
        }
      });
      return;
    }
    if (mergeMode && mergeSource && bill && mergeSource.id !== bill.id) {
      void mergeOpenBillsInto(bill, mergeSource).then((merged) => {
        if (merged?.pending_sync || (merged && String(merged.id).startsWith("local_"))) {
          toast.warning("Penggabungan meja belum tersinkron ke server", {
            description: "Hasil gabung hanya tersimpan lokal karena koneksi gagal.",
            duration: 12000,
          });
        }
        setMergeMode(false);
        setMergeSource(null);
        setSelectedBill(merged);
        void refresh();
      });
      return;
    }
    if (bill) {
      setSelectedBill(bill);
      return;
    }
    if (cart.length > 0) {
      void handleSaveCartToTable(table);
    }
  };

  const tableStatusLabel = (table: OutletTableRecord, bill?: OpenBillRecord) => {
    if (!bill) return "Kosong";
    if (bill.status === "partially_paid" || (bill.paid_amount || 0) > 0) return "Menunggu Bayar";
    return "Terisi";
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-2">
      <div className="flex flex-wrap items-center gap-2 shrink-0 px-1">
        {zones.map((z) => (
          <Button
            key={z}
            type="button"
            size="sm"
            variant={zone === z ? "default" : "outline"}
            className="h-8 rounded-lg text-xs font-bold"
            onClick={() => setZone(z)}
          >
            {z === "all" ? "Semua" : z}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-8 rounded-lg text-xs"
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 px-1 pb-2">
        {filteredTables.map((table) => {
          const bill = billByTableId.get(table.id);
          const label = tableStatusLabel(table, bill);
          const itemCount = bill?.items?.reduce((a, l) => a + (Number(l.quantity) || 0), 0) || 0;
          const due = bill
            ? openBillRemainingAmount({
                subtotal: bill.subtotal,
                discount_amount: bill.discount_amount,
                paid_amount: bill.paid_amount,
              })
            : 0;
          return (
            <button
              key={table.id}
              type="button"
              onClick={() => openTable(table)}
              className={cn(
                "rounded-xl border p-3 text-left transition-colors",
                label === "Kosong" && "border-border bg-card hover:bg-muted/40",
                label === "Terisi" && "border-primary/40 bg-primary/5",
                label === "Menunggu Bayar" && "border-foreground/25 bg-muted/60",
              )}
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <TableIcon className="size-3.5 text-primary" />
                {table.table_number}
              </div>
              <p className="text-[0.65rem] text-muted-foreground mt-0.5">{label}</p>
              {bill && (
                <>
                  <p className="text-[0.65rem] font-semibold text-foreground mt-1">
                    {itemCount} item · {formatRupiah(due)}
                  </p>
                  <p className="text-[0.6rem] text-muted-foreground">{formatDwell(bill.created_at)}</p>
                </>
              )}
            </button>
          );
        })}
      </div>

      {selectedBill && (
        <div className="shrink-0 rounded-xl border border-border bg-card p-3 space-y-2 mx-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold">
              {selectedBill.bill_label || selectedBill.table_number || "Open Bill"}
            </p>
            <button
              type="button"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setSelectedBill(null)}
            >
              Tutup
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-lg text-xs font-bold"
              onClick={() => {
                onLoadCart(openBillLinesToCartItems(selectedBill.items), selectedBill);
              }}
            >
              Tambah Pesanan
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-lg text-xs font-bold"
              onClick={() => {
                setMoveMode(true);
              }}
            >
              Pindah Meja
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-lg text-xs font-bold"
              onClick={() => {
                setMergeMode(true);
                setMergeSource(selectedBill);
              }}
            >
              Gabung Meja
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-lg text-xs font-bold"
              onClick={() => onRequestCheckout(selectedBill)}
            >
              Bayar
            </Button>
          </div>
          {moveMode && (
            <p className="text-[0.65rem] text-primary font-medium">Pilih meja kosong tujuan pindah</p>
          )}
          {mergeMode && (
            <p className="text-[0.65rem] text-primary font-medium">
              Pilih meja tujuan untuk menggabungkan tagihan
            </p>
          )}
        </div>
      )}
    </div>
  );
}
