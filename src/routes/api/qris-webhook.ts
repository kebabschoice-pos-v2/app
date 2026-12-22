import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isUnknownColumnError } from "@/lib/qris-schema";

/**
 * Validate the webhook callback token against QRIS_WEBHOOK_SECRET.
 * The secret is mandatory: there is no local/test fallback and no hardcoded default.
 */
function getWebhookSecret(): string | null {
  try {
    const secret = String(process.env.QRIS_WEBHOOK_SECRET || "").trim();
    return secret ? secret : null;
  } catch {
    return null;
  }
}

/** Constant-time string comparison to avoid leaking the secret through timing. */
function secureCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function extractCallbackToken(request: Request): string {
  const headerToken =
    request.headers.get("x-callback-token") ||
    request.headers.get("x-webhook-token") ||
    request.headers.get("x-signature") ||
    "";
  if (headerToken.trim()) return headerToken.trim();
  return (request.headers.get("authorization") || "")
    .replace(/^Bearer\s+/i, "")
    .trim();
}

function parseAmount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const normalized = value.replace(/[^0-9.-]/g, "");
    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

interface StoredQrisTransaction {
  external_reference_id: string;
  business_id: string | null;
  order_number: string | null;
  amount: number | null;
  status: string | null;
  payment_time?: string | null;
  settlement_reference?: string | null;
}

async function loadQrisTransaction(params: {
  referenceId?: string;
  orderNumber?: string;
}): Promise<StoredQrisTransaction | null> {
  try {
    // `payment_time` / `settlement_reference` are alignment columns: select a
    // production-safe set first and normalise `paid_at` into `payment_time`.
    let query = (supabaseAdmin.from("qris_transactions" as any) as any).select(
      "external_reference_id, business_id, order_number, amount, status, paid_at",
    );
    if (params.referenceId) {
      query = query.eq("external_reference_id", params.referenceId);
    } else if (params.orderNumber) {
      query = query
        .eq("order_number", params.orderNumber)
        .eq("status", "PENDING")
        .order("created_at", { ascending: false })
        .limit(1);
    } else {
      return null;
    }
    const { data, error } = await query.maybeSingle();
    if (error) {
      console.warn("[Webhook] Gagal membaca qris_transactions:", error.message);
      return null;
    }
    if (!data) return null;
    const row = data as any;
    return {
      ...row,
      payment_time: row.payment_time ?? row.paid_at ?? null,
      settlement_reference: row.settlement_reference ?? null,
    } as StoredQrisTransaction;
  } catch (err) {
    console.warn("[Webhook] Error membaca qris_transactions:", err);
    return null;
  }
}

interface SalesOrderReconcileResult {
  ok: boolean;
  error?: string;
}

/**
 * Tandai sales order terkait transaksi QRIS sebagai lunas (`paid`).
 * Idempoten: order yang sudah `paid` dianggap sukses. Order yang sudah
 * dibatalkan/refund TIDAK boleh ditimpa menjadi paid — itu anomali yang
 * harus dilaporkan (webhook gagal + dicatat), bukan disembunyikan.
 */
async function reconcileSalesOrderPaid(
  orderNumber: string,
  businessId: string,
  paidAt: string,
): Promise<SalesOrderReconcileResult> {
  try {
    const { data: orderRow, error: readErr } = await supabaseAdmin
      .from("sales_orders")
      .select("id, status")
      .eq("order_number", orderNumber)
      .eq("business_id", businessId)
      .maybeSingle();

    if (readErr) {
      return { ok: false, error: `Gagal membaca sales_orders: ${readErr.message}` };
    }
    if (!orderRow) {
      return {
        ok: false,
        error: `Sales order ${orderNumber} tidak ditemukan di bisnis transaksi QRIS`,
      };
    }

    const row = orderRow as any;
    const currentStatus = String(row.status || "").toLowerCase();
    if (currentStatus === "paid") {
      return { ok: true };
    }
    if (["refunded", "cancelled", "void"].includes(currentStatus)) {
      return {
        ok: false,
        error: `Sales order ${orderNumber} berstatus ${currentStatus.toUpperCase()}; pembayaran QRIS tidak boleh menandainya lunas`,
      };
    }

    // CAS: hanya ubah bila status belum berubah sejak dibaca.
    let updateQuery = supabaseAdmin
      .from("sales_orders")
      .update({ status: "paid", paid_at: paidAt, updated_at: paidAt } as any)
      .eq("id", row.id)
      .eq("business_id", businessId);
    if (row.status !== null && row.status !== undefined) {
      updateQuery = updateQuery.eq("status", row.status);
    }

    const { error: updErr } = await updateQuery;
    if (updErr) {
      return { ok: false, error: `Gagal update sales_orders: ${updErr.message}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export const Route = createFileRoute("/api/qris-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const webhookSecret = getWebhookSecret();
          if (!webhookSecret) {
            console.error(
              "[API QRIS Webhook] QRIS_WEBHOOK_SECRET belum dikonfigurasi; webhook ditolak.",
            );
            return Response.json(
              { error: "Webhook QRIS belum dikonfigurasi di server" },
              { status: 503 },
            );
          }

          const bodyText = await request.text();
          let body: any = {};
          try {
            body = JSON.parse(bodyText);
          } catch {
            return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
          }

          // 1. Signature / Token Validation — the callback token MUST equal the env secret.
          const callbackToken = extractCallbackToken(request);
          if (!callbackToken || !secureCompare(callbackToken, webhookSecret)) {
            return Response.json(
              { error: "Unauthorized: Invalid webhook signature or callback token" },
              { status: 401 },
            );
          }

          // Extract standard payment gateway payload parameters
          const externalReferenceId =
            body.external_reference_id ||
            body.reference_id ||
            body.external_id ||
            body.order_id;
          const orderNumber = body.order_number || body.bill_no;
          const settlementStatus = (
            body.status ||
            body.transaction_status ||
            "PAID"
          ).toUpperCase();
          const settlementReference =
            body.settlement_reference ||
            body.payment_id ||
            body.transaction_id ||
            `SETTLE-${Date.now()}`;
          const claimedAmount = parseAmount(
            body.amount ??
              body.total_amount ??
              body.gross_amount ??
              body.transaction_amount ??
              body.nominal ??
              body.bill_total,
          );

          if (!externalReferenceId && !orderNumber) {
            return Response.json(
              {
                error:
                  "Field external_reference_id atau order_number wajib disertakan",
              },
              { status: 400 },
            );
          }

          const isSettlement = ["PAID", "SETTLED", "SUCCESS", "CAPTURE"].includes(
            settlementStatus,
          );

          const transaction = await loadQrisTransaction({
            referenceId: externalReferenceId ? String(externalReferenceId).trim() : undefined,
            orderNumber: orderNumber ? String(orderNumber).trim() : undefined,
          });

          if (!transaction) {
            return Response.json(
              { error: "Transaksi QRIS tidak ditemukan" },
              { status: 404 },
            );
          }

          const targetRef = transaction.external_reference_id;

          // 2. Idempotency Check: Verify if transaction was already marked as PAID
          if (transaction.status === "PAID") {
            // Rekonsiliasi saat webhook ulang: QRIS sudah PAID, tetapi bila
            // sebelumnya sales_orders gagal diperbarui, ulangi sinkronisasi
            // agar order POS benar-benar lunas sebelum menyatakan selesai.
            const linkedOrderNumber = orderNumber || transaction.order_number;
            if (linkedOrderNumber && transaction.business_id) {
              const reconciliation = await reconcileSalesOrderPaid(
                String(linkedOrderNumber).trim(),
                transaction.business_id,
                transaction.payment_time || new Date().toISOString(),
              );
              if (!reconciliation.ok) {
                console.error(
                  "[Webhook] Rekonsiliasi (idempotent) sales_orders gagal:",
                  reconciliation.error,
                );
                return Response.json(
                  {
                    error:
                      "Transaksi QRIS sudah PAID tetapi status sales_orders belum tersinkron ke POS. Webhook akan dicoba ulang.",
                    detail: reconciliation.error,
                    status: "PAID",
                    external_reference_id: targetRef,
                  },
                  { status: 500 },
                );
              }
            }
            return Response.json({
              success: true,
              message: "Transaction already settled (idempotent)",
              status: "PAID",
              external_reference_id: targetRef,
              payment_time: transaction.payment_time,
              settlement_reference: transaction.settlement_reference,
            });
          }

          if (!isSettlement) {
            return Response.json({
              success: true,
              message: `Webhook received with non-settlement status: ${settlementStatus}`,
              status: settlementStatus,
            });
          }

          // 3. Amount verification — the settled nominal must match the stored transaction.
          if (claimedAmount === null) {
            return Response.json(
              { error: "Field amount wajib disertakan untuk verifikasi pembayaran" },
              { status: 400 },
            );
          }

          const storedAmount = parseAmount(transaction.amount);
          if (
            storedAmount === null ||
            Math.round(storedAmount) !== Math.round(claimedAmount)
          ) {
            return Response.json(
              { error: "Nominal pembayaran tidak cocok dengan transaksi QRIS" },
              { status: 409 },
            );
          }

          // 4. Process Settlement. Production historically lacked
          // `payment_time` / `settlement_reference` (they live only in repo
          // migrations); a strict update silently failed and the row stayed
          // PENDING. Always write `paid_at`, then the alignment columns when
          // the server accepts them.
          const paidAt = new Date().toISOString();

          const fullUpdate: Record<string, unknown> = {
            status: "PAID",
            paid_at: paidAt,
            payment_time: paidAt,
            settlement_reference: settlementReference,
            updated_at: paidAt,
          };
          const coreUpdate: Record<string, unknown> = {
            status: "PAID",
            paid_at: paidAt,
            updated_at: paidAt,
          };

          let { error: qrisUpdateErr } = await (supabaseAdmin.from(
            "qris_transactions" as any,
          ) as any)
            .update(fullUpdate)
            .eq("external_reference_id", targetRef);

          if (qrisUpdateErr && isUnknownColumnError(qrisUpdateErr)) {
            const retry = await (supabaseAdmin.from(
              "qris_transactions" as any,
            ) as any)
              .update(coreUpdate)
              .eq("external_reference_id", targetRef);
            qrisUpdateErr = retry.error;
          }

          if (qrisUpdateErr) {
            console.error("[Webhook] Gagal menandai QRIS PAID:", qrisUpdateErr.message);
            return Response.json(
              {
                error:
                  "Pembayaran diterima tetapi status QRIS gagal disimpan. Periksa log server; jangan ulangi webhook sebelum diverifikasi.",
                detail: qrisUpdateErr.message,
              },
              { status: 500 },
            );
          }

          // Also ensure the owning sales order is updated — scoped to the QRIS business.
          // sales_orders wajib lunas agar transaksi tidak dianggap selesai setengah jalan:
          // bila gagal, balas 500 supaya gateway mengulang (jalur idempotent di atas
          // akan merekonsiliasi ulang sales_orders).
          const linkedOrderNumber = orderNumber || transaction.order_number;
          if (linkedOrderNumber && transaction.business_id) {
            const reconciliation = await reconcileSalesOrderPaid(
              String(linkedOrderNumber).trim(),
              transaction.business_id,
              paidAt,
            );
            if (!reconciliation.ok) {
              console.error(
                "[Webhook] QRIS PAID tetapi rekonsiliasi sales_orders gagal:",
                reconciliation.error,
              );
              return Response.json(
                {
                  error:
                    "Pembayaran QRIS tercatat PAID, tetapi status sales_orders gagal disinkronkan ke POS. Webhook akan dicoba ulang.",
                  detail: reconciliation.error,
                  status: "PAID",
                  external_reference_id: targetRef,
                  payment_time: paidAt,
                },
                { status: 500 },
              );
            }
          }

          return Response.json({
            success: true,
            message: "Payment settled successfully via webhook",
            status: "PAID",
            external_reference_id: targetRef,
            settlement_reference: settlementReference,
            payment_time: paidAt,
          });
        } catch (error: any) {
          console.error("[API QRIS Webhook] Error:", error);
          return Response.json(
            { error: error.message || "Failed to process QRIS webhook" },
            { status: 500 },
          );
        }
      },
    },
  },
});
