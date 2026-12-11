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

export type MaintenanceRequestType = "maintenance" | "purchase";

export function filterMaintenanceRequests<T extends { request_type?: string | null }>(
  rows: T[],
  requestType: MaintenanceRequestType,
): T[] {
  return rows.filter((row) => (row.request_type ?? "maintenance") === requestType);
}

export function buildMaintenanceTicketInsertPayload(input: {
  businessId: string;
  outletId: string;
  requestType?: MaintenanceRequestType;
  quantity?: number | null;
  estimatedPrice?: number | null;
  reportedByName: string;
  category: string;
  urgency: string;
  title: string;
  description?: string;
  photoDataUrl?: string | null;
}) {
  return {
    business_id: input.businessId,
    outlet_id: input.outletId,
    request_type: input.requestType ?? "maintenance",
    quantity: input.quantity ?? null,
    estimated_price: input.estimatedPrice ?? null,
    reported_by_name: input.reportedByName.trim(),
    category: input.category,
    urgency: input.urgency,
    title: input.title.trim(),
    description: input.description?.trim() || null,
    photo_data_url: input.photoDataUrl ?? null,
    status: "reported",
  };
}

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

export const MAINTENANCE_CATEGORIES = [
  "printer_tablet",
  "kompor_gas",
  "freezer_kulkas",
  "listrik_air",
  "lainnya",
] as const;

export type MaintenanceCategoryFilter = "all" | (typeof MAINTENANCE_CATEGORIES)[number];

export type MaintenanceFilterOptions = {
  outletId?: string | "all";
  status?: MaintenanceFilterStatus;
  category?: MaintenanceCategoryFilter;
  urgentOnly?: boolean;
};

/** Filter client-side setelah query; tidak pernah mengubah data. */
export function filterMaintenanceTickets<
  T extends MaintenanceSummaryInput & { outlet_id?: string | null; category?: string | null },
>(rows: T[], options: MaintenanceFilterOptions = {}): T[] {
  const outletId = options.outletId ?? "all";
  const status = options.status ?? "all";
  const category = options.category ?? "all";
  return rows.filter((row) => {
    if (outletId !== "all" && row.outlet_id !== outletId) return false;
    if (status !== "all" && row.status !== status) return false;
    if (category !== "all" && row.category !== category) return false;
    if (options.urgentOnly && row.urgency !== "urgent") return false;
    return true;
  });
}

/** "Dilaporkan → Diproses → Selesai" dengan tahap aktif ditandai. */
export const MAINTENANCE_PROGRESS_STEPS = ["reported", "in_progress", "resolved"] as const;

export function maintenanceProgressIndex(status: string): number {
  return MAINTENANCE_PROGRESS_STEPS.findIndex((step) => step === status);
}

export function isMaintenanceStepComplete(status: string, stepIndex: number): boolean {
  const activeIndex = maintenanceProgressIndex(status);
  return stepIndex < activeIndex || (status === "resolved" && stepIndex < MAINTENANCE_PROGRESS_STEPS.length);
}

export type MaintenanceStatusCounts = {
  reported: number;
  in_progress: number;
  resolved: number;
  all: number;
};

/**
 * Angka badge tab status ala Shopee. Dihitung dari baris yang SUDAH melewati
 * filter cabang/kategori (bukan filter status), supaya badge selalu cocok
 * dengan isi daftar yang muncul saat tab-nya dibuka.
 */
export function countMaintenanceByStatus(
  rows: Array<{ status?: string | null }>,
): MaintenanceStatusCounts {
  const counts: MaintenanceStatusCounts = { reported: 0, in_progress: 0, resolved: 0, all: 0 };
  for (const row of rows) {
    counts.all += 1;
    if (row.status === "reported") counts.reported += 1;
    else if (row.status === "in_progress") counts.in_progress += 1;
    else if (row.status === "resolved") counts.resolved += 1;
  }
  return counts;
}

/** Tahap berikutnya pada tracker (null bila sudah selesai). */
export function nextMaintenanceStatus(status: string): "in_progress" | "resolved" | null {
  if (status === "reported") return "in_progress";
  if (status === "in_progress") return "resolved";
  return null;
}

/** Tahap sebelumnya pada tracker (null bila masih di tahap pertama). */
export function previousMaintenanceStatus(status: string): "reported" | "in_progress" | null {
  if (status === "resolved") return "in_progress";
  if (status === "in_progress") return "reported";
  return null;
}
