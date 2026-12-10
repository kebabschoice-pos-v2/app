/**
 * Helper murni chat tiket kerusakan (Outlet <-> HQ/Owner).
 *
 * Tanpa import apa pun supaya bisa diuji langsung oleh tests integrasi
 * (scripts/test-integration.mjs mentranspile per file tanpa module resolver).
 */

export type MaintenanceChatRole = "outlet" | "hq";

export type MaintenanceChatRowLike = {
  id: string;
  ticket_id: string;
  sender_role: MaintenanceChatRole;
  sender_name: string;
  message: string;
  photo_data_url: string | null;
  created_at: string;
};

export type MaintenanceChatPending = MaintenanceChatRowLike & { pending?: boolean };

export const MAINTENANCE_CHAT_UNAVAILABLE_TEXT =
  "Chat tiket belum aktif. Jalankan migrasi 20261210130000_outlet_maintenance_messages.sql di Supabase SQL Editor.";

/**
 * Deteksi tabel chat belum dibuat / belum terlihat PostgREST.
 * - 42P01    : Postgres undefined_table
 * - PGRST205 : tabel tidak ada di schema cache PostgREST
 * - PGRST202 : fungsi/RPC tidak ditemukan
 */
export function isMaintenanceChatMissingTableError(error: unknown): boolean {
  if (!error) return false;
  const err = error as { code?: string; message?: string; details?: string };
  const code = String(err.code || "");
  if (code === "42P01" || code === "PGRST205" || code === "PGRST202") return true;
  const text = `${err.message || ""} ${err.details || ""}`.toLowerCase();
  return (
    text.includes("outlet_maintenance_messages") &&
    (text.includes("does not exist") ||
      text.includes("could not find the table") ||
      text.includes("schema cache") ||
      text.includes("relation"))
  );
}

/** Payload insert: trim, role divalidasi, foto kosong jadi null. */
export function buildMessageInsertPayload(input: {
  ticketId: string;
  senderRole: MaintenanceChatRole;
  senderName: string;
  message: string;
  photoDataUrl?: string | null;
}): {
  ticket_id: string;
  sender_role: MaintenanceChatRole;
  sender_name: string;
  message: string;
  photo_data_url: string | null;
} {
  return {
    ticket_id: (input.ticketId || "").trim(),
    sender_role: input.senderRole === "hq" ? "hq" : "outlet",
    sender_name:
      (input.senderName || "").trim() || (input.senderRole === "hq" ? "HQ / Owner" : "Outlet"),
    message: (input.message || "").trim(),
    photo_data_url: input.photoDataUrl?.trim() ? input.photoDataUrl.trim() : null,
  };
}

/** Hitung pesan per tiket dari baris minimal `{ ticket_id }`. */
export function tallyMessagesByTicket(
  rows: Array<{ ticket_id?: string | null }>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const id = row?.ticket_id ? String(row.ticket_id) : "";
    if (!id) continue;
    counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}

/**
 * Gabungkan baris server dengan pesan optimistis. Pesan optimistis dibuang
 * begitu baris server dengan id yang sama muncul (tidak ada duplikat bubble).
 */
export function mergeOptimisticMessages<S extends { id?: string }, P extends { id?: string }>(
  serverRows: S[],
  pendingRows: P[],
): Array<S | P> {
  const realIds = new Set(serverRows.map((row) => row.id).filter(Boolean) as string[]);
  return [...serverRows, ...pendingRows.filter((row) => !row.id || !realIds.has(row.id))];
}

/** Pesan kosong (tanpa teks & tanpa foto) tidak boleh dikirim. */
export function isValidChatDraft(draft: {
  message?: string | null;
  photoDataUrl?: string | null;
}): boolean {
  return Boolean(draft.message?.trim()) || Boolean(draft.photoDataUrl?.trim());
}
