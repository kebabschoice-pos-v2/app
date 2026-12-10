import { supabase } from "@/integrations/supabase/client";
import { resolveTenantScope } from "@/lib/tenant-scope";
import { buildActiveOutletLookup } from "@/lib/owner-agenda";
import { countMessagesByTicket } from "@/services/outlet-maintenance-messages.service";

export type MaintenanceCategory =
  "kompor_gas" | "freezer_kulkas" | "printer_tablet" | "listrik_air" | "lainnya";

export type MaintenanceUrgency = "normal" | "urgent";
export type MaintenanceStatus = "reported" | "in_progress" | "resolved";

export type MaintenanceTicketRow = {
  id: string;
  business_id: string;
  outlet_id: string;
  reported_by_name: string;
  category: MaintenanceCategory;
  urgency: MaintenanceUrgency;
  title: string;
  description: string | null;
  photo_data_url: string | null;
  status: MaintenanceStatus;
  repair_cost: number;
  hq_notes: string | null;
  resolved_at: string | null;
  created_at: string;
};

/** Baris tiket + nama cabang (hasil lookup public.outlets). */
export type MaintenanceTicketWithOutlet = MaintenanceTicketRow & {
  outlet_name: string;
  /** Jumlah pesan chat tiket ini (0 bila chat belum aktif / tabel belum dibuat). */
  message_count?: number;
};

const TABLE = "outlet_maintenance_tickets";

/** id cabang → nama cabang; gagal lookup tidak boleh memblokir daftar tiket.
 *
 * Filter outlet aktif WAJIB sama dengan OutletManagement.tsx: outlet yang sudah
 * dihapus/dinonaktifkan tidak boleh muncul lagi di dropdown filter HQ.
 */
export async function fetchMaintenanceOutletLookup(
  businessId: string,
): Promise<Record<string, string>> {
  const { data, error } = await (supabase.from("outlets" as any) as any)
    .select("id,name,settings,deleted_at,is_deleted,active")
    .eq("business_id", businessId);
  if (error) return {};
  const map: Record<string, string> = {};
  for (const row of buildActiveOutletLookup((data || []) as any[])) {
    map[row.id] = row.name;
  }
  return map;
}

export function attachOutletNames(
  rows: MaintenanceTicketRow[],
  outletNames: Record<string, string>,
): MaintenanceTicketWithOutlet[] {
  return rows.map((row) => ({
    ...row,
    outlet_name:
      outletNames[row.outlet_id] ||
      (row.outlet_id ? "Cabang tidak dikenal" : "Pusat / semua cabang"),
  }));
}

async function queryTickets(
  businessId: string,
  build: (query: any) => any,
): Promise<MaintenanceTicketWithOutlet[]> {
  const scope = await resolveTenantScope({ businessId });
  const base = (supabase.from(TABLE as any) as any)
    .select("*")
    .eq("business_id", scope.businessId || businessId)
    .order("created_at", { ascending: false })
    .limit(200);
  const { data, error } = await build(base);
  if (error) throw new Error(error.message);
  const rows = (data || []) as MaintenanceTicketRow[];
  const outletNames = await fetchMaintenanceOutletLookup(scope.businessId || businessId);
  const withNames = attachOutletNames(rows, outletNames);
  // Jumlah pesan chat: satu query agregat untuk semua tiket, dan kegagalan
  // (mis. migrasi chat belum dijalankan) TIDAK boleh menggagalkan daftar.
  const counts = await countMessagesByTicket({
    businessId: scope.businessId || businessId,
    ticketIds: withNames.map((row) => row.id),
  })
    .then((res) => res.counts)
    .catch(() => ({}) as Record<string, number>);
  return withNames.map((row) => ({ ...row, message_count: counts[row.id] ?? 0 }));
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

export async function createMaintenanceTicket(input: {
  businessId: string;
  outletId: string;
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
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .insert({
      business_id: scope.businessId,
      outlet_id: scope.outletId || input.outletId,
      reported_by_name: input.reportedByName.trim(),
      category: input.category,
      urgency: input.urgency,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      photo_data_url: input.photoDataUrl ?? null,
      status: "reported",
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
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
