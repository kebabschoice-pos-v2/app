import { supabase } from "@/integrations/supabase/client";
import { resolveTenantScope } from "@/lib/tenant-scope";
import {
  MAINTENANCE_CHAT_UNAVAILABLE_TEXT,
  buildMessageInsertPayload,
  isMaintenanceChatMissingTableError,
  mergeOptimisticMessages,
  tallyMessagesByTicket,
} from "@/lib/maintenance-chat";

/**
 * Chat 2 arah per tiket kerusakan (Outlet <-> HQ/Owner).
 *
 * Tabel `public.outlet_maintenance_messages` dibuat lewat migrasi SQL manual,
 * jadi bisa belum ada di project Supabase. Karena itu:
 *   - pembacaan TIDAK melempar saat tabel hilang: hasil kosong + `available:false`
 *   - pengiriman melempar MaintenanceMessagesUnavailableError supaya UI bisa
 *     memberi tahu kasir/owner tanpa memutus alur tiket.
 * Semua query tenant diambil dari resolveTenantScope (server tetap penentu akhir
 * lewat RLS user_has_tenant_access).
 */

export type MaintenanceMessageSenderRole = "outlet" | "hq";

export type MaintenanceMessageRow = {
  id: string;
  ticket_id: string;
  business_id: string;
  sender_role: MaintenanceMessageSenderRole;
  sender_name: string;
  message: string;
  photo_data_url: string | null;
  created_at: string;
};

export type MaintenanceMessageInput = {
  id?: string;
  ticket_id: string;
  business_id?: string;
  sender_role: MaintenanceMessageSenderRole;
  sender_name: string;
  message: string;
  photo_data_url?: string | null;
  created_at?: string;
  pending?: boolean;
};

const TABLE = "outlet_maintenance_messages";
const MAX_MESSAGES_PER_TICKET = 200;

/**
 * Kolom pesan chat.
 *
 * `photo_data_url` IKUT di sini karena chat hanya dimuat sekali saat tiket
 * dibuka (tidak di-polling), jadi biayanya wajar dan foto lampiran tetap
 * tampil. Query daftar/badge memakai `MESSAGE_META_COLUMNS` yang tanpa foto.
 */
const MESSAGE_COLUMNS =
  "id,ticket_id,business_id,sender_role,sender_name,message,photo_data_url,created_at";
const MESSAGE_META_COLUMNS = "ticket_id,sender_role,created_at";

export { MAINTENANCE_CHAT_UNAVAILABLE_TEXT, isMaintenanceChatMissingTableError };

export class MaintenanceMessagesUnavailableError extends Error {
  constructor(message = MAINTENANCE_CHAT_UNAVAILABLE_TEXT) {
    super(message);
    this.name = "MaintenanceMessagesUnavailableError";
  }
}

/** Riwayat chat satu tiket, terlama -> terbaru. */
export async function listMessages(input: {
  businessId: string;
  ticketId: string;
  limit?: number;
}): Promise<{ rows: MaintenanceMessageRow[]; available: boolean }> {
  if (!isUsableId(input.businessId) || !isUsableId(input.ticketId)) {
    return { rows: [], available: true };
  }
  const scope = await resolveTenantScope({ businessId: input.businessId });
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select(MESSAGE_COLUMNS)
    .eq("business_id", scope.businessId || input.businessId)
    .eq("ticket_id", input.ticketId)
    .order("created_at", { ascending: true })
    .limit(input.limit ?? MAX_MESSAGES_PER_TICKET);

  if (error) {
    if (isMaintenanceChatMissingTableError(error)) return { rows: [], available: false };
    throw new Error(error.message);
  }
  return {
    rows: ((data || []) as MaintenanceMessageRow[]).map(normalizeMessageRow),
    available: true,
  };
}

/** Kirim pesan baru; jam & urutan diisi server. */
export async function sendMessage(input: {
  businessId: string;
  ticketId: string;
  senderRole: MaintenanceMessageSenderRole;
  senderName: string;
  message: string;
  photoDataUrl?: string | null;
}): Promise<MaintenanceMessageRow> {
  const body = buildMessageInsertPayload(input);
  if (!isUsableId(body.ticket_id)) throw new Error("Tiket tidak valid");
  if (!body.message && !body.photo_data_url) {
    throw new Error("Pesan atau foto wajib diisi");
  }

  const scope = await resolveTenantScope({ businessId: input.businessId });
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .insert({ ...body, business_id: scope.businessId || input.businessId })
    .select("*")
    .single();

  if (error) {
    if (isMaintenanceChatMissingTableError(error)) throw new MaintenanceMessagesUnavailableError();
    throw new Error(error.message || "Gagal mengirim pesan");
  }
  return normalizeMessageRow(data as MaintenanceMessageRow);
}

/**
 * Jumlah pesan per tiket untuk daftar HQ/POS. Hanya kolom `ticket_id` yang
 * diambil supaya data URL foto tidak ikut turun (hemat kuota Free Tier).
 */
export async function countMessagesByTicket(input: {
  businessId: string;
  ticketIds: string[];
}): Promise<{ counts: Record<string, number>; available: boolean }> {
  const ticketIds = Array.from(new Set(input.ticketIds.filter(isUsableId)));
  if (!isUsableId(input.businessId) || ticketIds.length === 0) {
    return { counts: {}, available: true };
  }
  const scope = await resolveTenantScope({ businessId: input.businessId });
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select("ticket_id")
    .eq("business_id", scope.businessId || input.businessId)
    .in("ticket_id", ticketIds)
    .limit(1000);

  if (error) {
    if (isMaintenanceChatMissingTableError(error)) return { counts: {}, available: false };
    throw new Error(error.message);
  }
  return {
    counts: tallyMessagesByTicket((data || []) as Array<{ ticket_id: string }>),
    available: true,
  };
}

/** Waktu pesan terbaru dari HQ per tiket, tanpa mengambil isi pesan/foto. */
export async function listLatestHqMessageTimes(input: {
  businessId: string;
  ticketIds: string[];
}): Promise<{ latestByTicket: Record<string, string>; available: boolean }> {
  const ticketIds = Array.from(new Set(input.ticketIds.filter(isUsableId)));
  if (!isUsableId(input.businessId) || ticketIds.length === 0) {
    return { latestByTicket: {}, available: true };
  }
  const scope = await resolveTenantScope({ businessId: input.businessId });
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select(MESSAGE_META_COLUMNS)
    .eq("business_id", scope.businessId || input.businessId)
    .in("ticket_id", ticketIds)
    .eq("sender_role", "hq")
    .order("created_at", { ascending: false })
    .limit(1000);

  if (error) {
    if (isMaintenanceChatMissingTableError(error)) return { latestByTicket: {}, available: false };
    throw new Error(error.message);
  }
  const latestByTicket: Record<string, string> = {};
  for (const row of (data || []) as Array<{ ticket_id: string; created_at: string }>) {
    if (row.ticket_id && row.created_at && !latestByTicket[row.ticket_id]) {
      latestByTicket[row.ticket_id] = row.created_at;
    }
  }
  return { latestByTicket, available: true };
}

export async function listLatestOutletMessageTimes(input: {
  businessId: string;
  ticketIds: string[];
}): Promise<{ latestByTicket: Record<string, string>; available: boolean }> {
  const ticketIds = Array.from(new Set(input.ticketIds.filter(isUsableId)));
  if (!isUsableId(input.businessId) || ticketIds.length === 0) {
    return { latestByTicket: {}, available: true };
  }
  const scope = await resolveTenantScope({ businessId: input.businessId });
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select(MESSAGE_META_COLUMNS)
    .eq("business_id", scope.businessId || input.businessId)
    .in("ticket_id", ticketIds)
    .eq("sender_role", "outlet")
    .order("created_at", { ascending: false })
    .limit(1000);

  if (error) {
    if (isMaintenanceChatMissingTableError(error)) return { latestByTicket: {}, available: false };
    throw new Error(error.message);
  }
  const latestByTicket: Record<string, string> = {};
  for (const row of (data || []) as Array<{ ticket_id: string; created_at: string }>) {
    if (row.ticket_id && row.created_at && !latestByTicket[row.ticket_id]) {
      latestByTicket[row.ticket_id] = row.created_at;
    }
  }
  return { latestByTicket, available: true };
}

export { buildMessageInsertPayload, mergeOptimisticMessages, tallyMessagesByTicket };

function normalizeMessageRow(row: MaintenanceMessageRow): MaintenanceMessageRow {
  return {
    ...row,
    sender_role: row.sender_role === "hq" ? "hq" : "outlet",
    message: row.message ?? "",
    photo_data_url: row.photo_data_url ?? null,
  };
}

function isUsableId(value?: string | null): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
