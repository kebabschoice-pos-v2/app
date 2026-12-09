/**
 * Pemetaan kolom `public.qris_transactions` — satu sumber kebenaran.
 *
 * Mengapa modul ini ada:
 *   Skema produksi menyimpang dari repo. Produksi punya `paid_at`, `provider`,
 *   `expires_at`, `webhook_payload`; repo menulis `payment_time`,
 *   `settlement_reference`, `customer_name`, `metadata`. PostgREST menolak
 *   INSERT dengan 42703 dan kode hanya `console.warn`, sehingga transaksi QRIS
 *   hilang tanpa jejak (qris_transactions = 0 baris padahal ada QRIS lunas).
 *
 * Aturan di sini:
 *   1. Payload normal = gabungan kolom produksi + kolom penyelaras migrasi
 *      20261208000000_qris_transactions_schema_alignment.sql.
 *   2. Bila server masih menolak (42703 / PGRST204) karena migrasi belum
 *      dijalankan, `insertQrisTransaction` otomatis mundur ke "kolom inti"
 *      yang dijamin ada sejak 20261022100000 + `paid_at`.
 *   3. Karena itu satu penulisan QRIS TIDAK PERNAH hilang diam-diam: kalau
 *      kedua percobaan gagal, error-nya dikembalikan ke pemanggil untuk
 *      dilaporkan (dan pesanan tetap tercatat di sales_orders).
 *
 * Modul ini murni keputusan (tanpa I/O) supaya bisa diuji.
 */

/** Kolom yang ada sejak migrasi awal 20261022100000 — selalu aman. */
export const QRIS_CORE_COLUMNS = [
  "id",
  "business_id",
  "outlet_id",
  "order_id",
  "order_number",
  "external_reference_id",
  "amount",
  "qris_payload",
  "status",
  "created_at",
  "updated_at",
] as const;

/**
 * Kolom produksi yang terbukti ada pada 2026-12-08 tetapi tidak ada di repo
 * sebelum migrasi penyelaras. Hanya kolom yang punya nilai padanan yang
 * disalin: `paid_at` (pasangan `payment_time`) dan `expires_at` (pasangan
 * `metadata.expires_at`). `provider` dan `webhook_payload` sengaja TIDAK
 * disentuh karena bisa digerakkan CHECK constraint yang tidak terlihat dari repo.
 */
export const QRIS_PRODUCTION_EXTRA_COLUMNS = ["paid_at", "expires_at"] as const;

/**
 * Kolom yang ditambahkan 20261208000000 saat skema produksi tertinggal.
 * Selama migrasi belum jalan, penyisipan akan gagal pada kolom-kolom ini.
 */
export const QRIS_ALIGNMENT_COLUMNS = [
  "payment_time",
  "settlement_reference",
  "customer_name",
  "metadata",
] as const;

export type QrisColumnSet = "full" | "core";

const ALIGNMENT_OPTIONAL_INSERT = [
  "payment_time",
  "settlement_reference",
  "customer_name",
  "metadata",
] as const;

/** Kolom yang boleh dikirim ke INSERT untuk satu set kolom. */
export function qrisInsertColumns(columnSet: QrisColumnSet): Set<string> {
  const allowed = new Set<string>([...QRIS_CORE_COLUMNS]);
  if (columnSet === "full") {
    for (const col of ALIGNMENT_OPTIONAL_INSERT) allowed.add(col);
    // Kolom produksi tambahan ikut dikirim pada set penuh: tanpa ini `paid_at`
    // jatuh ke `metadata` dan trigger penyelaras tidak punya sumber.
    for (const col of QRIS_PRODUCTION_EXTRA_COLUMNS) allowed.add(col);
  }
  // `id` dibiarkan server (gen_random_uuid). created_at/updated_at tetap boleh
  // dikirim: sebagian deployment lama mendefinisikan updated_at NOT NULL tanpa
  // default, dan nilai eksplisit selalu lebih aman daripada mengandalkan DDL.
  allowed.delete("id");
  return allowed;
}

function copyDefined(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  allowed: Set<string>,
  key: string,
): void {
  if (!allowed.has(key)) return;
  const value = source[key];
  if (value === undefined) return;
  target[key] = value;
}

/**
 * Membentuk payload INSERT `qris_transactions`.
 *
 * @param row     Data yang ingin ditulis (boleh memuat kolom di luar skema).
 * @param columnSet "full" (setelah migrasi penyelaras) atau "core" (cadangan).
 * @param nowIso  Timestamp ISO; eksplisit supaya fungsi tetap murni/teruji.
 */
export function buildQrisInsertPayload(
  row: Record<string, unknown>,
  columnSet: QrisColumnSet,
  nowIso: string,
): Record<string, unknown> {
  const allowed = qrisInsertColumns(columnSet);
  const payload: Record<string, unknown> = {};

  for (const key of Object.keys(row)) copyDefined(row, payload, allowed, key);

  // `payment_time` adalah sisi yang dibaca aplikasi; `paid_at` adalah kolom
  // asli produksi. Sinkronkan keduanya di sisi klien juga agar perilakunya
  // identik baik trigger migrasi sudah terpasang maupun belum.
  const payment = payload.payment_time ?? payload.paid_at ?? row.paid_at;
  if (typeof payment === "string" && payment) {
    if (allowed.has("payment_time")) payload.payment_time = payment;
    if (allowed.has("paid_at")) payload.paid_at = payment;
  }

  // metadata tidak boleh null: pembaca jsonb (`metadata ->> 'expires_at'`)
  // melempar error bila nilainya null.
  if (allowed.has("metadata")) {
    payload.metadata =
      row.metadata === undefined || row.metadata === null ? {} : row.metadata;
  }

  if (!payload.created_at && allowed.has("created_at")) payload.created_at = nowIso;
  if (!payload.updated_at && allowed.has("updated_at")) payload.updated_at = nowIso;

  return payload;
}

/** Payload UPDATE saat pembayaran dikonfirmasi (PAID / simulasi / webhook). */
export function buildQrisSettlementUpdate(
  paidAtIso: string,
  settlementReference: string | null | undefined,
  columnSet: QrisColumnSet,
): Record<string, unknown> {
  const update: Record<string, unknown> = { status: "PAID", paid_at: paidAtIso };
  if (columnSet === "full") {
    update.payment_time = paidAtIso;
    if (settlementReference) update.settlement_reference = settlementReference;
  }
  return update;
}

/**
 * true bila error PostgREST menandakan kolom tidak dikenal (skema tertinggal),
 * sehingga aman untuk mencoba ulang dengan set kolom yang lebih kecil.
 */
export function isUnknownColumnError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  const message = String(error.message || "");
  return (
    /column .* does not exist/i.test(message) ||
    /Could not find the '.*' column/i.test(message)
  );
}

/** Memilih sisi pembayaran yang tersedia ketika baris dibaca dari DB. */
export function readQrisPaymentTime(row: {
  payment_time?: string | null;
  paid_at?: string | null;
} | null | undefined): string | null {
  if (!row) return null;
  return row.payment_time ?? row.paid_at ?? null;
}

/**
 * Kegagalan menulis ledger QRIS yang HARUS sampai ke kasir.
 *
 * Sebelum ini `logStaticQrisConfirmation` hanya `console.warn`, sehingga
 * pemanggil tetap menampilkan "Pembayaran dikonfirmasi" + status PAID
 * padahal tidak ada satu baris pun tercatat di server (uang masuk, catatan
 * hilang). Error ini sengaja dilempar agar `try/catch` di pemanggil menyala.
 */
export class QrisLedgerError extends Error {
  /** Kode PostgREST/Postgres bila ada (mis. 42703, PGRST204). */
  readonly code: string | null;
  /** Pesan mentah dari server, untuk log teknis. */
  readonly detail: string | null;

  constructor(message: string, options?: { code?: string | null; detail?: string | null }) {
    super(message);
    this.name = "QrisLedgerError";
    this.code = options?.code ?? null;
    this.detail = options?.detail ?? null;
  }
}

/** Bentuk hasil penulisan satu baris `qris_transactions`. */
export interface QrisWriteResult {
  ok: boolean;
  error?: string | null;
  /** true bila percobaan pertama gagal karena kolom hilang (bukan sebab lain). */
  fellBack?: boolean;
}

/**
 * Lempar `QrisLedgerError` bila baris ledger QRIS tidak tertulis.
 *
 * Ini satu-satunya gerbang antara "insert gagal" dan "kasir melihat sukses".
 * Dipisah ke modul bebas-dependensi supaya bisa diuji tanpa Supabase.
 */
export function assertQrisLedgerWritten(
  result: QrisWriteResult | null | undefined,
  context?: { orderNumber?: string | null },
): void {
  if (result?.ok) return;

  const detail = String(result?.error || "").trim();
  const order = String(context?.orderNumber || "").trim();
  const where = order ? ` untuk pesanan ${order}` : "";
  const why = detail ? `: ${detail}` : "";

  throw new QrisLedgerError(
    `Gagal mencatat pembayaran QRIS${where}${why}. ` +
      "Pembayaran TIDAK boleh dianggap lunas sebelum catatan ini tersimpan.",
    { code: isUnknownColumnError({ code: null, message: detail }) ? "column-missing" : null, detail: detail || null },
  );
}
