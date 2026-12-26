import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import type { Json } from "@/integrations/supabase/types";
import {
  buildOperationalSettingsPatch,
  cacheOutletOperationalMap,
  parseOjolCommissionConfig,
  parseOutletMode,
  parseOutletOperationalConfig,
  type OjolCommissionConfig,
  type OrderTypesConfig,
  type OutletMode,
  type OutletOperationalConfig,
} from "@/lib/outlet-operational-config";
import { parseOrderTypesConfig } from "@/lib/order-types-config";
import { withAsyncTimeout } from "@/lib/async-timeout";
import { cached, invalidateCache, SESSION_CACHE_TTL_MS } from "@/lib/query-cache";
import { getStaffList, isOutletDeviceAccount } from "./staff.service";
import { isActiveOutletRow } from "@/lib/owner-agenda";
import {
  OUTLETS_SETTINGS_LIGHT_SELECT,
  buildLiveOutletRowPatch,
  formatSupabaseError,
  mapOutletRowFromDb,
} from "@/lib/outlet-db-schema";

export type { OutletMode, OjolCommissionConfig, OutletOperationalConfig, OrderTypesConfig };
export { parseOutletOperationalConfig, cacheOutletOperationalMap };

export interface OutletMemberSummary {
  id: string;
  user_id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "manager" | "cashier";
  avatar_url?: string | null;
  outlet_id?: string | null;
  outlet_name?: string | null;
  status?: string;
}

export interface OutletItem {
  id: string;
  business_id: string;
  outlet_name: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  timezone: string;
  status: "active" | "inactive";
  active: boolean;
  created_at: string;
  updated_at: string;
  manager: OutletMemberSummary | null;
  staff_count: number;
  staff_list: OutletMemberSummary[];
  [key: string]: unknown;
}

export interface OutletInput {
  outlet_name?: string;
  name?: string;
  code?: string;
  address?: string;
  phone?: string;
  timezone?: string;
  status?: "active" | "inactive";
  business_id?: string;
  manager_user_id?: string | null;
  staff_user_ids?: string[];
  outlet_mode?: OutletMode;
  enable_blind_close?: boolean;
  enable_kitchen_ticket?: boolean;
  enable_table_management?: boolean;
  enable_split_bill?: boolean;
  enable_kds?: boolean;
  enable_loyalty_vouchers?: boolean;
  loyalty_config?: import("@/lib/outlet-operational-config").LoyaltyConfig;
  ojol_commission_config?: OjolCommissionConfig;
  order_types_config?: OrderTypesConfig;
}

/**
 * Outlet dianggap terhapus/terarsip bila salah satu penanda aktif-matikan hidup:
 * `settings.archived`, `settings.deleted_at`, kolom `deleted_at`/`is_deleted`
 * (bila ada di tabel), `active === false`, `is_active === false`, atau
 * `status === "inactive"`.
 *
 * Satu sumber aturan: `isActiveOutletRow` di src/lib/owner-agenda.ts, supaya
 * dropdown HQ, filter tiket, dan POS tidak pernah berbeda pendapat.
 */
export function isOutletDeletedOrArchived(o: any): boolean {
  return !isActiveOutletRow(o);
}

/**
 * Single Source of Truth for active (non-archived, non-deleted) outlets of the current business.
 */
export async function getActiveOutlets(businessId?: string): Promise<OutletItem[]> {
  const list = await getOutletList(businessId);
  return list.filter((o) => !isOutletDeletedOrArchived(o));
}

/**
 * Resolves current active business IDs from Supabase auth session.
 * Always unions all owned businesses + member businesses so every registered outlet
 * belonging to the user is visible consistently across HQ & POS.
 */
export async function resolveCurrentBusinessIds(
  explicitId?: string,
  explicitOutletId?: string | null,
): Promise<{ primaryId: string; allIds: string[] }> {
  const idSet = new Set<string>();
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (explicitId && uuidRe.test(explicitId)) {
    idSet.add(explicitId);
  }

  let primaryId = explicitId && uuidRe.test(explicitId) ? explicitId : "";

  try {
    // Jika outlet_id cabang diberikan (atau tersimpan di POS), utamakan business_id induk dari baris outlets tersebut
    const candidateOutletId =
      explicitOutletId && uuidRe.test(explicitOutletId)
        ? explicitOutletId
        : typeof window !== "undefined"
          ? [
              localStorage.getItem("kebabschoicepos_selected_outlet_id"),
              localStorage.getItem("kebabschoicepos_active_outlet_id"),
            ].find((v) => v && uuidRe.test(v)) || null
          : null;

    let outletParentBizId = "";
    if (candidateOutletId) {
      const { data: outRow } = await supabase
        .from("outlets")
        .select("id, business_id")
        .eq("id", candidateOutletId)
        .maybeSingle();
      if (outRow?.business_id && uuidRe.test(outRow.business_id)) {
        outletParentBizId = outRow.business_id;
        idSet.add(outletParentBizId);
      }
    }

    const authUser = await resolveAuthenticatedUser();
    if (authUser) {
      const userEmailLower = authUser.email?.trim().toLowerCase() || "";
      const [{ data: ownedBusinesses }, { data: memberBusinesses }] = await Promise.all([
        supabase
          .from("businesses")
          .select("id")
          .eq("owner_id", authUser.id)
          .order("created_at", { ascending: true }),
        supabase
          .from("business_members")
          .select("business_id")
          .eq("user_id", authUser.id)
          .order("created_at", { ascending: true }),
      ]);

      for (const b of ownedBusinesses || []) {
        if (b?.id) idSet.add(b.id);
      }
      for (const m of memberBusinesses || []) {
        if (m?.business_id) idSet.add(m.business_id);
      }

      // Cek juga akun terminal POS cabang (outlets.settings.outlet_login_email / outlet_login_account) & staff_profiles
      if ((ownedBusinesses?.length || 0) === 0) {
        try {
          const { data: staffRows } = await (supabase
            .from("staff_profiles" as any)
            .select("business_id, outlet_id")
            .eq("user_id", authUser.id)
            .limit(5) as any);
          for (const sr of staffRows || []) {
            if (sr?.business_id && uuidRe.test(sr.business_id)) {
              idSet.add(sr.business_id);
              if (!outletParentBizId) outletParentBizId = sr.business_id;
            }
          }
        } catch {}

        try {
          const { data: allOutlets } = await supabase
            .from("outlets")
            .select("id, business_id, settings")
            .limit(100);
          for (const o of allOutlets || []) {
            const s = (o as any)?.settings;
            if (!s || typeof s !== "object") continue;
            const matchedByEmail =
              userEmailLower &&
              ((s.outlet_login_email &&
                String(s.outlet_login_email).trim().toLowerCase() === userEmailLower) ||
                (s.outlet_login_account?.email &&
                  String(s.outlet_login_account.email).trim().toLowerCase() === userEmailLower));
            const matchedByUid =
              s.outlet_login_account?.user_id === authUser.id ||
              s.manager_user_id === authUser.id ||
              (Array.isArray(s.assigned_staff_ids) && s.assigned_staff_ids.includes(authUser.id));

            if ((matchedByEmail || matchedByUid) && o.business_id && uuidRe.test(o.business_id)) {
              idSet.add(o.business_id);
              outletParentBizId = o.business_id;
              break;
            }
          }
        } catch {}
      }

      const savedBizId =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
          : "";
      if (!primaryId) {
        if (outletParentBizId && (ownedBusinesses?.length || 0) === 0) {
          primaryId = outletParentBizId;
        } else if (savedBizId && idSet.has(savedBizId)) {
          primaryId = savedBizId;
        } else {
          primaryId =
            ownedBusinesses?.[0]?.id ||
            memberBusinesses?.[0]?.business_id ||
            outletParentBizId ||
            "";
        }
      }
    } else if (!primaryId) {
      throw new Error("Sesi pengguna tidak ditemukan. Silakan login kembali.");
    }
  } catch (err) {
    if (idSet.size === 0) {
      throw err;
    }
  }

  if (idSet.size > 0) {
    const allIds = Array.from(idSet);
    return { primaryId: primaryId || allIds[0]!, allIds };
  }

  // Fallback to any business available in development
  const { data: anyBusiness } = await supabase
    .from("businesses")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (anyBusiness?.id) return { primaryId: anyBusiness.id, allIds: [anyBusiness.id] };

  throw new Error("Business ID aktif tidak ditemukan.");
}

function mapOutletRow(
  row: any,
  manager: OutletMemberSummary | null = null,
  staffList: OutletMemberSummary[] = [],
): OutletItem {
  const normalized = mapOutletRowFromDb(row);
  const name = normalized.name ?? normalized.outlet_name ?? row.name ?? row.outlet_name ?? "Outlet";
  const active = normalized.active;
  const status: "active" | "inactive" = normalized.status === "inactive" ? "inactive" : "active";
  const operational = parseOutletOperationalConfig(normalized);

  return {
    ...normalized,
    ...operational,
    id: row.id,
    business_id: row.business_id,
    outlet_name: name,
    name: name,
    code: row.code ?? "",
    address: row.address ?? "",
    phone: row.phone ?? "",
    timezone: row.timezone ?? "Asia/Jakarta",
    status,
    active,
    created_at: row.created_at,
    updated_at: row.updated_at,
    manager,
    staff_count: staffList.length,
    staff_list: staffList,
  };
}

function extractOperationalPatch(payload: Partial<OutletInput>): Partial<OutletOperationalConfig> {
  const patch: Partial<OutletOperationalConfig> = {};
  if (payload.outlet_mode !== undefined) patch.outlet_mode = parseOutletMode(payload.outlet_mode);
  if (payload.enable_blind_close !== undefined) patch.enable_blind_close = Boolean(payload.enable_blind_close);
  if (payload.enable_kitchen_ticket !== undefined)
    patch.enable_kitchen_ticket = Boolean(payload.enable_kitchen_ticket);
  if (payload.enable_table_management !== undefined)
    patch.enable_table_management = Boolean(payload.enable_table_management);
  if (payload.enable_split_bill !== undefined) patch.enable_split_bill = Boolean(payload.enable_split_bill);
  if (payload.enable_kds !== undefined) patch.enable_kds = Boolean(payload.enable_kds);
  if (payload.enable_loyalty_vouchers !== undefined)
    patch.enable_loyalty_vouchers = Boolean(payload.enable_loyalty_vouchers);
  if (payload.loyalty_config !== undefined) patch.loyalty_config = payload.loyalty_config;
  if (payload.ojol_commission_config !== undefined)
    patch.ojol_commission_config = parseOjolCommissionConfig(payload.ojol_commission_config);
  if (payload.order_types_config !== undefined)
    patch.order_types_config = parseOrderTypesConfig(payload.order_types_config);
  return patch;
}

function bumpOutletListCache(): void {
  invalidateCache("outlet-list:");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("outlet:updated"));
  }
}

/**
 * v2.0.133 (Fitur A): simpan konfigurasi Tipe Pesanan Aktif (Channel POS) satu
 * cabang. Validasi minimal 1 channel aktif sudah dilakukan di
 * `order-types-config.ts` (parseOrderTypesConfig fallback ke semua aktif).
 */
export async function updateOutletOrderTypesConfig(
  outletId: string,
  config: OrderTypesConfig | unknown,
): Promise<OrderTypesConfig> {
  const normalized = parseOrderTypesConfig(config);
  await persistOutletOperationalConfig(outletId, { order_types_config: normalized });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("outlet:changed", { detail: { outletId } }));
  }
  return normalized;
}

/** Baca konfigurasi channel POS cabang langsung dari baris outlet (tanpa cache media). */
export async function fetchOutletOrderTypesConfig(outletId: string): Promise<OrderTypesConfig> {
  const { data, error } = await withAsyncTimeout(
    supabase.from("outlets").select("settings").eq("id", outletId).maybeSingle(),
    15_000,
    "Baca tipe pesanan cabang",
  );
  if (error) throw new Error(error.message || "Gagal membaca pengaturan tipe pesanan cabang");
  const settings =
    data?.settings && typeof data.settings === "object" && !Array.isArray(data.settings)
      ? (data.settings as Record<string, unknown>)
      : {};
  const nested =
    settings.operational && typeof settings.operational === "object" && !Array.isArray(settings.operational)
      ? (settings.operational as Record<string, unknown>)
      : {};
  return parseOrderTypesConfig(nested.order_types_config ?? settings.order_types_config);
}

async function persistOutletOperationalConfig(
  outletId: string,
  operational: Partial<OutletOperationalConfig>,
): Promise<void> {
  if (!outletId || Object.keys(operational).length === 0) return;

  const { data: row, error: readErr } = await withAsyncTimeout(
    supabase.from("outlets").select("settings").eq("id", outletId).maybeSingle(),
    15_000,
    "Baca pengaturan cabang",
  );
  if (readErr) {
    console.error("[outlet.service] operational settings read failed:", readErr);
    throw new Error(readErr.message || "Gagal membaca pengaturan cabang");
  }

  const mergedSettings = buildOperationalSettingsPatch(
    (row?.settings as Record<string, unknown>) || {},
    operational,
  );

  const { error: settingsErr } = await withAsyncTimeout(
    supabase
      .from("outlets")
      .update({ settings: mergedSettings as Json, updated_at: new Date().toISOString() })
      .eq("id", outletId),
    15_000,
    "Simpan pengaturan cabang",
  );

  if (settingsErr) {
    console.error("[outlet.service] operational settings update failed:", settingsErr);
    throw new Error(settingsErr.message || "Gagal menyimpan pengaturan operasional cabang");
  }

  bumpOutletListCache();

  // Best-effort mirror ke kolom dedikasi (schema live mungkin belum punya kolom wave-2).
  const columnPayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    ...operational,
  };
  try {
    const { error: colErr } = await withAsyncTimeout(
      supabase.from("outlets").update(columnPayload as any).eq("id", outletId),
      8_000,
      "Mirror kolom operasional cabang",
    );
    if (colErr) {
      const msg = String(colErr.message || "").toLowerCase();
      const missingColumn =
        msg.includes("column") || msg.includes("schema cache") || colErr.code === "PGRST204";
      if (!missingColumn) {
        console.warn("[outlet.service] operational column mirror failed:", colErr);
      }
    }
  } catch (mirrorErr) {
    console.warn("[outlet.service] operational column mirror skipped:", mirrorErr);
  }
}

/**
 * Fetch all outlets for the current business with assigned managers and staff
 */
export async function getOutletList(businessId?: string): Promise<OutletItem[]> {
  /**
   * Daftar cabang + `settings` di-cache 5 menit (rilis 2.0.48): `outlets.settings`
   * adalah JSON paling gemuk di database dan fungsi ini dipanggil dari dashboard,
   * dropdown kasir, laporan, dan poller. Diinvalidasi oleh event `outlet:*`.
   */
  const cacheKey = `outlet-list:${businessId || "active"}`;
  return cached<OutletItem[]>(cacheKey, SESSION_CACHE_TTL_MS * 2, () =>
    getOutletListUncached(businessId),
  );
}

async function getOutletListUncached(businessId?: string): Promise<OutletItem[]> {
  try {
    const { allIds } = await resolveCurrentBusinessIds(businessId);

    // 1. Fetch outlets
    const { data: outletsData, error: outletsErr } = await supabase
      .from("outlets")
      .select("*")
      .in("business_id", allIds)
      .order("created_at", { ascending: false });

    if (outletsErr) {
      console.error("[getOutletList] Outlets error:", outletsErr);
      throw outletsErr;
    }

    const rawOutlets = outletsData ?? [];
    if (rawOutlets.length === 0) return [];

    // Filter out only explicitly archived/soft-deleted outlets
    const outlets = rawOutlets.filter((o) => !isOutletDeletedOrArchived(o));

    // Deduplicate outlets by ID
    const uniqueOutlets: typeof outlets = [];
    const seenOutlets = new Set<string>();
    for (const o of outlets) {
      if (!seenOutlets.has(o.id)) {
        seenOutlets.add(o.id);
        uniqueOutlets.push(o);
      }
    }

    // Read staff assignment mapping from outlets.settings
    const settingsStaffMap = new Map<string, string>(); // userId -> outletId
    const settingsManagerMap = new Map<string, string>(); // outletId -> managerUserId
    for (const o of uniqueOutlets) {
      const s = (o.settings as any) || {};
      if (Array.isArray(s.assigned_staff_ids)) {
        for (const uid of s.assigned_staff_ids) {
          settingsStaffMap.set(uid, o.id);
        }
      }
      if (s.manager_user_id) {
        settingsManagerMap.set(o.id, s.manager_user_id);
      }
    }

    // Read client-side persistence from localStorage as fallback
    const localStaffMap = new Map<string, string>();
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("kebabschoicepos_staff_outlet_assignments");
        if (raw) {
          const obj = JSON.parse(raw);
          for (const [uid, oid] of Object.entries(obj)) {
            if (typeof oid === "string") localStaffMap.set(uid, oid);
          }
        }
      } catch {}
    }

    // 2. Fetch business members for these businesses
    const { data: membersData } = await supabase
      .from("business_members")
      .select("id, business_id, user_id, role, created_at")
      .in("business_id", allIds);

    const members = membersData ?? [];
    const userIds = members.map((m) => m.user_id);

    // 3. Fetch profiles
    const { data: profilesData } = await supabase
      .from("profiles")
      .select("user_id, display_name, avatar_url, email")
      .in("user_id", userIds.length > 0 ? userIds : ["00000000-0000-0000-0000-000000000000"]);

    const profileMap = new Map((profilesData ?? []).map((p) => [p.user_id, p]));

    // 4. Safe query to staff_profiles (won't crash if table not deployed / PGRST205)
    let staffProfilesData: any[] = [];
    try {
      const { data } = await supabase
        .from("staff_profiles" as any)
        .select("user_id, outlet_id, full_name, avatar_url")
        .in("business_id", allIds);
      if (data) staffProfilesData = data;
    } catch (spErr) {
      console.warn("[getOutletList] staff_profiles table unavailable, using settings fallback:", spErr);
    }

    const staffProfileMap = new Map<string, any>(
      (staffProfilesData ?? []).map((sp: any) => [sp.user_id, sp]),
    );

    // 5. Map staff members by outlet_id (deduplicated per outlet by user_id & lowercase name, excluding device accounts)
    const outletStaffMap = new Map<string, OutletMemberSummary[]>();
    const outletManagerMap = new Map<string, OutletMemberSummary>();
    const seenPerOutlet = new Map<string, Set<string>>();
    const seenNamesPerOutlet = new Map<string, Set<string>>();

    const addStaffToOutlet = (outletId: string, summary: OutletMemberSummary, isExplicitManager = false) => {
      if (!outletId || isOutletDeviceAccount(summary, uniqueOutlets)) return;
      if (!seenPerOutlet.has(outletId)) {
        seenPerOutlet.set(outletId, new Set<string>());
        seenNamesPerOutlet.set(outletId, new Set<string>());
      }
      const idSet = seenPerOutlet.get(outletId)!;
      const nameSet = seenNamesPerOutlet.get(outletId)!;
      const nameKey = (summary.name || "").trim().toLowerCase();
      if ((summary.user_id && idSet.has(summary.user_id)) || (nameKey && nameSet.has(nameKey))) {
        return;
      }
      if (summary.user_id) idSet.add(summary.user_id);
      if (nameKey) nameSet.add(nameKey);

      const existing = outletStaffMap.get(outletId) || [];
      existing.push(summary);
      outletStaffMap.set(outletId, existing);

      if (isExplicitManager && !outletManagerMap.has(outletId)) {
        outletManagerMap.set(outletId, summary);
      }
    };

    for (const m of members) {
      if (m.role === "owner") continue;
      const staffProfile = staffProfileMap.get(m.user_id);
      // Resolves from staff_profiles first, then outlets.settings, then localStorage
      const outletId =
        staffProfile?.outlet_id || settingsStaffMap.get(m.user_id) || localStaffMap.get(m.user_id);
      if (!outletId) continue;

      const profile = profileMap.get(m.user_id);
      let cleanName = (staffProfile?.full_name || profile?.display_name || "").trim();
      if (
        !cleanName ||
        cleanName.toLowerCase() === "karyawan" ||
        cleanName.toLowerCase() === "staff"
      ) {
        cleanName = m.role === "cashier" ? "Kasir Cabang" : "Staf Cabang";
      }

      const summary: OutletMemberSummary = {
        id: m.id,
        user_id: m.user_id,
        name: cleanName,
        email: profile?.email || staffProfile?.email || "staff@kebabschoice.com",
        role: m.role as any,
        avatar_url: staffProfile?.avatar_url || profile?.avatar_url || null,
        outlet_id: outletId,
      };

      const isExplicitManager = settingsManagerMap.get(outletId) === m.user_id || m.role === "manager";
      addStaffToOutlet(outletId, summary, isExplicitManager);
    }

    // 5b. Also include branch employees stored in outlets.settings.outlet_staff_roster & staff_profiles
    for (const row of uniqueOutlets) {
      const s = (row.settings && typeof row.settings === "object" ? row.settings : {}) as Record<string, any>;
      const roster: any[] = Array.isArray(s.outlet_staff_roster) ? s.outlet_staff_roster : [];
      for (const emp of roster) {
        const empName = String(emp.name || emp.full_name || "").trim();
        if (!empName || isOutletDeviceAccount(emp, uniqueOutlets)) continue;
        const empId =
          emp.user_id ||
          emp.id ||
          `emp-${row.id}-${empName.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;
        const summary: OutletMemberSummary = {
          id: empId,
          user_id: empId,
          name: empName,
          email: emp.email || "",
          role: (emp.role as any) || "cashier",
          avatar_url: emp.avatar_url || null,
          outlet_id: row.id,
          outlet_name: row.name,
          status: emp.status || "active",
        };
        const isMgr = settingsManagerMap.get(row.id) === empId || emp.role === "manager";
        addStaffToOutlet(row.id, summary, isMgr);
      }
    }

    for (const sp of staffProfilesData || []) {
      if (!sp?.outlet_id || sp.role === "owner" || isOutletDeviceAccount(sp, uniqueOutlets)) continue;
      const spName = String(sp.full_name || "").trim();
      if (!spName) continue;
      const spId = sp.user_id || sp.id;
      addStaffToOutlet(
        sp.outlet_id,
        {
          id: spId,
          user_id: spId,
          name: spName,
          email: sp.email || "",
          role: (sp.role as any) || "cashier",
          avatar_url: sp.avatar_url || null,
          outlet_id: sp.outlet_id,
          status: "active",
        },
        settingsManagerMap.get(sp.outlet_id) === spId || sp.role === "manager",
      );
    }

    if (typeof window !== "undefined") {
      try {
        const rawBranchEmps = localStorage.getItem("kebabschoicepos_branch_employees");
        if (rawBranchEmps) {
          const parsedEmps: Record<string, any> = JSON.parse(rawBranchEmps);
          for (const [empId, emp] of Object.entries(parsedEmps)) {
            if (!emp?.outlet_id || emp.role === "owner" || isOutletDeviceAccount(emp, uniqueOutlets)) {
              continue;
            }
            const empName = String(emp.name || emp.full_name || "").trim();
            if (!empName) continue;
            addStaffToOutlet(
              emp.outlet_id,
              {
                id: empId,
                user_id: empId,
                name: empName,
                email: emp.email || "",
                role: (emp.role as any) || "cashier",
                avatar_url: emp.avatar_url || null,
                outlet_id: emp.outlet_id,
                outlet_name: emp.outlet_name || null,
                status: emp.status || "active",
              },
              settingsManagerMap.get(emp.outlet_id) === empId || emp.role === "manager",
            );
          }
        }
      } catch {}
    }

    const mapped = uniqueOutlets.map((row) => {
      const manager = outletManagerMap.get(row.id) || null;
      const staffList = outletStaffMap.get(row.id) || [];
      return mapOutletRow(row, manager, staffList);
    });
    cacheOutletOperationalMap(mapped);
    return mapped;
  } catch (err) {
    console.error("[getOutletList] Failed:", err);
    throw err;
  }
}

/**
 * Fetch detailed outlet information including manager and all assigned staff
 */
export async function getOutletDetail(id: string): Promise<OutletItem> {
  if (!id) throw new Error("Outlet ID wajib disertakan");

  const { data: outlet, error } = await supabase.from("outlets").select("*").eq("id", id).single();

  if (error || !outlet) {
    console.error("[getOutletDetail] Error:", error);
    throw error || new Error("Outlet tidak ditemukan");
  }

  const businessId = (outlet as { business_id?: string }).business_id;
  let manager: OutletMemberSummary | null = null;
  let staffList: OutletMemberSummary[] = [];

  try {
    const list = await getOutletList(businessId);
    const fromList = list.find((o) => o.id === id);
    if (fromList) {
      manager = fromList.manager;
      staffList = fromList.staff_list || [];
    }
  } catch (listErr) {
    console.warn("[getOutletDetail] staff list from getOutletList failed:", listErr);
  }

  return mapOutletRow(outlet, manager, staffList);
}

/**
 * Fetch all available employees in the business for assignment to an outlet.
 * Directly integrates with Staff Management data so real names, emails, roles,
 * and current outlet assignments are loaded without placeholders like 'Karyawan'.
 */
export async function getAvailableStaff(businessId?: string): Promise<OutletMemberSummary[]> {
  try {
    const rawStaffList = await getStaffList();
    const staffMap = new Map<string, OutletMemberSummary>();

    for (const s of rawStaffList) {
      // Exclude Owner HQ (Owners manage all branches, not single outlet)
      if (s.role === "owner") continue;

      if (!staffMap.has(s.user_id)) {
        let cleanName = (s.name || "").trim();
        if (
          !cleanName ||
          cleanName.toLowerCase() === "karyawan" ||
          cleanName.toLowerCase() === "staff"
        ) {
          if (s.email && s.email.includes("@")) {
            const userPart = (s.email.split("@")[0] ?? "").replace(/[._-]/g, " ");
            cleanName = userPart
              .split(" ")
              .filter(Boolean)
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(" ");
          } else {
            cleanName = s.role === "cashier" ? "Kasir Cabang" : "Staf Cabang";
          }
        }

        staffMap.set(s.user_id, {
          id: s.id || s.user_id,
          user_id: s.user_id,
          name: cleanName,
          email: s.email || "staff@kebabschoice.com",
          role: s.role as any,
          avatar_url: s.avatar_url || null,
          outlet_id: s.outlet_id || null,
          outlet_name: s.outlet_name || s.outlet || "Belum ditugaskan",
          status: s.status || "active",
        });
      }
    }

    return Array.from(staffMap.values());
  } catch (err) {
    console.error("[getAvailableStaff] Error:", err);
    return [];
  }
}

/**
 * Create a new outlet and optionally assign a manager and staff
 */
export async function createOutlet(payload: OutletInput): Promise<OutletItem> {
  const outletName = (payload.outlet_name || payload.name || "").trim();
  if (!outletName) {
    throw new Error("Nama outlet wajib diisi");
  }

  const { primaryId } = await resolveCurrentBusinessIds(payload.business_id);

  // Auto-generate safe code if not provided
  let code = (payload.code || "").trim().toUpperCase();
  if (!code) {
    const prefix =
      outletName
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 3)
        .toUpperCase() || "OUT";
    const rand = Math.floor(100 + Math.random() * 900);
    code = `${prefix}-${rand}`;
  }

  const isActive = payload.status !== "inactive";

  const insertPayload = buildLiveOutletRowPatch({
    name: outletName,
    code,
    address: payload.address?.trim() || null,
    phone: payload.phone?.trim() || null,
    isActive,
  });

  console.log("[createOutlet] Inserting outlet:", insertPayload);

  const insertRow = {
    ...insertPayload,
    business_id: primaryId,
    created_at: new Date().toISOString(),
  };

  const { data: newOutlet, error } = await supabase
    .from("outlets")
    .insert(insertRow as any)
    .select()
    .single();

  if (error || !newOutlet) {
    console.error("[createOutlet] Error:", error);
    throw new Error(formatSupabaseError(error, "Gagal membuat cabang outlet"));
  }

  const tz = payload.timezone?.trim() || "Asia/Jakarta";
  if (tz !== "Asia/Jakarta") {
    try {
      await patchOutletSettings(newOutlet.id, { timezone: tz });
    } catch (tzErr) {
      console.warn("[createOutlet] timezone settings patch skipped:", tzErr);
    }
  }

  const operationalPatch = extractOperationalPatch(payload);
  if (Object.keys(operationalPatch).length > 0) {
    await persistOutletOperationalConfig(newOutlet.id, operationalPatch);
  }

  // Assign manager if selected
  if (payload.manager_user_id) {
    await assignOutletManager(newOutlet.id, payload.manager_user_id);
  }

  // Assign staff members if selected
  if (payload.staff_user_ids && payload.staff_user_ids.length > 0) {
    await assignOutletEmployees(newOutlet.id, payload.staff_user_ids);
  }

  return mapOutletRow(newOutlet);
}

/**
 * Update outlet details and assignments
 */
export async function updateOutlet(id: string, payload: Partial<OutletInput>): Promise<OutletItem> {
  if (!id) throw new Error("Outlet ID wajib disertakan");

  const outletName =
    payload.outlet_name !== undefined
      ? payload.outlet_name.trim()
      : payload.name !== undefined
        ? payload.name.trim()
        : undefined;

  const updateData = buildLiveOutletRowPatch({
    name: outletName,
    code:
      payload.code !== undefined ? payload.code.trim().toUpperCase() : undefined,
    address: payload.address !== undefined ? payload.address.trim() || null : undefined,
    phone: payload.phone !== undefined ? payload.phone.trim() || null : undefined,
    isActive: payload.status !== undefined ? payload.status === "active" : undefined,
  });

  console.log("[updateOutlet] Updating outlet:", id, updateData);

  let { data, error } = await withAsyncTimeout(
    supabase.from("outlets").update(updateData).eq("id", id).select().single(),
    15_000,
    "Perbarui data cabang",
  );

  if (error) {
    console.error("[updateOutlet] Error:", error);
    throw new Error(formatSupabaseError(error, "Gagal menyimpan data cabang"));
  }

  if (payload.timezone !== undefined) {
    const tz = payload.timezone.trim() || "Asia/Jakarta";
    try {
      await withAsyncTimeout(patchOutletSettings(id, { timezone: tz }), 8_000, "Simpan zona waktu cabang");
    } catch (tzErr) {
      console.warn("[updateOutlet] timezone settings patch skipped:", tzErr);
    }
  }

  const operationalPatch = extractOperationalPatch(payload);
  if (Object.keys(operationalPatch).length > 0) {
    await persistOutletOperationalConfig(id, operationalPatch);
  } else {
    bumpOutletListCache();
  }

  // If manager assignment is explicitly changed
  if (payload.manager_user_id !== undefined) {
    try {
      await withAsyncTimeout(
        assignOutletManager(id, payload.manager_user_id),
        8_000,
        "Penugasan manager cabang",
      );
    } catch (mgrErr) {
      console.warn("[updateOutlet] assignOutletManager (non-blocking):", mgrErr);
    }
  }

  const { data: freshRow } = await withAsyncTimeout(
    supabase.from("outlets").select("*").eq("id", id).maybeSingle(),
    8_000,
    "Muat ulang cabang",
  ).catch(() => ({ data: data }));

  return mapOutletRow(freshRow || data);
}

/**
 * Assign or reassign a manager to an outlet
 */
export async function assignOutletManager(
  outletId: string,
  managerUserId: string | null,
  businessId?: string,
): Promise<boolean> {
  if (!outletId) throw new Error("Outlet ID wajib disertakan");

  if (!managerUserId) {
    return true;
  }

  let activeBusinessId = businessId;
  if (!activeBusinessId && typeof window !== "undefined") {
    activeBusinessId = localStorage.getItem("kebabschoicepos_active_business_id") || undefined;
  }
  if (!activeBusinessId) {
    try {
      const { data: outRow } = await supabase.from("outlets").select("business_id").eq("id", outletId).maybeSingle();
      if (outRow?.business_id) activeBusinessId = outRow.business_id;
    } catch {}
  }
  if (!activeBusinessId) {
    const resolved = await resolveCurrentBusinessIds();
    activeBusinessId = resolved.primaryId;
  }

  // 1. Try updating staff_profiles if table exists (silently catch PGRST205 / 404)
  try {
    let spQuery = (supabase.from("staff_profiles" as any) as any)
      .update({ outlet_id: outletId, role: "manager" })
      .eq("user_id", managerUserId);
    if (activeBusinessId) {
      spQuery = spQuery.eq("business_id", activeBusinessId);
    }
    const { error } = await spQuery;

    if (error) {
      console.warn("[assignOutletManager] staff_profiles warning:", error);
    }
  } catch (err) {
    console.warn("[assignOutletManager] staff_profiles catch warning:", err);
  }

  // 2. Try updating business_members role scoped strictly by business_id
  try {
    let bmQuery = supabase
      .from("business_members")
      .update({ role: "manager" })
      .eq("user_id", managerUserId);
    if (activeBusinessId) {
      bmQuery = bmQuery.eq("business_id", activeBusinessId);
    }
    await bmQuery;
  } catch (err) {
    console.warn("[assignOutletManager] business_members catch warning:", err);
  }

  // 3. Persist manager in outlets.settings.manager_user_id and assigned_staff_ids
  try {
    let outQuery = supabase
      .from("outlets")
      .select("settings")
      .eq("id", outletId);
    if (activeBusinessId) {
      outQuery = outQuery.eq("business_id", activeBusinessId);
    }
    const { data: outletRow } = await outQuery.maybeSingle();

    const currSettings: Record<string, any> = (outletRow?.settings && typeof outletRow.settings === "object" && !Array.isArray(outletRow.settings)) ? (outletRow.settings as Record<string, any>) : {};
    const existingStaff: string[] = Array.isArray(currSettings.assigned_staff_ids) ? currSettings.assigned_staff_ids : [];
    const updatedSettings = {
      ...currSettings,
      manager_user_id: managerUserId,
      assigned_staff_ids: Array.from(new Set([...existingStaff, managerUserId])),
    };

    let outUpdateQuery = supabase
      .from("outlets")
      .update({ settings: updatedSettings })
      .eq("id", outletId);
    if (activeBusinessId) {
      outUpdateQuery = outUpdateQuery.eq("business_id", activeBusinessId);
    }
    await outUpdateQuery;
  } catch (err) {
    console.warn("[assignOutletManager] outlets.settings update warning:", err);
  }

  // 4. Update localStorage mapping
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem("kebabschoicepos_staff_outlet_assignments");
      const map: Record<string, string> = raw ? JSON.parse(raw) : {};
      map[managerUserId] = outletId;
      localStorage.setItem("kebabschoicepos_staff_outlet_assignments", JSON.stringify(map));
    } catch (e) {
      // ignore
    }
  }

  return true;
}

/**
 * Assign employees (cashiers/staff) to a specific outlet.
 * Automatically updates both old outlet and new outlet.
 */
export async function assignOutletEmployees(
  outletId: string,
  newAssignedUserIds: string[],
  previouslyAssignedUserIds: string[] = [],
): Promise<boolean> {
  if (!outletId) throw new Error("Outlet ID wajib disertakan");

  // 1. Unassign staff who were unchecked/removed from this outlet
  const removedUserIds = previouslyAssignedUserIds.filter(
    (uid) => !newAssignedUserIds.includes(uid),
  );

  if (removedUserIds.length > 0) {
    try {
      const { error: unassignError } = await supabase
        .from("staff_profiles" as any)
        .update({ outlet_id: null })
        .in("user_id", removedUserIds)
        .eq("outlet_id", outletId)
        .neq("role", "owner");

      if (unassignError) {
        console.warn("[assignOutletEmployees] Unassign warning:", unassignError);
      }
    } catch (err) {
      console.warn("[assignOutletEmployees] Unassign catch warning:", err);
    }
  }

  // 2. Assign newly selected staff to this outlet (reassigns from their old branch automatically)
  if (newAssignedUserIds.length > 0) {
    try {
      const { error: assignError } = await supabase
        .from("staff_profiles" as any)
        .update({ outlet_id: outletId })
        .in("user_id", newAssignedUserIds)
        .neq("role", "owner");

      if (assignError) {
        console.warn("[assignOutletEmployees] Error assigning staff in staff_profiles (fallback to settings JSON):", assignError);
      }
    } catch (err) {
      console.warn("[assignOutletEmployees] staff_profiles catch warning:", err);
    }
  }

  // 3. Persist assigned staff IDs directly into outlets.settings for resilience
  try {
    const { data: currentOutlet } = await supabase
      .from("outlets")
      .select("business_id, settings")
      .eq("id", outletId)
      .single();

    const currSettings: Record<string, any> = (currentOutlet?.settings && typeof currentOutlet.settings === "object" && !Array.isArray(currentOutlet.settings)) ? (currentOutlet.settings as Record<string, any>) : {};
    const updatedSettings = {
      ...currSettings,
      assigned_staff_ids: newAssignedUserIds,
    };

    await supabase
      .from("outlets")
      .update({ settings: updatedSettings })
      .eq("id", outletId);

    // If business_id is present, remove assigned staff from any OTHER outlets in the same business
    if (currentOutlet?.business_id && newAssignedUserIds.length > 0) {
      const { data: siblingOutlets } = await supabase
        .from("outlets")
        .select("id, settings")
        .eq("business_id", currentOutlet.business_id)
        .neq("id", outletId);

      if (siblingOutlets && siblingOutlets.length > 0) {
        for (const sibling of siblingOutlets) {
          const sibSettings: Record<string, any> = (sibling.settings && typeof sibling.settings === "object" && !Array.isArray(sibling.settings)) ? (sibling.settings as Record<string, any>) : {};
          const siblingStaff: string[] = Array.isArray(sibSettings.assigned_staff_ids) ? sibSettings.assigned_staff_ids : [];
          const hasOverlap = siblingStaff.some((id: string) => newAssignedUserIds.includes(id));
          if (hasOverlap) {
            const filtered = siblingStaff.filter((id: string) => !newAssignedUserIds.includes(id));
            await supabase
              .from("outlets")
              .update({ settings: { ...sibSettings, assigned_staff_ids: filtered } })
              .eq("id", sibling.id);
          }
        }
      }
    }
  } catch (err) {
    console.warn("[assignOutletEmployees] Error updating outlets.settings:", err);
  }

  // 4. Update localStorage map so changes persist across page reloads
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem("kebabschoicepos_staff_outlet_assignments");
      const map: Record<string, string> = raw ? JSON.parse(raw) : {};

      for (const uid of removedUserIds) {
        if (map[uid] === outletId) {
          delete map[uid];
        }
      }
      for (const uid of newAssignedUserIds) {
        map[uid] = outletId;
      }
      localStorage.setItem("kebabschoicepos_staff_outlet_assignments", JSON.stringify(map));
    } catch (e) {
      console.warn("[assignOutletEmployees] LocalStorage error:", e);
    }
  }

  // 5. Dispatch cross-component event so that active outlets/dashboard update in real time
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("outlet:staff-updated", { detail: { outletId } }));
  }

  return true;
}

/**
 * Quick transfer or mutation of an individual staff member to a new outlet (or unassign them).
 * Synchronizes staff_profiles.outlet_id and outlets.settings.assigned_staff_ids.
 */
export async function transferStaffToOutlet(
  userId: string,
  targetOutletId: string | null,
  businessId?: string,
): Promise<boolean> {
  if (!userId) throw new Error("User ID wajib disertakan");

  let activeBusinessId = businessId;
  if (!activeBusinessId && typeof window !== "undefined") {
    activeBusinessId = localStorage.getItem("kebabschoicepos_active_business_id") || undefined;
  }
  if (!activeBusinessId && targetOutletId) {
    try {
      const { data: outRow } = await supabase.from("outlets").select("business_id").eq("id", targetOutletId).maybeSingle();
      if (outRow?.business_id) activeBusinessId = outRow.business_id;
    } catch {}
  }
  if (!activeBusinessId) {
    const resolved = await resolveCurrentBusinessIds();
    activeBusinessId = resolved.primaryId;
  }

  // 1. Try updating staff_profiles scoped by business_id
  try {
    let spQuery = (supabase.from("staff_profiles" as any) as any)
      .update({ outlet_id: targetOutletId })
      .eq("user_id", userId)
      .neq("role", "owner");
    if (activeBusinessId) {
      spQuery = spQuery.eq("business_id", activeBusinessId);
    }
    const { error: spErr } = await spQuery;

    if (spErr) {
      console.warn("[transferStaffToOutlet] staff_profiles warning:", spErr);
    }
  } catch (err) {
    console.warn("[transferStaffToOutlet] staff_profiles catch warning:", err);
  }

  // 2. Update all outlets settings.assigned_staff_ids and outlet_staff_roster scoped by business_id
  try {
    let outletsQuery = supabase
      .from("outlets")
      .select("id, name, code, settings");
    if (activeBusinessId) {
      outletsQuery = outletsQuery.eq("business_id", activeBusinessId);
    }
    const { data: allOutlets } = await outletsQuery;

    if (allOutlets && allOutlets.length > 0) {
      let targetOutletObj = allOutlets.find((o) => o.id === targetOutletId);
      let staffInfoForRoster: any = null;

      for (const o of allOutlets) {
        const currSettings: Record<string, any> =
          o.settings && typeof o.settings === "object" && !Array.isArray(o.settings)
            ? (o.settings as Record<string, any>)
            : {};
        const staffList: string[] = Array.isArray(currSettings.assigned_staff_ids)
          ? currSettings.assigned_staff_ids
          : [];
        const roster: any[] = Array.isArray(currSettings.outlet_staff_roster)
          ? currSettings.outlet_staff_roster
          : [];

        // Check if roster has this staff
        const foundInRoster = roster.find((e: any) => (e.id || e.user_id) === userId);
        if (foundInRoster) {
          staffInfoForRoster = { ...foundInRoster };
        }

        if (o.id === targetOutletId) {
          let updatedStaff = staffList;
          let updatedRoster = roster;
          let changed = false;

          if (!staffList.includes(userId)) {
            updatedStaff = [...staffList, userId];
            changed = true;
          }

          if (staffInfoForRoster && !roster.some((e: any) => (e.id || e.user_id) === userId)) {
            updatedRoster = [
              ...roster,
              {
                ...staffInfoForRoster,
                outlet_id: targetOutletId,
                outlet_name: o.name,
                outlet_code: o.code || "",
              },
            ];
            changed = true;
          }

          if (changed) {
            await supabase
              .from("outlets")
              .update({
                settings: {
                  ...currSettings,
                  assigned_staff_ids: updatedStaff,
                  outlet_staff_roster: updatedRoster,
                },
              })
              .eq("id", o.id);
          }
        } else {
          let updatedStaff = staffList;
          let updatedRoster = roster;
          let changed = false;

          if (staffList.includes(userId)) {
            updatedStaff = staffList.filter((id) => id !== userId);
            changed = true;
          }

          if (roster.some((e: any) => (e.id || e.user_id) === userId)) {
            updatedRoster = roster.filter((e: any) => (e.id || e.user_id) !== userId);
            changed = true;
          }

          if (changed) {
            await supabase
              .from("outlets")
              .update({
                settings: {
                  ...currSettings,
                  assigned_staff_ids: updatedStaff,
                  outlet_staff_roster: updatedRoster,
                },
              })
              .eq("id", o.id);
          }
        }
      }
    }
  } catch (err) {
    console.warn("[transferStaffToOutlet] outlets settings warning:", err);
  }

  // 4. Update localStorage cache
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem("kebabschoicepos_staff_outlet_assignments");
      const map: Record<string, string> = raw ? JSON.parse(raw) : {};
      if (targetOutletId) {
        map[userId] = targetOutletId;
      } else {
        delete map[userId];
      }
      localStorage.setItem("kebabschoicepos_staff_outlet_assignments", JSON.stringify(map));

      // Also update kebabschoicepos_branch_employees
      const rawBranch = localStorage.getItem("kebabschoicepos_branch_employees");
      if (rawBranch) {
        const bMap = JSON.parse(rawBranch);
        if (bMap[userId]) {
          bMap[userId].outlet_id = targetOutletId;
          localStorage.setItem("kebabschoicepos_branch_employees", JSON.stringify(bMap));
        }
      }

      // Also update kebabschoicepos_hr_staff_profiles
      const rawHR = localStorage.getItem("kebabschoicepos_hr_staff_profiles");
      if (rawHR) {
        const hrMap = JSON.parse(rawHR);
        if (hrMap[userId]) {
          hrMap[userId].outlet_id = targetOutletId;
          localStorage.setItem("kebabschoicepos_hr_staff_profiles", JSON.stringify(hrMap));
        }
      }

      window.dispatchEvent(
        new CustomEvent("outlet:staff-updated", { detail: { userId, targetOutletId } }),
      );
      window.dispatchEvent(
        new CustomEvent("hr:profile-updated", { detail: { userId } }),
      );
    } catch (e) {
      // ignore
    }
  }

  return true;
}

/**
 * Toggle active/inactive status of an outlet
 */
export async function toggleOutletStatus(
  id: string,
  currentStatus: "active" | "inactive",
): Promise<OutletItem> {
  const nextStatus = currentStatus === "active" ? "inactive" : "active";
  return await updateOutlet(id, { status: nextStatus });
}

/**
 * Delete an outlet safely
 */
export async function deleteOutlet(id: string, businessId?: string): Promise<boolean> {
  if (!id) throw new Error("Outlet ID wajib disertakan");

  let activeBusinessId = businessId;
  if (!activeBusinessId && typeof window !== "undefined") {
    activeBusinessId = localStorage.getItem("kebabschoicepos_active_business_id") || undefined;
  }
  if (!activeBusinessId) {
    try {
      const { data: currentOut } = await supabase.from("outlets").select("business_id").eq("id", id).maybeSingle();
      if (currentOut?.business_id) activeBusinessId = currentOut.business_id;
    } catch {}
  }
  if (!activeBusinessId) {
    const resolved = await resolveCurrentBusinessIds();
    activeBusinessId = resolved.primaryId;
  }

  // 1. Check if members are assigned to this outlet in staff_profiles strictly scoped by business_id
  try {
    let spQuery = (supabase.from("staff_profiles" as any) as any)
      .select("id")
      .eq("outlet_id", id);
    if (activeBusinessId) {
      spQuery = spQuery.eq("business_id", activeBusinessId);
    }
    const { data: members } = await spQuery;

    if (members && members.length > 0) {
      // Reassign members to another branch of the SAME business if available
      let otherOutletsQuery = supabase
        .from("outlets")
        .select("id")
        .neq("id", id);
      if (activeBusinessId) {
        otherOutletsQuery = otherOutletsQuery.eq("business_id", activeBusinessId);
      }
      const { data: otherOutlets } = await otherOutletsQuery.limit(1);

      const firstOther = otherOutlets?.[0];
      const targetOid = firstOther ? firstOther.id : null;

      let spUpdate = (supabase.from("staff_profiles" as any) as any)
        .update({ outlet_id: targetOid })
        .eq("outlet_id", id);
      if (activeBusinessId) {
        spUpdate = spUpdate.eq("business_id", activeBusinessId);
      }
      await spUpdate;
    }
  } catch (e) {
    console.warn("[deleteOutlet] Reassigning staff_profiles warning:", e);
  }

  // 2. Clean child rows that might be directly linked and safe to clean
  try {
    await supabase.from("outlet_menu_items" as any).delete().eq("outlet_id", id);
  } catch (e) {
    // ignore
  }

  // 3. Attempt hard delete from outlets table scoped strictly by business_id
  let delQuery = supabase.from("outlets").delete().eq("id", id);
  if (activeBusinessId) {
    delQuery = delQuery.eq("business_id", activeBusinessId);
  }
  const { error } = await delQuery;

  if (error) {
    console.warn("[deleteOutlet] Hard delete blocked by constraint/FK, executing soft-delete / archive fallback:", error);
    // If foreign key constraint (code 23503) or any constraint error, fallback to soft delete
    try {
      let outSelect = supabase
        .from("outlets")
        .select("settings")
        .eq("id", id);
      if (activeBusinessId) {
        outSelect = outSelect.eq("business_id", activeBusinessId);
      }
      const { data: outletRow } = await outSelect.single();

      const currSettings: Record<string, any> = (outletRow?.settings && typeof outletRow.settings === "object" && !Array.isArray(outletRow.settings)) ? (outletRow.settings as Record<string, any>) : {};
      let softQuery = supabase
        .from("outlets")
        .update({
          is_active: false,
          settings: {
            ...currSettings,
            archived: true,
            archived_at: new Date().toISOString(),
            assigned_staff_ids: [],
          },
        })
        .eq("id", id);
      if (activeBusinessId) {
        softQuery = softQuery.eq("business_id", activeBusinessId);
      }
      const { error: softDeleteError } = await softQuery;

      if (softDeleteError) {
        console.error("[deleteOutlet] Soft delete error:", softDeleteError);
        throw softDeleteError;
      }
    } catch (softErr) {
      console.error("[deleteOutlet] Archive fallback error:", softErr);
      throw softErr;
    }
  }

  // 4. Clean localStorage staff assignments mapping for this outlet
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem("kebabschoicepos_staff_outlet_assignments");
      if (raw) {
        const map: Record<string, string> = JSON.parse(raw);
        let changed = false;
        for (const uid in map) {
          if (map[uid] === id) {
            delete map[uid];
            changed = true;
          }
        }
        if (changed) {
          localStorage.setItem("kebabschoicepos_staff_outlet_assignments", JSON.stringify(map));
        }
      }
    } catch (e) {
      // ignore
    }
  }

  return true;
}

export interface ResolvedStaffOutlet {
  outletId: string;
  outletName: string;
  source: "stored" | "staff_profile" | "business_member" | "assigned" | "fallback";
}

/**
 * Resolves active outlet for staff/cashier with strict 5-tier fallback priority:
 * 1. Pilihan cabang aktif di localStorage 'kebabschoicepos_active_outlet_id'
 * 2. staff_profiles.outlet_id untuk userId yang login
 * 3. Penugasan di outlets.settings (assigned_staff_ids / manager_user_id)
 * 4. Mencari di outlets di mana settings.assigned_staff_ids mengandung userId atau settings.manager_user_id === userId
 * 5. Fallback ke outlet pertama milik business_id
 */
export async function resolveActiveStaffOutlet(
  explicitUserId?: string,
): Promise<ResolvedStaffOutlet> {
  /**
   * Cache sesi perangkat (rilis 2.0.48).
   *
   * Poller notifikasi memanggil fungsi ini SETIAP tick, padahal hasilnya hanya
   * berubah saat kasir berpindah cabang (event `outlet:changed`) atau login.
   * Tanpa cache: 2-3 query `outlets` (kolom `settings` JSON) per 20 detik per
   * tablet — penyumbang Egress terbesar setelah foto base64.
   *
   * Key berisi uid + outlet pilihan di localStorage, jadi perubahan pilihan
   * langsung menghasilkan key baru walau TTL belum habis.
   */
  const storedKey =
    typeof window === "undefined"
      ? "-"
      : [
          localStorage.getItem("kebabschoicepos_selected_outlet_id") || "",
          localStorage.getItem("kebabschoicepos_active_outlet_id") || "",
        ].join("|");
  const key = `active-staff-outlet:${explicitUserId || "self"}:${storedKey}`;
  return cached<ResolvedStaffOutlet>(key, SESSION_CACHE_TTL_MS, () =>
    resolveActiveStaffOutletUncached(explicitUserId),
  );
}

async function resolveActiveStaffOutletUncached(
  explicitUserId?: string,
): Promise<ResolvedStaffOutlet> {
  let uid = explicitUserId;
  let userEmail: string | undefined;
  if (!uid) {
    try {
      const { data } = await supabase.auth.getUser();
      uid = data?.user?.id;
      userEmail = data?.user?.email?.toLowerCase();
    } catch {
      // ignore
    }
  } else {
    try {
      const { data } = await supabase.auth.getUser();
      if (data?.user?.id === uid) {
        userEmail = data?.user?.email?.toLowerCase();
      }
    } catch {
      // ignore
    }
  }

  // Helper: read stored POS outlet selection from localStorage (supports all 3 keys)
  const readStoredPosOutlet = (): { id: string; name?: string } | null => {
    if (typeof window === "undefined") return null;
    try {
      const selId =
        localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
        localStorage.getItem("kebabschoicepos_active_outlet_id");
      let activeObj: { id?: string; name?: string } | null = null;
      try {
        const rawObj = localStorage.getItem("kebabschoicepos_active_outlet");
        if (rawObj) activeObj = JSON.parse(rawObj);
      } catch {}

      const chosenId =
        selId && selId !== "all" && selId !== "default"
          ? selId
          : activeObj?.id && activeObj.id !== "all" && activeObj.id !== "default"
            ? activeObj.id
            : null;
      if (chosenId) {
        return {
          id: chosenId,
          name: activeObj?.id === chosenId ? activeObj?.name : undefined,
        };
      }
    } catch {}
    return null;
  };

  // Determine whether user is Owner or Admin early so Owner's branch selection in Masuk POS Kasir is respected first
  let isOwnerOrAdmin = false;
  let userBusinessIds: string[] = [];
  if (uid) {
    try {
      if (import.meta.env.DEV && typeof window !== "undefined") {
        const simRole = localStorage.getItem("kebabschoicepos_simulated_role");
        if (simRole === "owner" || simRole === "admin") isOwnerOrAdmin = true;
      }
      const [{ data: ownedBizList }, { data: memberRows }] = await Promise.all([
        supabase.from("businesses").select("id").eq("owner_id", uid),
        (supabase.from("business_members" as any) as any)
          .select("business_id, role")
          .eq("user_id", uid),
      ]);

      const bizSet = new Set<string>();
      for (const b of ownedBizList || []) {
        if (b?.id) {
          bizSet.add(b.id);
          isOwnerOrAdmin = true;
        }
      }
      for (const m of (memberRows as any[]) || []) {
        if (m?.business_id) bizSet.add(m.business_id);
        if (m?.role === "owner" || m?.role === "admin") isOwnerOrAdmin = true;
      }
      userBusinessIds = Array.from(bizSet);
    } catch {
      // ignore
    }
  }

  // Owner/Admin Priority: Always respect the branch explicitly chosen in Masuk POS Kasir / header switcher
  if (isOwnerOrAdmin) {
    const stored = readStoredPosOutlet();
    if (stored?.id) {
      try {
        let q = supabase.from("outlets").select("id, name, business_id").eq("id", stored.id);
        if (userBusinessIds.length > 0) {
          q = q.in("business_id", userBusinessIds);
        }
        const { data: out } = await q.maybeSingle();
        if (out) {
          return {
            outletId: out.id,
            outletName: out.name,
            source: "stored",
          };
        }
      } catch {}
    }
  }

  // Tier 0: Direct Outlet Device Account check (Always strictly binds non-owner device accounts to their outlet)
  if (!isOwnerOrAdmin && (uid || userEmail)) {
    try {
      let devQuery = supabase
        .from("outlets")
        .select("id, name, settings")
        .order("created_at", { ascending: true });
      if (userBusinessIds.length > 0) {
        devQuery = devQuery.in("business_id", userBusinessIds);
      }
      const { data: allOutlets } = await devQuery;

      if (allOutlets && allOutlets.length > 0) {
        const matchedOutlet = allOutlets.find((o: any) => {
          const s = o.settings;
          if (!s || typeof s !== "object") return false;
          if (userEmail && s.outlet_login_email && s.outlet_login_email.toLowerCase() === userEmail) {
            return true;
          }
          if (userEmail && s.outlet_login_account?.email && s.outlet_login_account.email.toLowerCase() === userEmail) {
            return true;
          }
          if (uid && s.outlet_login_account?.user_id === uid) {
            return true;
          }
          return false;
        });

        if (matchedOutlet) {
          return {
            outletId: matchedOutlet.id,
            outletName: matchedOutlet.name,
            source: "assigned",
          };
        }
      }
    } catch {
      // ignore
    }
  }

  // For non-owner staff (Cashier/Staff), STRICTLY check database assignment first
  if (uid && !isOwnerOrAdmin) {
      // Tier 1 (Staff Priority): Check staff_profiles table
      try {
        const { data: staffRow } = await supabase
          .from("staff_profiles" as any)
          .select("outlet_id, outlets:outlets(id, name)")
          .or(`user_id.eq.${uid},id.eq.${uid}`)
          .not("outlet_id", "is", null)
          .limit(1)
          .maybeSingle();

        if (staffRow && (staffRow as any).outlet_id) {
          const targetId = (staffRow as any).outlet_id;
          const outName =
            (staffRow as any).outlets?.name ||
            (await supabase.from("outlets").select("name").eq("id", targetId).maybeSingle()).data?.name ||
            "Outlet";
          return {
            outletId: targetId,
            outletName: outName,
            source: "staff_profile",
          };
        }
      } catch {
        // ignore schema missing
      }

      // Tier 2 (Staff Priority): Search in outlets where settings.assigned_staff_ids contains uid or settings.manager_user_id === uid
      try {
        let assignQuery = supabase
          .from("outlets")
          .select("id, name, settings")
          .order("created_at", { ascending: true });
        if (userBusinessIds.length > 0) {
          assignQuery = assignQuery.in("business_id", userBusinessIds);
        }
        const { data: allOutlets } = await assignQuery;

        if (allOutlets && allOutlets.length > 0) {
          const matched = allOutlets.find((o: any) => {
            const s = o.settings;
            if (!s || typeof s !== "object") return false;
            if (s.manager_user_id === uid) return true;
            if (Array.isArray(s.assigned_staff_ids) && s.assigned_staff_ids.includes(uid)) return true;
            return false;
          });

          if (matched) {
            return {
              outletId: matched.id,
              outletName: matched.name,
              source: "assigned",
            };
          }
        }
      } catch {
        // ignore
      }
  }

  // Tier 4: For Owner/Admin or staff without explicit assigned outlet, check active outlet selection in localStorage
  const storedFallback = readStoredPosOutlet();
  if (storedFallback?.id) {
    try {
      let q = supabase.from("outlets").select("id, name").eq("id", storedFallback.id);
      if (userBusinessIds.length > 0) {
        q = q.in("business_id", userBusinessIds);
      }
      const { data: out } = await q.maybeSingle();
      if (out) {
        return {
          outletId: out.id,
          outletName: out.name,
          source: "stored",
        };
      }
    } catch {
      // ignore
    }
  }

  // Tier 5: Fallback to first non-archived outlet belonging strictly to the user's business
  try {
    let fallbackQuery = supabase
      .from("outlets")
      .select("id, name, settings")
      .order("created_at", { ascending: true });
    if (userBusinessIds.length > 0) {
      fallbackQuery = fallbackQuery.in("business_id", userBusinessIds);
    }
    const { data: candidateOutlets } = await fallbackQuery;
    const firstOutlet = (candidateOutlets || []).find((o) => !isOutletDeletedOrArchived(o));

    if (firstOutlet) {
      return {
        outletId: firstOutlet.id,
        outletName: firstOutlet.name,
        source: "fallback",
      };
    }
  } catch {
    // ignore
  }

  return {
    outletId: "default",
    outletName: "Outlet Utama",
    source: "fallback",
  };
}

export async function patchOutletSettings(
  outletId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!outletId) throw new Error("Outlet ID wajib disertakan");
  const { data: row, error: readErr } = await supabase
    .from("outlets")
    .select("settings")
    .eq("id", outletId)
    .maybeSingle();
  if (readErr) throw readErr;

  const curr: Record<string, unknown> =
    row?.settings && typeof row.settings === "object" && !Array.isArray(row.settings)
      ? { ...(row.settings as Record<string, unknown>) }
      : {};
  const merged = { ...curr, ...patch };

  const { error: updErr } = await supabase
    .from("outlets")
    .update({ settings: merged as Json, updated_at: new Date().toISOString() })
    .eq("id", outletId);
  if (updErr) throw updErr;
  return merged;
}

