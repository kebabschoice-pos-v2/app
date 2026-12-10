/**
 * Helper murni untuk halaman Perbaikan Outlet (HQ) — grouping, filter, ringkasan.
 *
 * Tanpa import apa pun supaya bisa diuji langsung oleh tests integrasi
 * (scripts/test-integration.mjs mentranspile per file tanpa module resolver).
 * Offset WIB disamakan dengan src/lib/indonesia-date.ts (ada test regresinya).
 */

export const MAINTENANCE_WIB_OFFSET_MINUTES = 7 * 60;
const WIB_OFFSET_MS = MAINTENANCE_WIB_OFFSET_MINUTES * 60 * 1000;

export type MaintenanceFilterStatus = "all" | "reported" | "in_progress" | "resolved";

export type MaintenanceSummaryInput = {
  status: string;
  urgency: string;
  repair_cost?: number | string | null;
  created_at?: string | null;
  resolved_at?: string | null;
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** "YYYY-MM" WIB dari sebuah instant. */
export function toWibMonthKey(input?: Date | string | number | null): string {
  const ms =
    input === null || input === undefined || input === ""
      ? Date.now()
      : (input instanceof Date ? input : new Date(input as string | number)).getTime();
  const safe = Number.isFinite(ms) ? ms : Date.now();
  const shifted = new Date(safe + WIB_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}`;
}

/** Tanggal kerja sebuah tiket: tanggal selesai bila sudah resolved, selain itu tanggal laporan. */
export function ticketEffectiveDate(row: MaintenanceSummaryInput): string | null {
  if (row.status === "resolved" && row.resolved_at) return row.resolved_at;
  return row.created_at ?? null;
}

export type MaintenanceSummary = {
  open: number;
  urgent: number;
  resolved: number;
  monthlyRepairCost: number;
};

/**
 * Ringkasan angka di atas halaman HQ:
 *  - open           : tiket belum selesai (reported / in_progress)
 *  - urgent         : tiket urgent yang belum selesai
 *  - resolved       : tiket selesai
 *  - monthlyRepairCost : total repair_cost tiket yang tanggal kerjanya di bulan `monthKey` WIB
 */
export function summarizeMaintenanceTickets(
  rows: MaintenanceSummaryInput[],
  monthKey: string = toWibMonthKey(),
): MaintenanceSummary {
  let open = 0;
  let urgent = 0;
  let resolved = 0;
  let monthlyRepairCost = 0;

  for (const row of rows) {
    const isOpen = row.status !== "resolved";
    if (isOpen) {
      open += 1;
      if (row.urgency === "urgent") urgent += 1;
    } else {
      resolved += 1;
    }
    const effective = ticketEffectiveDate(row);
    if (effective && toWibMonthKey(effective) === monthKey) {
      const cost = Number(row.repair_cost ?? 0);
      if (Number.isFinite(cost) && cost > 0) monthlyRepairCost += cost;
    }
  }

  return { open, urgent, resolved, monthlyRepairCost };
}

export type MaintenanceFilterOptions = {
  outletId?: string | "all";
  status?: MaintenanceFilterStatus;
  urgentOnly?: boolean;
};

/** Filter client-side setelah query; tidak pernah mengubah data. */
export function filterMaintenanceTickets<
  T extends MaintenanceSummaryInput & { outlet_id?: string | null },
>(rows: T[], options: MaintenanceFilterOptions = {}): T[] {
  const outletId = options.outletId ?? "all";
  const status = options.status ?? "all";
  return rows.filter((row) => {
    if (outletId !== "all" && row.outlet_id !== outletId) return false;
    if (status !== "all" && row.status !== status) return false;
    if (options.urgentOnly && row.urgency !== "urgent") return false;
    return true;
  });
}

/** "Dilaporkan → Diproses → Selesai" dengan tahap aktif ditandai. */
export const MAINTENANCE_PROGRESS_STEPS = ["reported", "in_progress", "resolved"] as const;

export function maintenanceProgressIndex(status: string): number {
  return MAINTENANCE_PROGRESS_STEPS.findIndex((step) => step === status);
}
