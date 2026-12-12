import { supabase } from "@/integrations/supabase/client";
import {
  buildRolloverOwnerTask,
  findActiveRoutineDuplicate,
  routinePeriodKey,
  type OwnerTaskRecurrence,
} from "@/lib/owner-task-recurrence";
import { mapCashVarianceShiftAlert } from "@/lib/owner-monitoring-cash";
import { buildActiveOutletLookup, type OutletLookupRow, type OwnerTaskEntryType } from "@/lib/owner-agenda";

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
  updated_at?: string | null;
  /** Kolom baru (migrasi 20261210120000). Absen = dianggap "task". */
  entry_type?: OwnerTaskEntryType | null;
  /** Kolom baru: pihak / lokasi (supplier, tempat ketemu, dst). */
  location?: string | null;
};

const TABLE = "owner_tasks";

/** Kolom yang hanya ada setelah migrasi 20261210120000 dijalankan. */
const AGENDA_COLUMNS = ["entry_type", "location"] as const;

/** Postgres: undefined column / unknown column name. */
function isMissingColumnError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("does not exist") ||
    lower.includes("unknown column") ||
    lower.includes("schema cache")
  );
}

/**
 * Insert yang tetap jalan walau migrasi agenda belum dijalankan: kalau Supabase
 * menolak kolom baru, baris dikirim ulang tanpa kolom tersebut.
 */
async function insertOwnerTaskRow(
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const first = await (supabase.from(TABLE as any) as any).insert(payload).select("*").single();
  if (!first.error) return first.data as Record<string, unknown>;
  if (!isMissingColumnError(String(first.error.message || ""))) throw new Error(first.error.message);

  const legacy = { ...payload };
  for (const col of AGENDA_COLUMNS) delete legacy[col];
  const retry = await (supabase.from(TABLE as any) as any).insert(legacy).select("*").single();
  if (retry.error) throw new Error(retry.error.message);
  console.warn("[owner-tasks] kolom agenda belum ada; jalan ulang migrasi 20261210120000.");
  return retry.data as Record<string, unknown>;
}

/** Patch yang jatuh ke payload lama bila kolom agenda belum tersedia. */
async function updateOwnerTaskRow(
  id: string,
  businessId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const run = (body: Record<string, unknown>) =>
    (supabase.from(TABLE as any) as any)
      .update(body)
      .eq("id", id)
      .eq("business_id", businessId)
      .select("*")
      .single();

  const first = await run(patch);
  if (!first.error) return (first.data ?? null) as Record<string, unknown> | null;
  if (!isMissingColumnError(String(first.error.message || ""))) throw new Error(first.error.message);

  const legacy = { ...patch };
  for (const col of AGENDA_COLUMNS) delete legacy[col];
  const retry = await run(legacy);
  if (retry.error) throw new Error(retry.error.message);
  return (retry.data ?? null) as Record<string, unknown> | null;
}

/** Kolom daftar tugas — eksplisit (tanpa `select('*')`). */
const TASK_COLUMNS = [
  "id",
  "business_id",
  "outlet_id",
  "title",
  "description",
  "priority",
  "status",
  "due_at",
  "recurrence",
  "category",
  "created_by",
  "completed_at",
  "created_at",
  "updated_at",
  "entry_type",
  "location",
].join(",");

export async function listOwnerTasks(
  businessId: string,
  options: { limit?: number } = {},
): Promise<OwnerTaskRow[]> {
  const { data, error } = await (supabase.from(TABLE as any) as any)
    .select(TASK_COLUMNS)
    .eq("business_id", businessId)
    .order("due_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    // Tidak pernah menarik seluruh riwayat tugas tanpa batas (rilis 2.0.48).
    .limit(Math.max(1, Math.min(options.limit ?? 300, 500)));
  if (error) throw new Error(error.message);
  return (data || []) as OwnerTaskRow[];
}

/**
 * Baris rutin aktif pada periode tertentu (judul + cabang + irama sama).
 *
 * Dipakai sebagai penjaga sebelum insert jadwal berikutnya: satu periode hanya
 * boleh punya SATU baris aktif. Pengulangan dilakukan pada periode, bukan pada
 * timestamp, sehingga jam yang berbeda tetap dianggap periode yang sama.
 */
async function findRoutinePeriodRow(
  businessId: string,
  seed: {
    title: string;
    outlet_id?: string | null;
    recurrence: OwnerTaskRecurrence;
    due_at?: string | null;
  },
): Promise<OwnerTaskRow | null> {
  if (!seed.due_at || seed.recurrence === "none") return null;
  const period = routinePeriodKey(seed.due_at, seed.recurrence);
  if (!period) return null;

  let query = (supabase.from(TABLE as any) as any)
    .select("*")
    .eq("business_id", businessId)
    .eq("title", seed.title)
    .eq("recurrence", seed.recurrence)
    .neq("status", "done");
  query = seed.outlet_id ? query.eq("outlet_id", seed.outlet_id) : query.is("outlet_id", null);

  const { data, error } = await query;
  if (error) return null; // penjagaan best-effort: insert tetap boleh jalan
  const rows = (data || []) as OwnerTaskRow[];
  const samePeriod = rows.filter(
    (row) => row.due_at && routinePeriodKey(row.due_at, row.recurrence) === period,
  );
  return findActiveRoutineDuplicate(samePeriod, { ...seed, business_id: businessId }) ?? null;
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
  entryType?: OwnerTaskEntryType;
  location?: string | null;
}): Promise<OwnerTaskRow> {
  const data = await insertOwnerTaskRow({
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
    entry_type: input.entryType || "task",
    location: input.location?.trim() || null,
  });
  return data as OwnerTaskRow;
}

/**
 * Kunci in-flight per task ID.
 *
 * Satu klik "Selesai" tidak boleh memicu dua request (double-tap, event ganda,
 * atau refetch yang memanggil ulang). Selama promise untuk ID yang sama masih
 * berjalan, pemanggil berikutnya menerima promise yang SAMA — bukan request baru.
 */
const statusUpdateLocks = new Map<string, Promise<OwnerTaskRow | null>>();

export async function updateOwnerTaskStatus(
  id: string,
  businessId: string,
  status: OwnerTaskStatus,
): Promise<OwnerTaskRow | null> {
  const lockKey = `${businessId}:${id}:${status}`;
  const existing = statusUpdateLocks.get(lockKey);
  if (existing) return existing;

  const run = async (): Promise<OwnerTaskRow | null> => {
    const completedAt = status === "done" ? new Date().toISOString() : null;
    const updated = await updateOwnerTaskRow(id, businessId, {
      status,
      completed_at: completedAt,
    });
    if (!updated) return null;

    if (status === "done") {
      const row = updated as OwnerTaskRow;
      // Pakai completed_at dari baris hasil update (otoritatif), bukan waktu lokal.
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
        completed_at: row.completed_at ?? completedAt!,
      });
      // TEPAT satu baris jadwal berikutnya; jika insert gagal, status "done"
      // tetap dipertahankan dan error dilaporkan agar UI bisa rollback.
      if (rollover) {
        // Anti-dobel: jangan buat baris baru bila periode tujuan sudah punya
        // tugas rutin aktif (judul + cabang + irama sama).
        const duplicate = await findRoutinePeriodRow(row.business_id, rollover);
        if (!duplicate) {
          await insertOwnerTaskRow({
            ...rollover,
            status: "todo",
            entry_type: row.entry_type ?? "task",
            location: row.location ?? null,
          });
        }
      }
    }
    return updated as OwnerTaskRow;
  };

  const promise = run().finally(() => {
    statusUpdateLocks.delete(lockKey);
  });
  statusUpdateLocks.set(lockKey, promise);
  return promise;
}

/** Ubah tanggal/jam atau isi agenda (tanpa mengubah status). */
export async function updateOwnerTaskSchedule(
  id: string,
  businessId: string,
  patch: {
    dueAt?: string | null;
    location?: string | null;
    entryType?: OwnerTaskEntryType;
    description?: string | null;
  },
): Promise<OwnerTaskRow | null> {
  const body: Record<string, unknown> = {};
  if (patch.dueAt !== undefined) body.due_at = patch.dueAt;
  if (patch.location !== undefined) body.location = patch.location?.trim() || null;
  if (patch.entryType !== undefined) body.entry_type = patch.entryType;
  if (patch.description !== undefined) body.description = patch.description;
  if (Object.keys(body).length === 0) return null;
  const updated = await updateOwnerTaskRow(id, businessId, body);
  return (updated ?? null) as OwnerTaskRow | null;
}

export async function deleteOwnerTask(id: string, businessId: string): Promise<void> {
  const { error } = await (supabase.from(TABLE as any) as any)
    .delete()
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw new Error(error.message);
}

export type OutletLookup = OutletLookupRow;

/**
 * id → nama cabang untuk dropdown/filter HQ.
 *
 * WAJIB memakai filter outlet aktif yang sama dengan OutletManagement.tsx:
 * outlet yang sudah dihapus/dinonaktifkan (archived, soft-deleted, active=false)
 * tidak boleh muncul lagi sebagai pilihan.
 *
 * Kolom yang diminta harus ada di public.outlets — meminta `deleted_at` /
 * `is_deleted` membuat SELURUH query gagal (42703) dan dropdown cabang kosong.
 */
export async function fetchOutletLookup(businessId: string): Promise<OutletLookup[]> {
  try {
    const { data, error } = await (supabase.from("outlets" as any) as any)
      .select("id,name,settings,active,is_active,status")
      .eq("business_id", businessId)
      .order("name", { ascending: true });
    if (error) {
      console.warn("[owner-tasks] lookup cabang gagal:", error.message);
      return [];
    }
    return buildActiveOutletLookup((data || []) as any[]);
  } catch (err) {
    console.warn("[owner-tasks] lookup cabang error:", err);
    return [];
  }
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
  openMaintenanceTickets: Array<{
    id: string;
    outlet_id: string;
    title: string;
    urgency: string;
    created_at?: string | null;
  }>;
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
    .select("id,outlet_id,title,urgency,created_at")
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
