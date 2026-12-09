import { supabase } from "@/integrations/supabase/client";
import { resolveTenantScope } from "@/lib/tenant-scope";

export type MaintenanceCategory =
  | "kompor_gas"
  | "freezer_kulkas"
  | "printer_tablet"
  | "listrik_air"
  | "lainnya";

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

const TABLE = "outlet_maintenance_tickets";

export async function listMaintenanceTicketsForOutlet(
  businessId: string,
  outletId: string,
): Promise<MaintenanceTicketRow[]> {
  const scope = await resolveTenantScope({ businessId, outletId });
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select("*")
    .eq("business_id", scope.businessId)
    .eq("outlet_id", scope.outletId || outletId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data || []) as MaintenanceTicketRow[];
}

export async function listMaintenanceTicketsForHq(businessId: string): Promise<MaintenanceTicketRow[]> {
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select("*")
    .eq("business_id", businessId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data || []) as MaintenanceTicketRow[];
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
