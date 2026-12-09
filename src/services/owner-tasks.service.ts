import { supabase } from "@/integrations/supabase/client";
import { buildRolloverOwnerTask, type OwnerTaskRecurrence } from "@/lib/owner-task-recurrence";
import { mapCashVarianceShiftAlert } from "@/lib/owner-monitoring-cash";

export type OwnerTaskPriority = "low" | "medium" | "high";
export type OwnerTaskStatus = "todo" | "in_progress" | "done";

export type OwnerTaskRow = {
  id: string;
  business_id: string;
  outlet_id: string | null;
  title: string;
  description: string | null;
  priority: OwnerTaskPriority;
  status: OwnerTaskStatus;
  due_at: string | null;
  recurrence: OwnerTaskRecurrence;
  category: string | null;
  created_by: string | null;
  completed_at: string | null;
  created_at: string;
};

const TABLE = "owner_tasks";

export async function listOwnerTasks(businessId: string): Promise<OwnerTaskRow[]> {
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select("*")
    .eq("business_id", businessId)
    .order("due_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []) as OwnerTaskRow[];
}

export async function createOwnerTask(input: {
  businessId: string;
  outletId?: string | null;
  title: string;
  description?: string;
  priority?: OwnerTaskPriority;
  dueAt?: string | null;
  recurrence?: OwnerTaskRecurrence;
  category?: string | null;
  createdBy?: string | null;
}): Promise<OwnerTaskRow> {
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .insert({
      business_id: input.businessId,
      outlet_id: input.outletId ?? null,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      priority: input.priority || "medium",
      status: "todo",
      due_at: input.dueAt ?? null,
      recurrence: input.recurrence || "none",
      category: input.category ?? null,
      created_by: input.createdBy ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as OwnerTaskRow;
}

export async function updateOwnerTaskStatus(
  id: string,
  businessId: string,
  status: OwnerTaskStatus,
): Promise<OwnerTaskRow | null> {
  const completedAt = status === "done" ? new Date().toISOString() : null;
  const { data: updated, error } = await (supabase.from(TABLE as any) as any)
    .update({ status, completed_at: completedAt })
    .eq("id", id)
    .eq("business_id", businessId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  if (status === "done" && updated) {
    const row = updated as OwnerTaskRow;
    const rollover = buildRolloverOwnerTask({
      business_id: row.business_id,
      outlet_id: row.outlet_id,
      title: row.title,
      description: row.description,
      priority: row.priority,
      recurrence: row.recurrence,
      category: row.category,
      created_by: row.created_by,
      due_at: row.due_at,
      completed_at: completedAt!,
    });
    if (rollover) {
      await (supabase.from(TABLE as any) as any).insert({
        ...rollover,
        status: "todo",
      });
    }
  }
  return updated as OwnerTaskRow;
}

export type OwnerMonitoringSnapshot = {
  lowStock: Array<{ id: string; name: string; stock: number; minimum_stock: number; outlet_id?: string | null }>;
  cashVarianceShifts: Array<{
    id: string;
    outlet_id: string | null;
    cashier_name: string;
    variance: number;
    end_time: string | null;
  }>;
  openMaintenanceTickets: Array<{ id: string; outlet_id: string; title: string; urgency: string }>;
};

export async function fetchOwnerMonitoring(
  businessId: string,
): Promise<OwnerMonitoringSnapshot> {
  const lowStockP = ((supabase.from("inventory_items" as any) as any) as any)
    .select("id,name,stock,minimum_stock,outlet_id")
    .eq("business_id", businessId)
    .limit(200);

  const shiftsP = ((supabase.from("pos_shifts" as any) as any) as any)
    .select(
      "id,outlet_id,cashier_name,ending_cash,actual_ending_cash,expected_ending_cash,end_time,status",
    )
    .eq("business_id", businessId)
    .eq("status", "closed")
    .order("end_time", { ascending: false })
    .limit(40);

  const maintP = ((supabase.from("outlet_maintenance_tickets" as any) as any) as any)
    .select("id,outlet_id,title,urgency")
    .eq("business_id", businessId)
    .in("status", ["reported", "in_progress"])
    .order("created_at", { ascending: false })
    .limit(30);

  const [lowRes, shiftRes, maintRes] = await Promise.all([lowStockP, shiftsP, maintP]);

  const lowStock = ((lowRes.data || []) as any[]).filter(
    (r) => Number(r.stock) < Number(r.minimum_stock),
  );

  const cashVarianceShifts = ((shiftRes.data || []) as any[])
    .map((s) => mapCashVarianceShiftAlert(s))
    .filter(Boolean) as OwnerMonitoringSnapshot["cashVarianceShifts"];

  return {
    lowStock,
    cashVarianceShifts,
    openMaintenanceTickets: (maintRes.data || []) as OwnerMonitoringSnapshot["openMaintenanceTickets"],
  };
}
