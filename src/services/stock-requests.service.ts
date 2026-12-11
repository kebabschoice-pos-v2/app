import { supabase } from "@/integrations/supabase/client";
import { isTenantUuid, resolveTenantScope } from "@/lib/tenant-scope";
import { buildActiveOutletLookup, normalizeOutletKey } from "@/lib/owner-agenda";
import { resolveActiveStaffOutlet } from "@/services/outlet.service";

/**
 * Permintaan Stok Cabang (POS -> HQ).
 *
 * Sebelumnya tombol "Minta Stok ke HQ" hanya menulis localStorage tablet:
 * HQ tidak pernah melihat permintaan dan data hilang saat cache dibersihkan.
 * Sekarang setiap permintaan adalah baris public.outlet_stock_requests
 * (RLS tenant business_id), sehingga status yang dibaca cabang dan aksi yang
 * dilakukan HQ selalu menunjuk baris yang sama.
 *
 * Alur status:
 *   pending -> approved (HQ setujui + kirim) -> sent -> completed
 *   pending -> rejected (HQ tolak + alasan)
 *   pending -> cancelled (cabang batalkan)
 */

export type StockRequestStatus =
  "pending" | "approved" | "sent" | "completed" | "rejected" | "cancelled";

export const STOCK_REQUEST_STATUS_LABEL: Record<StockRequestStatus, string> = {
  pending: "Menunggu Respon HQ",
  approved: "Disetujui HQ",
  sent: "Dikirim",
  completed: "Selesai",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
};

export type StockRequestRow = {
  id: string;
  business_id: string;
  outlet_id: string;
  inventory_item_id: string | null;
  item_name: string;
  qty: number;
  unit: string;
  notes: string | null;
  urgency: "normal" | "urgent";
  status: StockRequestStatus;
  requested_by_name: string | null;
  requested_at: string;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  review_notes: string | null;
  transfer_id: string | null;
  created_at: string;
  updated_at: string;
};

export type StockRequestWithOutlet = StockRequestRow & {
  outlet_name: string;
};

const TABLE = "outlet_stock_requests";

/** Tabel belum dimigrasi (schema cache / does not exist). */
export function isStockRequestTableMissingError(message: string): boolean {
  const lower = String(message || "").toLowerCase();
  return (
    lower.includes("outlet_stock_requests") &&
    (lower.includes("schema cache") ||
      lower.includes("does not exist") ||
      lower.includes("could not find the table"))
  );
}

/**
 * Resolve UUID cabang peminta. Sama seperti tiket kerusakan: nilai kosong /
 * "all" / "default" tidak boleh pernah ditulis, jadi resolve ke sesi cabang
 * aktif lalu ke cabang aktif pertama.
 */
export async function resolveStockRequestOutletId(input: {
  businessId: string;
  outletId?: string | null;
}): Promise<string | null> {
  if (isTenantUuid(input.outletId)) return String(input.outletId).trim();

  try {
    const staff = await resolveActiveStaffOutlet();
    if (isTenantUuid(staff?.outletId)) return String(staff.outletId).trim();
  } catch (err) {
    console.warn("[stock-requests] resolveActiveStaffOutlet gagal:", err);
  }

  try {
    const { data } = await (supabase.from("outlets" as any) as any)
      .select("id,name,settings,active,is_active,status")
      .eq("business_id", input.businessId)
      .order("created_at", { ascending: true });
    const first = buildActiveOutletLookup((data || []) as any[])[0]?.id;
    if (isTenantUuid(first)) return String(first).trim();
  } catch {}

  return null;
}

async function attachOutletNames(rows: StockRequestRow[]): Promise<StockRequestWithOutlet[]> {
  const businessIds = Array.from(
    new Set(rows.map((row) => row.business_id).filter(Boolean) as string[]),
  );
  const nameMap: Record<string, string> = {};
  if (businessIds.length > 0) {
    try {
      const { data } = await (supabase.from("outlets" as any) as any)
        .select("id,name")
        .in("business_id", businessIds);
      for (const row of (data || []) as any[]) {
        if (row?.id) nameMap[normalizeOutletKey(row.id)] = String(row.name || "").trim() || "Cabang";
      }
    } catch {}
  }
  return rows.map((row) => ({
    ...row,
    outlet_name:
      nameMap[normalizeOutletKey(row.outlet_id)] ||
      (row.requested_by_name
        ? `Cabang tidak terdaftar (pelapor: ${row.requested_by_name})`
        : "Cabang tidak terdaftar"),
  }));
}

export type StockRequestSubmission = {
  item_name: string;
  qty: number;
  unit: string;
  notes?: string | null;
  urgency?: "normal" | "urgent";
};

/**
 * Kirim satu atau beberapa permintaan stok ke Supabase.
 * Bila `items` > 1 (form multi-baris), setiap baris menjadi baris tabel sendiri
 * agar HQ bisa menyetujui/menolak per bahan.
 */
export async function createStockRequests(input: {
  businessId: string;
  outletId?: string | null;
  requestedByName?: string | null;
  items: StockRequestSubmission[];
  clientRequestId?: string | null;
}): Promise<StockRequestRow[]> {
  const scope = await resolveTenantScope({
    businessId: input.businessId,
    outletId: input.outletId || null,
  });
  const businessId = scope.businessId || input.businessId;
  const outletId = await resolveStockRequestOutletId({
    businessId,
    outletId: scope.outletId || input.outletId,
  });
  if (!outletId) {
    throw new Error("Cabang aktif tidak terdeteksi. Pilih cabang di POS lalu coba lagi.");
  }

  const rows = (input.items || []).filter((item) => {
    const qty = Number(item?.qty);
    return String(item?.item_name || "").trim() && Number.isFinite(qty) && qty > 0;
  });
  if (rows.length === 0) {
    throw new Error("Pilih bahan baku dan jumlah permintaan lebih dari 0.");
  }

  const batchClientId =
    input.clientRequestId?.trim() ||
    `sr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const payload = rows.map((item, idx) => ({
    business_id: businessId,
    outlet_id: outletId,
    item_name: String(item.item_name).trim(),
    qty: Number(item.qty),
    unit: String(item.unit || "pcs").trim(),
    notes: item.notes?.trim() || null,
    urgency: item.urgency || "normal",
    status: "pending" as const,
    requested_by_name: input.requestedByName?.trim() || null,
    requested_at: new Date().toISOString(),
    client_request_id: rows.length === 1 ? batchClientId : `${batchClientId}_${idx}`,
  }));

  const { data, error } = await (supabase.from(TABLE as any) as any)
    .insert(payload)
    .select("*");
  if (error) throw new Error(error.message);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("stock-requests:updated"));
  }
  return (data || []) as StockRequestRow[];
}

/** Riwayat permintaan untuk satu cabang (POS), terbaru di atas. */
export async function listStockRequestsForOutlet(input: {
  businessId: string;
  outletId?: string | null;
  limit?: number;
}): Promise<StockRequestWithOutlet[]> {
  const outletId = await resolveStockRequestOutletId({
    businessId: input.businessId,
    outletId: input.outletId,
  });
  if (!outletId) return [];

  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select("*")
    .eq("business_id", input.businessId)
    .eq("outlet_id", outletId)
    .order("requested_at", { ascending: false })
    .limit(input.limit ?? 60);
  if (error) {
    if (!isStockRequestTableMissingError(error.message)) {
      console.warn("[stock-requests] gagal memuat riwayat:", error.message);
    }
    return [];
  }
  return attachOutletNames((data || []) as StockRequestRow[]);
}

/** Semua permintaan HQ (semua cabang) — dipakai tab "Permintaan Cabang". */
export async function listStockRequestsForHq(input: {
  businessId: string;
  status?: StockRequestStatus | "all";
  limit?: number;
}): Promise<StockRequestWithOutlet[]> {
  const scope = await resolveTenantScope({ businessId: input.businessId });
  const businessId = scope.businessId || input.businessId;
  let query = (supabase.from(TABLE as any) as any)
    .select("*")
    .eq("business_id", businessId);
  if (input.status && input.status !== "all") query = query.eq("status", input.status);
  const { data, error } = await query
    .order("requested_at", { ascending: false })
    .limit(input.limit ?? 200);
  if (error) {
    if (!isStockRequestTableMissingError(error.message)) {
      console.warn("[stock-requests] gagal memuat permintaan HQ:", error.message);
    }
    return [];
  }
  return attachOutletNames((data || []) as StockRequestRow[]);
}

/** Jumlah permintaan yang masih menunggu HQ — badge angka. */
export async function countPendingStockRequests(businessId: string): Promise<number> {
  try {
    const { count, error } = await (supabase.from(TABLE as any) as any)
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .eq("status", "pending");
    if (error) return 0;
    return Number(count) || 0;
  } catch {
    return 0;
  }
}

/** HQ menyetujui lalu mengirim permintaan; `transferId` menautkan ke stock_transfers. */
export async function approveStockRequest(input: {
  id: string;
  businessId: string;
  reviewedByName?: string | null;
  transferId?: string | null;
  status?: "approved" | "sent";
}): Promise<void> {
  const { error } = await (supabase.from(TABLE as any) as any)
    .update({
      status: input.status || "approved",
      reviewed_at: new Date().toISOString(),
      reviewed_by_name: input.reviewedByName || null,
      transfer_id: input.transferId || null,
      review_notes: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("business_id", input.businessId)
    .eq("status", "pending");
  if (error) throw new Error(error.message);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("stock-requests:updated"));
  }
}

export async function rejectStockRequest(input: {
  id: string;
  businessId: string;
  reviewNotes: string;
  reviewedByName?: string | null;
}): Promise<void> {
  const { error } = await (supabase.from(TABLE as any) as any)
    .update({
      status: "rejected",
      reviewed_at: new Date().toISOString(),
      reviewed_by_name: input.reviewedByName || null,
      review_notes: input.reviewNotes.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("business_id", input.businessId)
    .eq("status", "pending");
  if (error) throw new Error(error.message);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("stock-requests:updated"));
  }
}

export async function cancelStockRequest(input: {
  id: string;
  businessId: string;
}): Promise<void> {
  const { error } = await (supabase.from(TABLE as any) as any)
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", input.id)
    .eq("business_id", input.businessId)
    .eq("status", "pending");
  if (error) throw new Error(error.message);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("stock-requests:updated"));
  }
}

/**
 * Sinkronkan status permintaan yang sudah punya transfer: mengikuti status
 * transfer (sent / received). Dipanggil HQ setelah mengubah status transfer.
 */
export async function syncStockRequestWithTransfer(input: {
  transferId: string;
  businessId: string;
  transferStatus: string;
}): Promise<void> {
  const mapped: StockRequestStatus | null =
    input.transferStatus === "sent"
      ? "sent"
      : input.transferStatus === "received" || input.transferStatus === "completed"
        ? "completed"
        : input.transferStatus === "cancelled"
          ? "rejected"
          : null;
  if (!mapped) return;
  try {
    await (supabase.from(TABLE as any) as any)
      .update({ status: mapped, updated_at: new Date().toISOString() })
      .eq("transfer_id", input.transferId)
      .eq("business_id", input.businessId);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("stock-requests:updated"));
    }
  } catch (err) {
    console.warn("[stock-requests] sinkron status transfer gagal:", err);
  }
}
