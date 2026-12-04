import type { CartItem } from "@/components/kebabschoicepos/data";

export type PosCheckoutExtras = {
  openBillId?: string | null;
  splitGroupId?: string | null;
  splitIndex?: number | null;
  splitTotalParts?: number | null;
  /** false = skip BOM for this checkout (split nominal pecahan berikutnya) */
  bomDeduct?: boolean;
  receiptSuffix?: string;
  /** Pembayaran pecahan nominal (tanpa mengubah isi keranjang penuh) */
  checkoutTotalOverride?: number;
  onCheckoutSuccess?: (info: { paidAmount: number; orderNumber: string }) => void | Promise<void>;
};

/** @deprecated use PosCheckoutExtras */
export type PosCheckoutContext = PosCheckoutExtras & { cartItems?: CartItem[] };

