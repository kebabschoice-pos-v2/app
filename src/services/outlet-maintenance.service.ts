import { supabase } from "@/integrations/supabase/client";
import { isTenantUuid, resolveTenantScope } from "@/lib/tenant-scope";
import { cached, invalidateCache } from "@/lib/query-cache";
import { NOTIFICATION_POLL_LIMIT } from "@/lib/egress-budget";
import {
  buildActiveOutletLookup,
  normalizeOutletKey,
  resolveOutletDisplayLabel,
} from "@/lib/owner-agenda";
import { countMessagesByTicket } from "@/services/outlet-maintenance-messages.service";
import { resolveActiveStaffOutlet } from "@/services/outlet.service";
import { buildMaintenanceTicketInsertPayload } from "@/lib/maintenance-agenda";

export type MaintenanceCategory =
  "kompor_gas" | "freezer_kulkas" | "printer_tablet" | "listrik_air" | "lainnya";

export type MaintenanceUrgency = "normal" | "urgent";
export type MaintenanceStatus = "reported" | "in_progress" | "resolved";
export type MaintenanceRequestType = "maintenance" | "purchase";

export type MaintenanceTicketRow = {
  id: string;
  business_id: string;
  outlet_id: string;
  request_type?: MaintenanceRequestType;
  quantity?: number | null;
  estimated_price?: number | null;
  reported_by_name: string;
  category: MaintenanceCategory;
  urgency: MaintenanceUrgency;
  title: string;
  description: string | null;
  /**
   * Foto bukti berupa data URL base64 (± 80-200 KB per baris).
   *
   * KOLOM INI TIDAK IKUT pada query daftar/poller (lihat `TICKET_LIST_COLUMNS`):
   * menariknya berulang kali adalah penyebab utama Egress 10 GB di Free Tier.
   * UI memuatnya sekali lewat `fetchMaintenanceTicketPhoto()` saat tiket dibuka,
   * jadi nilainya bisa `undefined` pada baris hasil daftar.
   */
  photo_data_url?: string | null;
  status: MaintenanceStatus;
  repair_cost: number;
  hq_notes: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at?: string;
};

/** Baris tiket + nama cabang (hasil lookup public.outlets). */
export type MaintenanceTicketWithOutlet = MaintenanceTicketRow & {
  outlet_name: string;
  /** Jumlah pesan chat tiket ini (0 bila chat belum aktif / tabel belum dibuat). */
  message_count?: number;
};

const TABLE = "outlet_maintenance_tickets";

/**
 * Kolom daftar tiket — SENGAJA tanpa `photo_data_url`.
 *
 * Rilis 2.0.48: egress Free Tier melampaui kuota karena daftar tiket (poller
 * 18-45 detik) membawa foto base64 tiap baris. Daftar hanya butuh metadata;
 * foto dimuat sekali saat tiket dibuka.
 */
const TICKET_LIST_COLUMNS = [
  "id",
  "business_id",
  "outlet_id",
  "request_type",
  "quantity",
  "estimated_price",
  "reported_by_name",
  "category",
  "urgency",
  "title",
  "description",
  "status",
  "repair_cost",
  "hq_notes",
  "resolved_at",
  "created_at",
  "updated_at",
].join(",");

/** Lookup nama cabang di-cache: poller memanggilnya tiap tick. */
const OUTLET_LOOKUP_TTL_MS = 5 * 60 * 1000;

/** id cabang → nama cabang; gagal lookup tidak boleh memblokir daftar tiket.
 *
 * Filter outlet aktif WAJIB sama dengan OutletManagement.tsx: outlet yang sudah
 * dihapus/dinonaktifkan tidak boleh muncul lagi di dropdown filter HQ.
 *
 * Kolom yang diminta HARUS ada di public.outlets. Meminta `deleted_at` atau
 * `is_deleted` membuat Postgres menolak SELURUH query (42703), lookup kembali
 * kosong, dan setiap tiket tampil "Cabang tidak dikenal" — bug yang membuat
 * cabang "kebab pasar jumat" hilang dari kartu tiket HQ.
 */
export async function fetchMaintenanceOutletLookup(
  businessId: string,
): Promise<Record<string, string>> {
  return cached<Record<string, string>>(
    `maintenance:outlet-lookup:${businessId}`,
    OUTLET_LOOKUP_TTL_MS,
    async () => {
      try {
        const { data, error } = await (supabase.from("outlets" as any) as any)
          .select("id,name,settings,active,is_active,status")
          .eq("business_id", businessId);
        if (error) {
          console.warn("[outlet-maintenance] lookup cabang gagal:", error.message);
          return {};
        }
        const map: Record<string, string> = {};
        for (const row of buildActiveOutletLookup((data || []) as any[])) {
          map[normalizeOutletKey(row.id)] = row.name;
        }
        return map;
      } catch (err) {
        console.warn("[outlet-maintenance] lookup cabang error:", err);
        return {};
      }
    },
    // Hasil kosong tidak di-cache: bisnis yang baru punya cabang harus langsung terlihat.
    { cacheEmpty: false },
  );
}

/**
 * Peta SEMUA cabang (termasuk yang sudah diarsipkan/nonaktif) khusus untuk
 * memberi nama tiket lama. Tiket lama tetap harus menampilkan cabang asalnya
 * walaupun cabang itu sudah dinonaktifkan — hanya dropdown filter yang dibatasi
 * ke cabang aktif.
 */
export async function fetchAllOutletNames(
  businessId: string,
): Promise<Record<string, string>> {
  return cached<Record<string, string>>(
    `maintenance:all-outlet-names:${businessId}`,
    OUTLET_LOOKUP_TTL_MS,
    async () => {
      try {
        const { data, error } = await (supabase.from("outlets" as any) as any)
          .select("id,name")
          .eq("business_id", businessId);
        if (error) return {};
        const map: Record<string, string> = {};
        for (const row of (data || []) as Array<{ id?: string; name?: string }>) {
          if (!row?.id) continue;
          map[normalizeOutletKey(row.id)] = String(row.name || "").trim() || "Cabang";
        }
        return map;
      } catch {
        return {};
      }
    },
    { cacheEmpty: false },
  );
}

export function attachOutletNames(
  rows: MaintenanceTicketRow[],
  outletNames: Record<string, string>,
  fallbackNames?: Record<string, string>,
): MaintenanceTicketWithOutlet[] {
  return rows.map((row) => {
    const key = normalizeOutletKey(row.outlet_id);
    const known = (key ? (outletNames[key] || fallbackNames?.[key]) : "") || "";
    return {
      ...row,
      outlet_name: resolveOutletDisplayLabel({
        outletId: row.outlet_id,
        outletName: known,
        reporterName: row.reported_by_name,
      }),
    };
  });
}

async function queryTickets(
  businessId: string,
  build: (query: any) => any,
): Promise<MaintenanceTicketWithOutlet[]> {
  const scope = await resolveTenantScope({ businessId });
  const scopedBusinessId = scope.businessId || businessId;
  const base = (supabase.from(TABLE as any) as any)
    .select(TICKET_LIST_COLUMNS)
    .eq("business_id", scopedBusinessId)
    .order("created_at", { ascending: false })
    .limit(200);
  const { data, error } = await build(base);
  if (error) throw new Error(error.message);
  const rows = (data || []) as MaintenanceTicketRow[];
  const [outletNames, allNames] = await Promise.all([
    fetchMaintenanceOutletLookup(scopedBusinessId),
    fetchAllOutletNames(scopedBusinessId),
  ]);
  const withNames = attachOutletNames(rows, outletNames, allNames);
  // Jumlah pesan chat: satu query agregat untuk semua tiket, dan kegagalan
  // (mis. migrasi chat belum dijalankan) TIDAK boleh menggagalkan daftar.
  const counts = await countMessagesByTicket({
    businessId: scopedBusinessId,
    ticketIds: withNames.map((row) => row.id),
  })
    .then((res) => res.counts)
    .catch(() => ({}) as Record<string, number>);
  return withNames.map((row) => ({ ...row, message_count: counts[row.id] ?? 0 }));
}

/**
 * Daftar tiket nota-poll-poller: hanya kolom yang dipakai untuk DETEKSI
 * notifikasi (bukan untuk render), tanpa foto base64, tanpa lookup cabang,
 * tanpa hitung pesan. Dipakai titik merah POS dan badge HQ.
 */
export type MaintenanceTicketProbe = {
  id: string;
  outlet_id: string;
  request_type?: MaintenanceRequestType;
  title: string;
  status: MaintenanceStatus;
  /** Hanya untuk label "Ditolak" pada pengajuan barang. */
  hq_notes: string | null;
  created_at: string;
  updated_at: string | null;
};

const TICKET_PROBE_COLUMNS = "id,outlet_id,request_type,title,status,hq_notes,created_at,updated_at";

export async function listMaintenanceTicketProbes(input: {
  businessId: string;
  outletId?: string | null;
  limit?: number;
}): Promise<MaintenanceTicketProbe[]> {
  const scope = await resolveTenantScope({
    businessId: input.businessId,
    outletId: input.outletId || null,
  });
  const businessId = scope.businessId || input.businessId;
  let query = (supabase.from(TABLE as any) as any)
    .select(TICKET_PROBE_COLUMNS)
    .eq("business_id", businessId);
  const outletId = scope.outletId || input.outletId;
  if (isTenantUuid(outletId)) query = query.eq("outlet_id", String(outletId).trim());
  const { data, error } = await query
    .order("updated_at", { ascending: false })
    .limit(Math.max(1, Math.min(input.limit ?? NOTIFICATION_POLL_LIMIT, 50)));
  if (error) throw new Error(error.message);
  return (data || []) as MaintenanceTicketProbe[];
}

/**
 * Probe untuk badge HQ: sama ringannya, ditambah nama cabang dari cache
 * (lookup `outlets` di-cache 5 menit, jadi tidak menambah query per tick).
 */
export async function listMaintenanceTicketProbesForHq(input: {
  businessId: string;
  limit?: number;
}): Promise<Array<MaintenanceTicketProbe & { outlet_name: string }>> {
  const scope = await resolveTenantScope({ businessId: input.businessId });
  const businessId = scope.businessId || input.businessId;
  const [{ data, error }, outletNames, allNames] = await Promise.all([
    (supabase.from(TABLE as any) as any)
      .select(TICKET_PROBE_COLUMNS)
      .eq("business_id", businessId)
      .order("updated_at", { ascending: false })
      .limit(Math.max(1, Math.min(input.limit ?? NOTIFICATION_POLL_LIMIT, 50))),
    fetchMaintenanceOutletLookup(businessId),
    fetchAllOutletNames(businessId),
  ]);
  if (error) throw new Error(error.message);
  const rows = (data || []) as MaintenanceTicketProbe[];
  return rows.map((row) => ({
    ...row,
    outlet_name: resolveOutletDisplayLabel({
      outletId: row.outlet_id,
      outletName: outletNames[normalizeOutletKey(row.outlet_id)] || allNames[normalizeOutletKey(row.outlet_id)],
    }),
  }));
}

/**
 * Foto bukti satu tiket (data URL base64).
 *
 * Dipanggil saat tiket benar-benar dibuka, bukan saat daftar dimuat. Hasilnya
 * di-cache per tiket supaya membuka-menutup tiket berkali-kali tidak menarik
 * base64 yang sama berulang kali.
 */
export async function fetchMaintenanceTicketPhoto(ticketId: string): Promise<string | null> {
  if (!isTenantUuid(ticketId) && !String(ticketId || "").trim()) return null;
  const key = `maintenance:photo:${ticketId}`;
  return cached<string | null>(
    key,
    10 * 60 * 1000,
    async () => {
      const { data, error } = await (supabase.from(TABLE as any) as any)
        .select("id,photo_data_url")
        .eq("id", ticketId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.photo_data_url ?? null) as string | null;
    },
    { cacheEmpty: false },
  );
}

/** Buang cache foto satu tiket (dipanggil setelah foto baru diunggah). */
export function invalidateMaintenancePhotoCache(ticketId?: string): void {
  invalidateCache(ticketId ? `maintenance:photo:${ticketId}` : "maintenance:photo:");
}

export async function listMaintenanceTicketsForOutlet(
  businessId: string,
  outletId: string,
): Promise<MaintenanceTicketWithOutlet[]> {
  const scope = await resolveTenantScope({ businessId, outletId });
  return queryTickets(scope.businessId || businessId, (query) =>
    query.eq("outlet_id", scope.outletId || outletId).limit(50),
  );
}

export async function listMaintenanceTicketsForHq(
  businessId: string,
): Promise<MaintenanceTicketWithOutlet[]> {
  return queryTickets(businessId, (query) => query.limit(100));
}

/**
 * Resolve UUID cabang yang PASTI valid untuk ditulis ke sebuah baris.
 *
 * Urutan: nilai yang diminta (bila UUID) → sesi/akun cabang aktif
 * (`resolveActiveStaffOutlet`, membaca staff_profiles → outlets.settings device
 * account → localStorage) → cabang aktif pertama milik bisnis.
 *
 * Karena `outlet_maintenance_tickets.outlet_id` NOT NULL + FK ke public.outlets,
 * menulis "" / "default" / null akan ditolak DB atau (lebih buruk) menghasilkan
 * tiket yatim yang tidak bisa dicocokkan HQ. Fungsi ini tidak pernah
 * mengembalikan nilai non-UUID.
 */
export async function resolveTicketOutletId(input: {
  businessId: string;
  outletId?: string | null;
}): Promise<string | null> {
  const requested = isTenantUuid(input.outletId) ? String(input.outletId).trim() : null;
  if (requested) return requested;

  try {
    const staff = await resolveActiveStaffOutlet();
    if (isTenantUuid(staff?.outletId)) return String(staff.outletId).trim();
  } catch (err) {
    console.warn("[outlet-maintenance] resolveActiveStaffOutlet gagal:", err);
  }

  try {
    const { data } = await (supabase.from("outlets" as any) as any)
      .select("id,name,settings,active,is_active,status")
      .eq("business_id", input.businessId)
      .order("created_at", { ascending: true });
    const active = buildActiveOutletLookup((data || []) as any[]);
    const first = active[0]?.id;
    if (isTenantUuid(first)) return String(first).trim();
  } catch {}

  return null;
}

export async function createMaintenanceTicket(input: {
  businessId: string;
  outletId: string;
  requestType?: MaintenanceRequestType;
  quantity?: number | null;
  estimatedPrice?: number | null;
  reportedByName: string;
  category: MaintenanceCategory;
  urgency: MaintenanceUrgency;
  title: string;
  description?: string;
  photoDataUrl?: string | null;
}): Promise<MaintenanceTicketRow> {
  const scope = await resolveTenantScope({
    businessId: input.businessId,
    outletId: input.outletId,
  });
  const resolvedOutletId = await resolveTicketOutletId({
    businessId: scope.businessId || input.businessId,
    outletId: scope.outletId || input.outletId,
  });
  if (!resolvedOutletId) {
    throw new Error("Cabang aktif tidak terdeteksi. Pilih cabang di POS lalu coba lagi.");
  }
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .insert(buildMaintenanceTicketInsertPayload({
      ...input,
      businessId: scope.businessId || input.businessId,
      outletId: resolvedOutletId,
    }))
    .select(TICKET_LIST_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  invalidateCache("maintenance:outlet-lookup:");
  return data as MaintenanceTicketRow;
}

export async function updateMaintenanceTicketHq(
  id: string,
  businessId: string,
  patch: {
    status?: MaintenanceStatus;
    hqNotes?: string | null;
    repairCost?: number;
  },
): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.status) {
    body.status = patch.status;
    if (patch.status === "resolved") body.resolved_at = new Date().toISOString();
  }
  if (patch.hqNotes !== undefined) body.hq_notes = patch.hqNotes;
  if (patch.repairCost !== undefined) body.repair_cost = patch.repairCost;

  const { error } = await (supabase.from(TABLE as any) as any)
    .update(body)
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw new Error(error.message);
}

export const MAINTENANCE_STATUS_LABEL: Record<MaintenanceStatus, string> = {
  reported: "Dilaporkan",
  in_progress: "Diproses",
  resolved: "Selesai",
};

export const MAINTENANCE_CATEGORY_LABEL: Record<MaintenanceCategory, string> = {
  kompor_gas: "Kompor / Gas",
  freezer_kulkas: "Freezer / Kulkas",
  printer_tablet: "Printer / Tablet",
  listrik_air: "Listrik / Air",
  lainnya: "Lainnya",
};

export function isPurchaseRequestRejected(
  ticket: Pick<MaintenanceTicketRow, "request_type" | "hq_notes">,
): boolean {
  return ticket.request_type === "purchase" && (ticket.hq_notes || "").startsWith("Ditolak:");
}

export function maintenanceRequestStatusLabel(
  ticket: Pick<MaintenanceTicketRow, "request_type" | "status" | "hq_notes">,
): string {
  if (isPurchaseRequestRejected(ticket)) return "Ditolak";
  return MAINTENANCE_STATUS_LABEL[ticket.status];
}
