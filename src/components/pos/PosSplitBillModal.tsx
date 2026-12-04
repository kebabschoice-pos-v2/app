import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { OpenBillLine } from "@/lib/open-bill-types";
import { openBillLinesSubtotal } from "@/lib/open-bill-types";
import {
  computeSplitByItemLines,
  type SplitByItemSelection,
} from "@/lib/split-bill";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import { parseNumberFromDots } from "@/lib/input-formatters";
import type { PosCheckoutExtras } from "@/lib/pos-checkout-context";

export type SplitBillSource = {
  lines: OpenBillLine[];
  discount_amount: number;
  paid_amount: number;
  openBillId?: string | null;
  splitGroupId?: string | null;
  splitPartIndex?: number;
  splitTotalParts?: number;
  bomAlreadyDeducted?: boolean;
};

type Props = {
  open: boolean;
  onClose: () => void;
  source: SplitBillSource | null;
  onConfirmByItem: (extras: PosCheckoutExtras, payableLines: OpenBillLine[]) => void;
  onConfirmNominal: (extras: PosCheckoutExtras, payAmount: number) => void;
};

export function PosSplitBillModal({
  open,
  onClose,
  source,
  onConfirmByItem,
  onConfirmNominal,
}: Props) {
  const [mode, setMode] = useState<"item" | "amount">("item");
  const [selections, setSelections] = useState<Record<string, number>>({});
  const [parts, setParts] = useState(2);
  const [customAmount, setCustomAmount] = useState("");

  const remaining = useMemo(() => {
    if (!source) return 0;
    const subtotal = openBillLinesSubtotal(source.lines);
    return Math.max(
      0,
      Math.round(
        subtotal -
          Number(source.discount_amount || 0) -
          Number(source.paid_amount || 0),
      ),
    );
  }, [source]);

  const payableSubtotal = useMemo(() => {
    if (!source) return 0;
    const picks: SplitByItemSelection[] = Object.entries(selections)
      .filter(([, q]) => (Number(q) || 0) > 0)
      .map(([cart_item_id, pay_qty]) => ({ cart_item_id, pay_qty: Number(pay_qty) || 0 }));
    const { payingLines } = computeSplitByItemLines(source.lines, picks);
    return openBillLinesSubtotal(payingLines);
  }, [source, selections]);

  if (!open || !source) return null;

  const startSplitGroup = (): PosCheckoutExtras => {
    const gid =
      source.splitGroupId ||
      (typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `split_${Date.now()}`);
    return {
      openBillId: source.openBillId ?? null,
      splitGroupId: gid,
      splitIndex: source.splitPartIndex ?? 1,
      splitTotalParts: source.splitTotalParts ?? parts,
      bomDeduct: source.bomAlreadyDeducted ? false : true,
    };
  };

  const evenShare = parts > 0 ? Math.ceil(remaining / parts) : remaining;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-3">
      <div className="w-full max-w-lg rounded-xl border border-border bg-card shadow-lg flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <p className="text-sm font-bold text-foreground">Split Bill</p>
            <p className="text-xs text-muted-foreground">Sisa tagihan {formatRupiah(remaining)}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-muted" aria-label="Tutup">
            <X className="size-4" />
          </button>
        </div>

        <div className="flex gap-1 px-4 pt-3">
          <Button
            type="button"
            size="sm"
            variant={mode === "item" ? "default" : "outline"}
            className="rounded-lg text-xs font-bold"
            onClick={() => setMode("item")}
          >
            Per Item
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "amount" ? "default" : "outline"}
            className="rounded-lg text-xs font-bold"
            onClick={() => setMode("amount")}
          >
            Bagi Nominal
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {mode === "item" ? (
            source.lines.map((line) => {
              const unpaid = Math.max(
                0,
                (Number(line.quantity) || 0) - (Number(line.paid_qty) || 0),
              );
              if (unpaid <= 0) return null;
              const val = selections[line.cart_item_id] ?? 0;
              return (
                <div
                  key={line.cart_item_id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-foreground truncate">{line.name}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-muted-foreground">sisa {unpaid}</span>
                    <Input
                      type="number"
                      min={0}
                      max={unpaid}
                      value={val || ""}
                      onChange={(e) =>
                        setSelections((prev) => ({
                          ...prev,
                          [line.cart_item_id]: Math.min(
                            unpaid,
                            Math.max(0, Number(e.target.value) || 0),
                          ),
                        }))
                      }
                      className="h-8 w-16 text-center text-xs"
                    />
                  </div>
                </div>
              );
            })
          ) : (
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-foreground">Bagi rata (orang)</label>
                <Input
                  type="number"
                  min={2}
                  max={20}
                  value={parts}
                  onChange={(e) => setParts(Math.max(2, Number(e.target.value) || 2))}
                  className="mt-1 h-9"
                />
                <p className="mt-1 text-muted-foreground">
                  Per pecahan ~{formatRupiah(evenShare)} (pecahan 1/{parts})
                </p>
              </div>
              <div>
                <label className="font-semibold text-foreground">Nominal custom</label>
                <Input
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                  placeholder="Rp"
                  className="mt-1 h-9"
                />
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-border px-4 py-3 flex items-center justify-between gap-2">
          {mode === "item" ? (
            <span className="text-xs font-bold text-foreground">Bayar {formatRupiah(payableSubtotal)}</span>
          ) : (
            <span className="text-xs text-muted-foreground">BOM hanya terpotong pada pecahan pertama</span>
          )}
          <Button
            type="button"
            size="sm"
            className="rounded-xl font-bold"
            disabled={mode === "item" ? payableSubtotal <= 0 : remaining <= 0}
            onClick={() => {
              const base = startSplitGroup();
              if (mode === "item") {
                const picks: SplitByItemSelection[] = Object.entries(selections)
                  .filter(([, q]) => (Number(q) || 0) > 0)
                  .map(([cart_item_id, pay_qty]) => ({ cart_item_id, pay_qty: Number(pay_qty) || 0 }));
                const { payingLines } = computeSplitByItemLines(source.lines, picks);
                onConfirmByItem(
                  {
                    ...base,
                    bomDeduct: true,
                    receiptSuffix:
                      base.splitIndex && base.splitTotalParts
                        ? ` Split ${base.splitIndex}/${base.splitTotalParts}`
                        : undefined,
                  },
                  payingLines,
                );
              } else {
                const custom = parseNumberFromDots(customAmount);
                const payAmount = custom > 0 ? Math.min(custom, remaining) : Math.min(evenShare, remaining);
                const idx = source.splitPartIndex ?? 1;
                const totalP = source.splitTotalParts ?? parts;
                onConfirmNominal(
                  {
                    ...base,
                    splitIndex: idx,
                    splitTotalParts: totalP,
                    checkoutTotalOverride: payAmount,
                    bomDeduct: !source.bomAlreadyDeducted,
                    receiptSuffix: ` Split ${idx}/${totalP}`,
                  },
                  payAmount,
                );
              }
              onClose();
            }}
          >
            Lanjut Bayar
          </Button>
        </div>
      </div>
    </div>
  );
}
