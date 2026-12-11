import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { X, Send, CheckCircle2, RefreshCw, Ban, HandCoins } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import { matchWaPendingPayment, type WaPendingMatchRow } from "@/lib/wa-payment-matcher";
import { shareQrisWaBillImage, type QrisWaBillPayload } from "@/lib/qris-wa-bill-image";
import { subscribePaymentNotifications } from "@/lib/native-qris-auto-confirm";
import { playSound } from "@/lib/pos-sound-engine";
import { formatWaitingDuration } from "@/lib/pos-operational-shortcuts";
import {
  cancelWaPendingOrder,
  expireStaleWaPendingOrders,
  listActiveWaPendingOrders,
  type WaPendingOrderRow,
} from "@/services/wa-pending-orders.service";

export type PosWaPendingLayerHandle = {
  refresh: () => Promise<void>;
  openList: () => void;
  showNewBill: (row: WaPendingOrderRow, bill: QrisWaBillPayload) => void;
};

export type PosWaPendingLayerProps = {
  businessId: string;
  outletId: string | null;
  isQrisModalOpen: boolean;
  qrisModalAmount: number;
  onConfirmPaid: (row: WaPendingOrderRow, settlementRef: string) => Promise<void>;
};

function rowToMatch(row: WaPendingOrderRow): WaPendingMatchRow {
  return {
    id: row.id,
    order_number: row.order_number,
    customer_name: row.customer_name,
    grand_total: Number(row.grand_total),
    created_at: row.created_at,
    expires_at: row.expires_at,
    status: row.status,
  };
}

function billFromRow(row: WaPendingOrderRow, outletName: string): QrisWaBillPayload {
  const items = Array.isArray(row.items_json)
    ? (row.items_json as Array<{ name?: string; quantity?: number; subtotal?: number }>)
    : [];
  return {
    outletName,
    orderNumber: row.order_number,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    items: items.map((it) => ({
      name: String(it.name || "Item"),
      quantity: Number(it.quantity) || 1,
      subtotal: Number(it.subtotal) || 0,
    })),
    grandTotal: Number(row.grand_total),
    qrisPayload: row.qris_payload,
  };
}

export const PosWaPendingLayer = forwardRef<PosWaPendingLayerHandle, PosWaPendingLayerProps>(
  function PosWaPendingLayer(
    { businessId, outletId, isQrisModalOpen, qrisModalAmount, onConfirmPaid },
    ref,
  ) {
    const [rows, setRows] = useState<WaPendingOrderRow[]>([]);
    const [listOpen, setListOpen] = useState(false);
    const [newBill, setNewBill] = useState<{ row: WaPendingOrderRow; bill: QrisWaBillPayload } | null>(
      null,
    );
    const [uniquePrompt, setUniquePrompt] = useState<{ row: WaPendingOrderRow; amount: number } | null>(
      null,
    );
    const [ambiguous, setAmbiguous] = useState<{ candidates: WaPendingMatchRow[]; amount: number } | null>(
      null,
    );
    const [confirmingId, setConfirmingId] = useState<string | null>(null);
    const [clockNow, setClockNow] = useState(() => Date.now());
    const previousPendingIds = useRef<Set<string> | null>(null);
    const seenKey = `kebabschoicepos_wa_pending_seen_${businessId}_${outletId || ""}`;
    const openPendingList = useCallback(() => {
      try {
        const seen = JSON.parse(localStorage.getItem(seenKey) || "{}") as Record<string, string>;
        rows.forEach((row) => { seen[row.id] = row.created_at; });
        localStorage.setItem(seenKey, JSON.stringify(seen));
      } catch {}
      setListOpen(true);
    }, [rows, seenKey]);

    const load = useCallback(async () => {
      if (!businessId || !outletId) {
        setRows([]);
        return;
      }
      try {
        await expireStaleWaPendingOrders(businessId, outletId);
        const nextRows = await listActiveWaPendingOrders(businessId, outletId);
        const previousIds = previousPendingIds.current;
        if (previousIds && nextRows.some((row) => !previousIds.has(row.id))) {
          playSound("wa_new_order");
        }
        previousPendingIds.current = new Set(nextRows.map((row) => row.id));
        setRows(nextRows);
      } catch (err) {
        console.warn("[WA Pending] load:", err);
      }
    }, [businessId, outletId]);

    useImperativeHandle(ref, () => ({
      refresh: load,
      openList: openPendingList,
      showNewBill: (row, bill) => {
        if (!previousPendingIds.current || !previousPendingIds.current.has(row.id)) {
          playSound("wa_new_order");
          previousPendingIds.current?.add(row.id);
        }
        setNewBill({ row, bill });
        void load();
      },
    }), [load, openPendingList]);

    useEffect(() => {
      void load();
      const t = window.setInterval(() => void load(), 60_000);
      return () => window.clearInterval(t);
    }, [load]);

    useEffect(() => {
      const timer = window.setInterval(() => setClockNow(Date.now()), 60_000);
      return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
      if (!businessId || !outletId) return;
      let unsub: (() => void) | undefined;
      try {
        unsub = subscribePaymentNotifications((evt) => {
          const amount = Math.round(Number(evt?.amount) || 0);
          if (amount <= 0) return;
          const match = matchWaPendingPayment({
            notificationAmount: amount,
            notificationTimestamp: evt.timestamp,
            pendingOrders: rows.map(rowToMatch),
            physicalQrisModalOpen: isQrisModalOpen,
            physicalQrisModalAmount: qrisModalAmount,
          });
          if (match.kind === "none") return;
          if (match.kind === "unique") {
            const full = rows.find((r) => r.id === match.order.id);
            if (full) setUniquePrompt({ row: full, amount });
            return;
          }
          setAmbiguous({ candidates: match.candidates, amount });
        });
      } catch (err) {
        console.warn("[WA Pending] listener:", err);
      }
      return () => {
        try {
          unsub?.();
        } catch {}
      };
    }, [businessId, outletId, rows, isQrisModalOpen, qrisModalAmount]);

    const handleConfirm = async (row: WaPendingOrderRow, manual = false) => {
      if (confirmingId) return;
      setConfirmingId(row.id);
      try {
        const settlementRef = row.qris_external_reference_id || `WA-${row.order_number}`;
        await onConfirmPaid(row, settlementRef);
        toast.success(manual ? "Order WA dikonfirmasi manual" : "Pembayaran Order WA dikonfirmasi");
        setUniquePrompt(null);
        setAmbiguous(null);
        await load();
      } catch (err) {
        toast.error("Gagal konfirmasi Order WA", {
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setConfirmingId(null);
      }
    };

    const outletLabel = (row: WaPendingOrderRow) =>
      String((row.order_context as { outletName?: string })?.outletName || "Outlet");

    const reshare = async (row: WaPendingOrderRow) => {
      const res = await shareQrisWaBillImage(billFromRow(row, outletLabel(row)));
      if (res === "shared") toast.success("Tagihan QRIS dibagikan");
      else if (res === "downloaded") toast.success("PNG diunduh — lampirkan di WhatsApp");
    };

    const badgeCount = rows.length;
    const hasUnread = rows.some((row) => {
      try {
        const seen = JSON.parse(localStorage.getItem(seenKey) || "{}") as Record<string, string>;
        return new Date(row.created_at).getTime() > new Date(seen[row.id] || 0).getTime();
      } catch {
        return false;
      }
    });

    return (
      <>
        <button
          type="button"
          onClick={openPendingList}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 relative text-[0.6875rem] font-bold cursor-pointer whitespace-nowrap",
            badgeCount > 0
              ? "border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-200"
              : "border-border bg-muted text-muted-foreground",
          )}
          title="Pesanan WhatsApp menunggu pembayaran"
        >
          <HandCoins className="size-3 shrink-0" />
          Menunggu Bayar ({badgeCount})
          {hasUnread && <span aria-label="Pesanan belum dilihat" className="absolute -right-1 -top-1 size-2.5 rounded-full bg-red-500 ring-2 ring-background" />}
        </button>

        {listOpen && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[10020] flex items-center justify-center bg-black/55 p-3">
            <div className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-2xl border border-border bg-card shadow-2xl">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <h3 className="text-sm font-black">Menunggu Bayar (WhatsApp)</h3>
                <button type="button" aria-label="Tutup" onClick={() => setListOpen(false)} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted"><X className="size-4" /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {rows.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-8">Tidak ada order WA menunggu bayar.</p>
                ) : rows.map((row) => (
                  <div key={row.id} className="rounded-xl border p-3 space-y-2">
                    <div>
                      <p className="text-xs font-black">{row.customer_name || "Pelanggan WA"}</p>
                      <p className="text-[0.6875rem] text-muted-foreground">
                        #{row.order_number} · {formatRupiah(Number(row.grand_total))} · {formatWaitingDuration(row.created_at, clockNow)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button type="button" size="sm" variant="outline" className="h-8 text-xs font-bold" onClick={() => void reshare(row)}><RefreshCw className="size-3.5 mr-1" />Kirim Ulang QR</Button>
                      <Button type="button" size="sm" className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white" disabled={confirmingId === row.id} onClick={() => void handleConfirm(row, true)}><CheckCircle2 className="size-3.5 mr-1" />Konfirmasi Manual</Button>
                      <Button type="button" size="sm" variant="ghost" className="h-8 text-xs font-bold text-destructive" onClick={async () => { await cancelWaPendingOrder(row.id, businessId); toast.success("Dibatalkan"); await load(); }}><Ban className="size-3.5 mr-1" />Batalkan</Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>, document.body)}

        {newBill && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[10025] flex items-center justify-center bg-black/55 p-3">
            <div className="w-full max-w-md rounded-2xl border bg-card p-4 space-y-3 shadow-2xl">
              <h3 className="text-sm font-black">Tagihan QRIS Order WA</h3>
              <p className="text-xs text-muted-foreground">Bagikan PNG terkunci. Stok dan KDS baru jalan setelah konfirmasi lunas.</p>
              <div className="flex gap-2">
                <Button type="button" className="flex-1 h-10 font-bold bg-emerald-600 hover:bg-emerald-700 text-white" onClick={async () => { const res = await shareQrisWaBillImage(newBill.bill); if (res !== "failed" && res !== "cancelled") setNewBill(null); }}><Send className="size-4 mr-1" />Bagikan ke WhatsApp</Button>
                <Button type="button" variant="outline" onClick={() => setNewBill(null)}>Tutup</Button>
              </div>
            </div>
          </div>, document.body)}

        {uniquePrompt && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-x-0 bottom-4 z-[10030] flex justify-center px-3">
            <div className="w-full max-w-lg rounded-2xl border border-emerald-600/30 bg-card p-4 shadow-2xl flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1">
                <p className="text-xs font-black text-emerald-800">{formatRupiah(uniquePrompt.amount)} masuk</p>
                <p className="text-sm font-bold">Konfirmasi Order WA {uniquePrompt.row.customer_name || ""}?</p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setUniquePrompt(null)}>Nanti</Button>
                <Button type="button" size="sm" className="bg-emerald-600 text-white font-bold" disabled={!!confirmingId} onClick={() => void handleConfirm(uniquePrompt.row)}>Konfirmasi Lunas</Button>
              </div>
            </div>
          </div>, document.body)}

        {ambiguous && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[10030] flex items-end sm:items-center justify-center bg-black/50">
            <div className="w-full sm:max-w-lg max-h-[85dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border bg-card p-4 space-y-3">
              <h3 className="text-sm font-black">Beberapa order cocok — {formatRupiah(ambiguous.amount)}</h3>
              <p className="text-xs text-muted-foreground">Cocokkan dengan bukti transfer WA, lalu pilih order yang benar.</p>
              {ambiguous.candidates.map((c, idx) => {
                const full = rows.find((r) => r.id === c.id);
                if (!full) return null;
                return (
                  <button key={c.id} type="button" className="w-full text-left rounded-xl border p-3 hover:bg-muted/40" onClick={() => void handleConfirm(full)}>
                    <p className="text-sm font-bold">{c.customer_name || "Pelanggan"}</p>
                    <p className="text-xs text-muted-foreground">#{c.order_number} · {formatRupiah(Number(c.grand_total))}</p>
                    {idx === 0 && <span className="text-[0.625rem] font-bold text-emerald-700">Paling lama menunggu</span>}
                  </button>
                );
              })}
              <Button type="button" variant="outline" className="w-full" onClick={() => setAmbiguous(null)}>Tutup</Button>
            </div>
          </div>, document.body)}
      </>
    );
  },
);
