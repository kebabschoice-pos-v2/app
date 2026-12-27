import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "@/lib/i18n";
import {
  Wallet,
  Clock,
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  Plus,
  Receipt,
  User,
  Store,
  Calendar,
  Users,
  Eye,
  EyeOff,
  ShieldCheck,
  ChevronDown,
  Loader2,
  Printer,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { cacheOutletCatalog, isOnline } from "@/services/offline-sync.service";
import { isLikelyNetworkError } from "@/lib/network-errors";
import { queueOfflineCashMovement } from "@/services/offline-sync-operations";
import {
  queueOfflineShiftCloseFromTablet,
  queueOfflineShiftOpenFromTablet,
} from "@/services/pos-shift-remote.service";
import {
  getOutletList,
  resolveActiveStaffOutlet,
  resolveCurrentBusinessIds,
} from "@/services/outlet.service";
import { resolveActivePosOutletName } from "@/lib/receipt-settings-cache";
import {
  readInitialShiftContext,
  resolveShiftContextOnDemand,
  type InitialShiftContext,
} from "@/lib/pos-shift-context";
import { resolveTenantScope } from "@/lib/tenant-scope";
import { pushEvents } from "@/services/push-notifications.service";
import { DEFAULT_OWNER_NOTIFICATION_PREFS } from "@/lib/owner-notification-preferences";

export { readInitialShiftContext, resolveShiftContextOnDemand, type InitialShiftContext };
import { getTodayOutletRoster, getStaffShifts, type StaffShift } from "@/services/hr.service";
import { getStaffList, isOwnerAccount, isOutletDeviceAccount, type StaffItem } from "@/services/staff.service";
import { formatRupiahInput, parseNumberFromDots } from "@/lib/input-formatters";
import { cn } from "@/lib/utils";
import { createPosShiftReportImage } from "@/lib/pos-shift-report-image";
import { collectShiftOperationalData, type ShiftOperationalBundle } from "@/lib/pos-shift-operational";
import { formatReceiptStoreTitle } from "@/lib/receipt-format";
import { encodeEscPosShiftCloseReport } from "@/lib/pos-shift-report-escpos";
import { sendToNativeBluetoothPrinter, sendToRawBT } from "@/services/thermal-printer.service";
import { sharePngFile } from "@/lib/image-share";
import { getCachedOutletOperationalConfig } from "@/lib/outlet-operational-config";
import {
  shouldAllowCashCountReveal,
  shouldShowCashDifferenceInCloseModal,
  shouldShowExpectedCashInCloseModal,
} from "@/lib/blind-close-shift";
import { SHIFT_SALES_POLL_INTERVAL_MS } from "@/lib/egress-budget";

interface CashMovement {
  id: string;
  shiftId: string;
  type: "in" | "out";
  amount: number;
  notes: string;
  timestamp: string;
  syncStatus?: "synced" | "pending";
}

interface PosShift {
  id: string;
  cashierName: string;
  cashierId?: string;
  teamMembers?: string;
  outletName: string;
  outletId?: string;
  startingCash: number;
  startTime: string;
  endTime?: string;
  status: "open" | "closed";
  cashSales: number;
  /** Total revenue (cash + non-cash), calculated for display from paid orders. */
  totalSales?: number;
  /** Number of paid orders in the shift, calculated for display. */
  totalOrders?: number;
  totalCashIn: number;
  totalCashOut: number;
  expectedEndingCash: number;
  actualEndingCash?: number;
  cashDifference?: number;
  notes?: string;
}

const STORAGE_ACTIVE_SHIFT = "kebabschoicepos_active_shift";
const STORAGE_MOVEMENTS = "kebabschoicepos_cash_movements";
const STORAGE_HISTORY = "kebabschoicepos_shift_history";
const ORDER_REVERSAL_MARKER = "[REVERSAL]";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * On-demand async resolver for `business_id` + active `outlet_id` / `outletName`.
 * Invoked automatically if user taps "Buka Shift" while initial async queries are still loading.
 */
export async function resolveShiftBusinessAndOutlet(params?: {
  snapshot?: any;
  currentBusinessId?: string | null;
  currentOutletId?: string | null;
  currentOutletName?: string | null;
  customResolver?: () => Promise<{
    businessId?: string | null;
    outletId?: string | null;
    outletName?: string | null;
    userId?: string | null;
  }>;
}): Promise<{
  businessId: string | null;
  outletId: string | null;
  outletName: string;
  userId: string | null;
}> {
  const syncCtx = readInitialShiftContext(params?.snapshot);
  let resolvedBid: string | null = isValidUuid(params?.currentBusinessId)
    ? params!.currentBusinessId!
    : syncCtx.businessId;
  let resolvedOid: string | null = isValidUuid(params?.currentOutletId)
    ? params!.currentOutletId!
    : syncCtx.outletId;
  let resolvedOname: string =
    resolveActivePosOutletName(params?.currentOutletName, resolvedOid) ||
    syncCtx.outletName ||
    "Outlet Utama";
  let resolvedUid: string | null = null;

  if (params?.customResolver) {
    const customRes = await params.customResolver();
    if (isValidUuid(customRes?.businessId)) resolvedBid = customRes.businessId!;
    if (customRes?.outletId) resolvedOid = customRes.outletId;
    if (customRes?.outletName) resolvedOname = customRes.outletName;
    if (customRes?.userId) resolvedUid = customRes.userId;
    return {
      businessId: resolvedBid,
      outletId: resolvedOid,
      outletName: resolvedOname,
      userId: resolvedUid,
    };
  }

  try {
    const effSession = await resolveEffectiveSession().catch(() => null);
    let authUser: any = effSession?.user || null;
    if (!authUser) {
      const { data } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
      authUser = data?.user || null;
    }
    if (authUser?.id) {
      resolvedUid = authUser.id;
    }

    if (!resolvedOid || resolvedOid === "default" || resolvedOid === "all") {
      try {
        const staffOut = await resolveActiveStaffOutlet(authUser?.id);
        if (staffOut?.outletId && staffOut.outletId !== "default" && staffOut.outletId !== "all") {
          resolvedOid = staffOut.outletId;
        }
        if (staffOut?.outletName && staffOut.outletName !== "Outlet Utama") {
          resolvedOname = staffOut.outletName;
        }
      } catch {}
    }

    if (resolvedOid && isValidUuid(resolvedOid)) {
      try {
        const { data: outRow } = await supabase
          .from("outlets")
          .select("id, name, business_id")
          .eq("id", resolvedOid)
          .maybeSingle();
        if (outRow?.name) {
          resolvedOname = outRow.name;
        }
        // `outlets.business_id` adalah sumber kebenaran: business_id lama dari
        // localStorage/SWR (mis. bisnis arsip yang sudah dihapus) tidak boleh menang.
        if (isValidUuid(outRow?.business_id)) {
          if (resolvedBid && resolvedBid !== outRow.business_id) {
            console.warn(
              `[PosShift] business_id ${resolvedBid} tidak cocok dengan outlet ${outRow.id}; memakai ${outRow.business_id}.`,
            );
          }
          resolvedBid = outRow.business_id;
        }
      } catch {}
    }

    if (!resolvedBid) {
      try {
        const { primaryId } = await resolveCurrentBusinessIds(undefined, resolvedOid);
        if (isValidUuid(primaryId)) {
          resolvedBid = primaryId;
        }
      } catch {}
    }

    if (typeof window !== "undefined") {
      if (isValidUuid(resolvedBid)) {
        try {
          localStorage.setItem("kebabschoicepos_active_business_id", resolvedBid);
        } catch {}
      }
      if (isValidUuid(resolvedOid)) {
        try {
          localStorage.setItem("kebabschoicepos_active_outlet_id", resolvedOid);
          localStorage.setItem("kebabschoicepos_selected_outlet_id", resolvedOid);
          localStorage.setItem(
            "kebabschoicepos_active_outlet",
            JSON.stringify({
              id: resolvedOid,
              name: resolvedOname,
              outlet_name: resolvedOname,
              business_id: resolvedBid,
            }),
          );
        } catch {}
      }
    }
  } catch (err) {
    console.warn("[PosShift] resolveShiftBusinessAndOutlet warning:", err);
  }

  return {
    businessId: resolvedBid,
    outletId: resolvedOid,
    outletName: resolvedOname,
    userId: resolvedUid,
  };
}

function getShiftStorageKey(outletId?: string | null) {
  return outletId && outletId !== "all" && outletId !== "default"
    ? `kebabschoicepos_active_shift_${outletId}`
    : STORAGE_ACTIVE_SHIFT;
}

function getMovementsStorageKey(outletId?: string | null) {
  return outletId && outletId !== "all" && outletId !== "default"
    ? `kebabschoicepos_cash_movements_${outletId}`
    : STORAGE_MOVEMENTS;
}

function getHistoryStorageKey(outletId?: string | null) {
  return outletId && outletId !== "all" && outletId !== "default"
    ? `kebabschoicepos_shift_history_${outletId}`
    : STORAGE_HISTORY;
}

function formatRupiah(amount: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

function wibDateKey(value: string | Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function PosShiftCashPage({ snapshot }: { snapshot?: any } = {}) {
  const { t } = useTranslation();
  const initialCtx = useMemo(() => readInitialShiftContext(snapshot), []);
  const [activeShift, setActiveShift] = useState<PosShift | null>(null);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [shiftHistory, setShiftHistory] = useState<PosShift[]>([]);
  const [shiftHistoryReady, setShiftHistoryReady] = useState(false);
  const [closedShiftForReport, setClosedShiftForReport] = useState<PosShift | null>(null);
  const [closedShiftOperatingData, setClosedShiftOperatingData] = useState<ShiftOperationalBundle | null>(null);
  const [isSharingShiftReport, setIsSharingShiftReport] = useState(false);
  const [isShiftHistoryOpen, setIsShiftHistoryOpen] = useState(false);
  const [historyPeriod, setHistoryPeriod] = useState<"today" | "7days" | "30days" | "custom">("today");
  const [historyStartDate, setHistoryStartDate] = useState("");
  const [historyEndDate, setHistoryEndDate] = useState("");
  const [historyVisibleCount, setHistoryVisibleCount] = useState(10);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [openShiftCount, setOpenShiftCount] = useState(0);
  const [dbOpenShiftHint, setDbOpenShiftHint] = useState<PosShift | null>(null);

  // DB Identifiers — initialized synchronously from SWR snapshot / matchedOutletAccount / localStorage
  const [userId, setUserId] = useState<string | null>(null);
  const [businessId, setBusinessId] = useState<string | null>(() => initialCtx.businessId);
  const [outletId, setOutletId] = useState<string | null>(() => initialCtx.outletId);
  const [isOpeningShift, setIsOpeningShift] = useState(false);
  const isOpeningShiftRef = useRef(false);
  const shiftInitPromiseRef = useRef<Promise<{
    businessId: string | null;
    outletId: string | null;
    outletName: string;
    userId: string | null;
  }> | null>(null);

  // Opening shift modal/form states
  const [cashierName, setCashierName] = useState("Kasir");
  const [outletName, setOutletName] = useState(() => initialCtx.outletName || "Outlet Utama");

  // Keep businessId / outlet in sync if parent SWR snapshot finishes hydrating after mount
  useEffect(() => {
    const hydrated = readInitialShiftContext(snapshot);
    if (hydrated.businessId && !businessId) {
      setBusinessId(hydrated.businessId);
    }
    if (hydrated.outletId && (!outletId || outletId === "default")) {
      setOutletId(hydrated.outletId);
    }
    if (
      hydrated.outletName &&
      hydrated.outletName !== "Outlet Utama" &&
      (!outletName || outletName === "Outlet Utama")
    ) {
      setOutletName(hydrated.outletName);
    }
  }, [snapshot?.businessId, snapshot?.assignedOutletId, snapshot?.outlets]);
  const [startingCashInput, setStartingCashInput] = useState("200.000");
  const [teamMembersInput, setTeamMembersInput] = useState("");
  const [todayRoster, setTodayRoster] = useState<{
    morningStaff: string[];
    nightStaff: string[];
    offOrLeaveStaff: { name: string; status: "OFF" | "SAKIT" | "IZIN"; note?: string }[];
  } | null>(null);
  const [branchStaffList, setBranchStaffList] = useState<StaffItem[]>([]);
  const [masterShifts, setMasterShifts] = useState<StaffShift[]>([]);

  // Available companion crew options: all branch crew & today's roster EXCEPT the selected cashier
  const availableCompanionCrew = useMemo(() => {
    const activeCashierLower = cashierName.trim().toLowerCase();
    const seen = new Set<string>();
    const list: Array<{ name: string; role?: string; shiftTag?: "Pagi" | "Malam" }> = [];

    const addCandidate = (rawName: string, role?: string) => {
      const clean = String(rawName || "").trim();
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (lower === "iky" || lower === "owner" || String(role || "").toLowerCase() === "owner") return;
      if (lower === activeCashierLower || seen.has(lower)) return;
      seen.add(lower);
      const isMorning = todayRoster?.morningStaff.includes(clean);
      const isNight = todayRoster?.nightStaff.includes(clean);
      list.push({
        name: clean,
        role,
        shiftTag: isMorning ? "Pagi" : isNight ? "Malam" : undefined,
      });
    };

    branchStaffList.forEach((st) => addCandidate(st.name, st.role));
    (todayRoster?.morningStaff || []).forEach((n) => addCandidate(n));
    (todayRoster?.nightStaff || []).forEach((n) => addCandidate(n));
    return list;
  }, [branchStaffList, todayRoster, cashierName]);

  // Parsed companion crew array (always excluding the selected cashier)
  const selectedCompanionList = useMemo(() => {
    const activeCashierLower = cashierName.trim().toLowerCase();
    return teamMembersInput
      .split(",")
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && s.toLowerCase() !== activeCashierLower);
  }, [teamMembersInput, cashierName]);

  // Ensure selected cashier is automatically removed from companion crew when cashier changes
  useEffect(() => {
    const activeCashierLower = cashierName.trim().toLowerCase();
    if (!activeCashierLower) return;
    setTeamMembersInput((prev) => {
      if (!prev.trim()) return prev;
      const filtered = prev
        .split(",")
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s.toLowerCase() !== activeCashierLower);
      const joined = filtered.join(", ");
      return joined === prev ? prev : joined;
    });
  }, [cashierName]);

  const toggleCompanionMember = (memberName: string) => {
    const targetLower = memberName.trim().toLowerCase();
    const exists = selectedCompanionList.some((n) => n.toLowerCase() === targetLower);
    const nextList = exists
      ? selectedCompanionList.filter((n) => n.toLowerCase() !== targetLower)
      : [...selectedCompanionList, memberName.trim()];
    setTeamMembersInput(nextList.join(", "));
  };

  useEffect(() => {
    getStaffShifts().then(setMasterShifts).catch(() => {});
    const handleShiftsUpdate = () => {
      getStaffShifts().then(setMasterShifts).catch(() => {});
    };
    window.addEventListener("hr:shifts-updated", handleShiftsUpdate);
    return () => window.removeEventListener("hr:shifts-updated", handleShiftsUpdate);
  }, []);

  // Cash movement form states
  const [movementType, setMovementType] = useState<"in" | "out">("in");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementNotes, setMovementNotes] = useState("");

  // Closing shift form states (Blind Cash Count)
  const [actualCashInput, setActualCashInput] = useState("");
  const [closingNotes, setClosingNotes] = useState("");
  const [isClosingModalOpen, setIsClosingModalOpen] = useState(false);
  const [isCountRevealed, setIsCountRevealed] = useState(false);
  const [isScheduleAccordionOpen, setIsScheduleAccordionOpen] = useState(false);

  // Load shifts and user details on mount and whenever active POS branch changes
  const [outletReloadTick, setOutletReloadTick] = useState(0);
  const [outletNameMap, setOutletNameMap] = useState<Record<string, string>>({});

  const outletOperational = useMemo(
    () => getCachedOutletOperationalConfig(outletId),
    [outletId, outletReloadTick],
  );
  const enableBlindClose = outletOperational.enable_blind_close;
  const showExpectedCash = shouldShowExpectedCashInCloseModal(enableBlindClose);
  const showCashDifference = shouldShowCashDifferenceInCloseModal(enableBlindClose);
  const allowCashReveal = shouldAllowCashCountReveal(enableBlindClose);

  useEffect(() => {
    const handleOutletChanged = (e: any) => {
      if (e?.detail?.outletName) {
        setOutletName(String(e.detail.outletName));
      }
      if (e?.detail?.outletId) {
        setOutletId(String(e.detail.outletId));
      }
      setActiveShift(null);
      setOutletReloadTick((prev) => prev + 1);
    };
    window.addEventListener("outlet:changed", handleOutletChanged);
    return () => window.removeEventListener("outlet:changed", handleOutletChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    // 1. Initial quick load from local storage (strictly matching active outlet if selected)
    try {
      const currentStoredOid =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
            localStorage.getItem("kebabschoicepos_active_outlet_id")
          : null;
      const savedActive =
        (currentStoredOid ? localStorage.getItem(getShiftStorageKey(currentStoredOid)) : null) ||
        localStorage.getItem(STORAGE_ACTIVE_SHIFT);
      if (savedActive) {
        const parsedShift = JSON.parse(savedActive);
        if (
          parsedShift.status === "open" &&
          (!currentStoredOid ||
            currentStoredOid === "all" ||
            !parsedShift.outletId ||
            parsedShift.outletId === currentStoredOid)
        ) {
          setActiveShift(parsedShift);
        } else {
          setActiveShift(null);
        }
      }
      const movKey = getMovementsStorageKey(currentStoredOid);
      const savedMovements = (currentStoredOid ? localStorage.getItem(movKey) : null) || localStorage.getItem(STORAGE_MOVEMENTS);
      if (savedMovements) {
        const parsedMovs = JSON.parse(savedMovements);
        setMovements(
          Array.isArray(parsedMovs)
            ? parsedMovs.filter((m: any) => !currentStoredOid || currentStoredOid === "all" || !m.outlet_id || m.outlet_id === currentStoredOid)
            : []
        );
      }
      const histKey = getHistoryStorageKey(currentStoredOid);
      const savedHistory = (currentStoredOid ? localStorage.getItem(histKey) : null) || localStorage.getItem(STORAGE_HISTORY);
      if (savedHistory) {
        const parsedHist = JSON.parse(savedHistory);
        setShiftHistory(
          Array.isArray(parsedHist)
            ? parsedHist.filter((h: any) => !currentStoredOid || currentStoredOid === "all" || !h.outletId || h.outletId === currentStoredOid)
            : []
        );
      }
    } catch (e) {
      console.error("Failed to parse shift storage:", e);
    }

    // 2. Fetch authenticated user, business, and strict active outlet resolution
    const initTask = (async () => {
      const effSession = await resolveEffectiveSession().catch(() => null);
      let activeUser: any = effSession?.user || null;
      if (!activeUser) {
        const { data } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        activeUser = data?.user || null;
      }

      const fallbackCtx = readInitialShiftContext(snapshot);
      let finalBid: string | null = fallbackCtx.businessId;
      let finalOid: string | null = fallbackCtx.outletId || "default";
      let finalOname: string = fallbackCtx.outletName || "Outlet Utama";
      let finalUid: string | null = activeUser?.id || null;

      if (activeUser) {
        setUserId(activeUser.id);
        const emailName = activeUser.email?.split("@")[0] || "Kasir";

        // Fetch Profile
        const { data: prof } = await supabase
          .from("profiles")
          .select("display_name")
          .eq("user_id", activeUser.id)
          .maybeSingle();

        const resolvedCashier =
          prof?.display_name || emailName.charAt(0).toUpperCase() + emailName.slice(1);

        // Fetch User's Business ID (respecting active business in localStorage if owned/membered)
        const [{ data: ownedBusList }, { data: memBusList }] = await Promise.all([
          supabase
            .from("businesses")
            .select("id")
            .eq("owner_id", activeUser.id)
            .order("created_at", { ascending: true }),
          supabase
            .from("business_members")
            .select("business_id, role")
            .eq("user_id", activeUser.id),
        ]);
        const isCurrentUserOwner =
          (Array.isArray(ownedBusList) && ownedBusList.length > 0) ||
          (memBusList || []).some((m: any) => String(m?.role || "").toLowerCase() === "owner") ||
          (typeof window !== "undefined" &&
            localStorage.getItem("kebabschoicepos_user_role") === "owner");

        // Owner can enter POS to monitor/inspect without becoming the default shift cashier
        if (!isCurrentUserOwner && resolvedCashier.trim().toLowerCase() !== "iky") {
          setCashierName(resolvedCashier);
        }

        const bizIds = Array.from(
          new Set([
            ...(ownedBusList || []).map((b) => b.id),
            ...(memBusList || []).map((m) => m.business_id),
          ].filter(Boolean)),
        );
        const savedBid =
          typeof window !== "undefined"
            ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
            : "";
        let resolvedBid: string | undefined =
          (savedBid && (bizIds.length === 0 || bizIds.includes(savedBid))
            ? savedBid
            : bizIds[0]) ||
          fallbackCtx.businessId ||
          undefined;

        // Resolve Active Outlet using strict isolation + Owner localStorage active branch override
        const resolvedStaffOutlet = await resolveActiveStaffOutlet(activeUser.id);
        let resolvedOid =
          resolvedStaffOutlet.outletId && resolvedStaffOutlet.outletId !== "default"
            ? resolvedStaffOutlet.outletId
            : fallbackCtx.outletId || "default";
        let resolvedOname =
          resolvedStaffOutlet.outletName && resolvedStaffOutlet.outletName !== "Outlet Utama"
            ? resolvedStaffOutlet.outletName
            : fallbackCtx.outletName || "Outlet Utama";

        // Load outlet map for resolving historical outlet names reliably
        const allUserOutlets = await getOutletList().catch(() => []);
        const oMap: Record<string, string> = {};
        for (const o of allUserOutlets) {
          if (o?.id && (o.name || o.outlet_name)) {
            oMap[o.id] = o.name || o.outlet_name;
          }
          if (!resolvedBid && o?.id === resolvedOid && isValidUuid(o.business_id)) {
            resolvedBid = o.business_id;
          }
        }
        setOutletNameMap(oMap);

        if (resolvedOid && oMap[resolvedOid]) {
          resolvedOname = oMap[resolvedOid]!;
        }

        if (resolvedOid && resolvedOid !== "default" && resolvedOid !== "all") {
          try {
            const { data: outRow } = await supabase
              .from("outlets")
              .select("id, name, business_id")
              .eq("id", resolvedOid)
              .maybeSingle();
            if (outRow?.name) {
              resolvedOname = outRow.name;
              oMap[outRow.id] = outRow.name;
            }
            if (outRow?.business_id) {
              resolvedBid = outRow.business_id;
            }
          } catch {}
        }

        if (!resolvedBid) {
          try {
            const { primaryId } = await resolveCurrentBusinessIds(undefined, resolvedOid);
            if (isValidUuid(primaryId)) {
              resolvedBid = primaryId;
            }
          } catch {}
        }

        if (resolvedBid) {
          setBusinessId(resolvedBid);
          finalBid = resolvedBid;
          if (typeof window !== "undefined") {
            try {
              localStorage.setItem("kebabschoicepos_active_business_id", resolvedBid);
            } catch {}
          }
        }
        setOutletId(resolvedOid);
        setOutletName(resolvedOname);
        finalOid = resolvedOid;
        finalOname = resolvedOname;

        // Load today's staff roster from HR service (strictly excluding Owner)
        getTodayOutletRoster(resolvedOid).then((roster) => {
          const cleanRoster = {
            morningStaff: (roster.morningStaff || []).filter(
              (n) => n && n.trim().toLowerCase() !== "iky" && n.trim().toLowerCase() !== "owner",
            ),
            nightStaff: (roster.nightStaff || []).filter(
              (n) => n && n.trim().toLowerCase() !== "iky" && n.trim().toLowerCase() !== "owner",
            ),
            offOrLeaveStaff: (roster.offOrLeaveStaff || []).filter(
              (o) =>
                o?.name &&
                o.name.trim().toLowerCase() !== "iky" &&
                o.name.trim().toLowerCase() !== "owner",
            ),
          };
          setTodayRoster(cleanRoster);
          setTeamMembersInput((prev) => {
            if (prev.trim()) return prev;
            const currentHour = new Date().getHours();
            if (currentHour < 15 && cleanRoster.morningStaff.length > 0) {
              return cleanRoster.morningStaff.join(", ");
            } else if (currentHour >= 15 && cleanRoster.nightStaff.length > 0) {
              return cleanRoster.nightStaff.join(", ");
            }
            return prev;
          });
        });

        // Load operational branch staff for quick cashier picker (strictly excluding Owner)
        getStaffList()
          .then((list) => {
            const combinedStaff: StaffItem[] = [...list];
            const seenNames = new Set(combinedStaff.map((s) => s.name.trim().toLowerCase()));
            for (const o of allUserOutlets) {
              if (resolvedOid && resolvedOid !== "all" && resolvedOid !== "default" && o.id !== resolvedOid) {
                continue;
              }
              const sObj = (o.settings && typeof o.settings === "object" ? o.settings : {}) as any;
              const rosterArr: any[] = Array.isArray(sObj.outlet_staff_roster) ? sObj.outlet_staff_roster : [];
              for (const emp of rosterArr) {
                if (isOwnerAccount(emp) || isOutletDeviceAccount(emp)) continue;
                const nm = String(emp.name || emp.full_name || "").trim();
                if (!nm || nm.toLowerCase() === "iky" || seenNames.has(nm.toLowerCase())) continue;
                seenNames.add(nm.toLowerCase());
                combinedStaff.push({
                  id: emp.id || emp.user_id || `emp-${o.id}-${nm}`,
                  user_id: emp.user_id || emp.id || `emp-${o.id}-${nm}`,
                  name: nm,
                  email: emp.email || "",
                  avatar_url: emp.avatar_url || null,
                  role: (emp.role as any) || "cashier",
                  outlet: o.name || resolvedOname,
                  outlet_name: o.name || resolvedOname,
                  outlet_id: o.id,
                  outlet_code: o.code || "",
                  created_at: emp.created_at || new Date().toISOString(),
                  status: "active",
                });
              }
            }

            const filtered = combinedStaff.filter(
              (s) =>
                !isOwnerAccount(s) &&
                s.name.trim().toLowerCase() !== "iky" &&
                (!s.outlet_id || s.outlet_id === resolvedOid || s.outlet_id === "all"),
            );
            setBranchStaffList(filtered);

            const savedCashier = localStorage.getItem("kebabschoicepos_active_cashier_name");
            const isSavedCashierValidStaff =
              savedCashier &&
              savedCashier.trim().toLowerCase() !== "iky" &&
              (!isCurrentUserOwner ||
                savedCashier.trim().toLowerCase() !== resolvedCashier.trim().toLowerCase()) &&
              filtered.some((st) => st.name.trim().toLowerCase() === savedCashier.trim().toLowerCase());

            if (isSavedCashierValidStaff && savedCashier) {
              setCashierName(savedCashier);
            } else if (filtered.length > 0) {
              const currentHour = new Date().getHours();
              getTodayOutletRoster(resolvedOid)
                .then((roster) => {
                  const scheduled = (
                    currentHour < 15
                      ? roster?.morningStaff || []
                      : roster?.nightStaff || []
                  ).filter((n) => n.trim().toLowerCase() !== "iky");
                  const match = filtered.find((st) => scheduled.includes(st.name));
                  if (match) {
                    setCashierName(match.name);
                  } else {
                    setCashierName(filtered[0]?.name || "");
                  }
                })
                .catch(() => {
                  setCashierName(filtered[0]?.name || "");
                });
            }
          })
          .catch(() => {});

        // Re-read local storage specifically for this outlet
        const outletSpecificShift = localStorage.getItem(getShiftStorageKey(resolvedOid));
        if (outletSpecificShift) {
          try {
            setActiveShift(JSON.parse(outletSpecificShift));
          } catch {}
        }

        // 3. Sync active shift from Supabase pos_shifts table strictly filtered by business_id & outlet_id
        if (resolvedBid) {
          try {
            let openShiftQuery = supabase
              .from("pos_shifts" as any)
              .select("*")
              .eq("business_id", resolvedBid)
              .eq("status", "open");

            if (resolvedOid && resolvedOid !== "default" && resolvedOid !== "all") {
              openShiftQuery = openShiftQuery.eq("outlet_id", resolvedOid);
            }

            let openShiftRows: any[] | null = null;
            try {
              const { data: ordRows, error: ordErr } = await openShiftQuery
                .order("start_time", { ascending: false })
                .limit(50);
              if (ordErr) throw ordErr;
              openShiftRows = ordRows;
            } catch {
              const { data: fallbackRows } = await openShiftQuery
                .order("created_at", { ascending: false })
                .limit(50);
              openShiftRows = fallbackRows;
            }

            setOpenShiftCount(openShiftRows?.length || 0);
            if (openShiftRows?.length) {
              const hintRow: any = openShiftRows[0];
              setDbOpenShiftHint({
                id: hintRow.id,
                cashierName: hintRow.cashier_name || resolvedCashier,
                cashierId: hintRow.cashier_id || hintRow.user_id,
                outletName: hintRow.outlet_name || resolvedOname,
                outletId: hintRow.outlet_id || resolvedOid,
                startingCash: Number(hintRow.opening_cash || hintRow.starting_cash) || 0,
                startTime: hintRow.start_time || hintRow.opened_at,
                status: "open",
                cashSales: Number(hintRow.cash_sales) || 0,
                totalCashIn: Number(hintRow.total_cash_in) || 0,
                totalCashOut: Number(hintRow.total_cash_out) || 0,
                expectedEndingCash: 0,
              });
            } else setDbOpenShiftHint(null);

            if (openShiftRows && openShiftRows.length > 0) {
              const row: any = openShiftRows[0];
              const startVal = Number(row.opening_cash || row.starting_cash) || 0;
              const cashSalesVal = Number(row.cash_sales) || 0;
              const cashInVal = Number(row.total_cash_in) || 0;
              const cashOutVal = Number(row.total_cash_out) || 0;
              const computedExp = startVal + cashSalesVal + cashInVal - cashOutVal;
              const liveShift: PosShift = {
                id: row.id,
                cashierName: row.cashier_name || resolvedCashier,
                cashierId: row.cashier_id || row.user_id,
                teamMembers: row.team_members || (row.notes?.startsWith("Kru:") ? row.notes : undefined),
                outletName: row.outlet_name || (row.outlet_id ? oMap[row.outlet_id] : null) || resolvedOname,
                outletId: row.outlet_id || resolvedOid,
                startingCash: startVal,
                startTime: row.start_time || row.opened_at,
                status: "open",
                cashSales: cashSalesVal,
                totalCashIn: cashInVal,
                totalCashOut: cashOutVal,
                expectedEndingCash: computedExp,
                notes: row.notes,
              };
              setActiveShift(liveShift);
              localStorage.setItem(getShiftStorageKey(resolvedOid), JSON.stringify(liveShift));
              localStorage.setItem(STORAGE_ACTIVE_SHIFT, JSON.stringify(liveShift));

              // Load cash movements for this shift (strictly business-scoped)
              const { data: movRows } = await supabase
                .from("cash_movements" as any)
                .select("*")
                .eq("business_id", resolvedBid)
                .eq("shift_id", row.id)
                .order("created_at", { ascending: false });

              if (movRows && movRows.length > 0) {
                const mappedMovs: CashMovement[] = movRows.map((m: any) => ({
                  id: m.id,
                  shiftId: m.shift_id,
                  type: m.type as "in" | "out",
                  amount: Number(m.amount) || 0,
                  notes: m.description || m.reason || "",
                  timestamp: m.created_at,
                }));
                setMovements(mappedMovs);
                localStorage.setItem(getMovementsStorageKey(resolvedOid), JSON.stringify(mappedMovs));
                localStorage.setItem(STORAGE_MOVEMENTS, JSON.stringify(mappedMovs));
              }
            }

            // Load recent closed shifts history from DB strictly filtered by business_id & outlet_id
            let historyQuery = supabase
              .from("pos_shifts" as any)
              .select("*")
              .eq("business_id", resolvedBid)
              .eq("status", "closed");

            if (resolvedOid && resolvedOid !== "default" && resolvedOid !== "all") {
              historyQuery = historyQuery.eq("outlet_id", resolvedOid);
            }

            let historyRows: any[] | null = null;
            try {
              const { data: histData, error: histErr } = await historyQuery
                .order("end_time", { ascending: false })
                .limit(200);
              if (histErr) throw histErr;
              historyRows = histData;
            } catch {
              const { data: fallbackHist } = await historyQuery
                .order("created_at", { ascending: false })
                .limit(200);
              historyRows = fallbackHist;
            }

            if (historyRows && historyRows.length > 0) {
              // Reconcile cash_in / cash_out for closed shifts directly from shift-scoped cash_movements
              // (excludes [REVERSAL] entries and eliminates stale unscoped ghost movements e.g. Syfa +Rp 100.000 discrepancy)
              const histShiftIds = historyRows.map((h: any) => h.id).filter(Boolean);
              const verifiedInByShift: Record<string, number> = {};
              const verifiedOutByShift: Record<string, number> = {};
              let verifiedMovementsLoaded = false;

              if (histShiftIds.length > 0) {
                try {
                  const { data: histMovRows, error: histMovErr } = await supabase
                    .from("cash_movements" as any)
                    .select("shift_id, type, amount, description")
                    .eq("business_id", resolvedBid)
                    .in("shift_id", histShiftIds);
                  if (!histMovErr && Array.isArray(histMovRows)) {
                    verifiedMovementsLoaded = true;
                    for (const m of histMovRows as any[]) {
                      const sid = m.shift_id;
                      if (!sid) continue;
                      const desc = String(m.description || "");
                      if (desc.startsWith(ORDER_REVERSAL_MARKER)) continue;
                      const amt = Number(m.amount) || 0;
                      if (m.type === "in") {
                        verifiedInByShift[sid] = (verifiedInByShift[sid] || 0) + amt;
                      } else if (m.type === "out") {
                        verifiedOutByShift[sid] = (verifiedOutByShift[sid] || 0) + amt;
                      }
                    }
                  }
                } catch {}
              }

              const mappedHistory: PosShift[] = historyRows.map((h: any) => {
                const startVal = Number(h.opening_cash || h.starting_cash) || 0;
                const cashSalesVal = Number(h.cash_sales) || 0;
                const cashInVal = verifiedMovementsLoaded
                  ? Number(verifiedInByShift[h.id] || 0)
                  : Number(h.total_cash_in) || 0;
                const cashOutVal = verifiedMovementsLoaded
                  ? Number(verifiedOutByShift[h.id] || 0)
                  : Number(h.total_cash_out) || 0;
                const expectedVal = startVal + cashSalesVal + cashInVal - cashOutVal;
                const actualVal =
                  h.actual_ending_cash !== null && h.actual_ending_cash !== undefined
                    ? Number(h.actual_ending_cash)
                    : h.ending_cash !== null && h.ending_cash !== undefined
                      ? Number(h.ending_cash)
                      : expectedVal;
                const diffVal = actualVal - expectedVal;
                const resolvedHistOutletName =
                  (h.outlet_name && String(h.outlet_name).trim()) ||
                  (h.outlet_id ? oMap[h.outlet_id] : null) ||
                  resolvedOname ||
                  "Outlet Utama";

                // Self-heal stale variance / total_cash_out in pos_shifts if DB had unscoped movement residue
                if (
                  verifiedMovementsLoaded &&
                  (Number(h.total_cash_in || 0) !== cashInVal ||
                    Number(h.total_cash_out || 0) !== cashOutVal ||
                    Number(h.expected_ending_cash || 0) !== expectedVal ||
                    Number(h.cash_difference || 0) !== diffVal)
                ) {
                  Promise.resolve(
                    supabase
                      .from("pos_shifts" as any)
                      .update({
                        total_cash_in: cashInVal,
                        total_cash_out: cashOutVal,
                        expected_ending_cash: expectedVal,
                        cash_difference: diffVal,
                      })
                      .eq("id", h.id),
                  ).catch(() => {});
                }

                return {
                  id: h.id,
                  cashierName: h.cashier_name || "Kasir",
                  cashierId: h.cashier_id || h.user_id,
                  teamMembers: h.team_members,
                  outletName: resolvedHistOutletName,
                  outletId: h.outlet_id || resolvedOid,
                  startingCash: startVal,
                  startTime: h.start_time || h.opened_at,
                  endTime: h.end_time || h.closed_at,
                  status: "closed",
                  cashSales: cashSalesVal,
                  totalCashIn: cashInVal,
                  totalCashOut: cashOutVal,
                  expectedEndingCash: expectedVal,
                  actualEndingCash: actualVal,
                  cashDifference: diffVal,
                  notes: h.notes,
                };
              });
              setShiftHistory(mappedHistory);
              localStorage.setItem(getHistoryStorageKey(resolvedOid), JSON.stringify(mappedHistory));
              localStorage.setItem(STORAGE_HISTORY, JSON.stringify(mappedHistory));
            } else {
              setShiftHistory([]);
            }
          } catch (dbShiftErr) {
            console.warn("[PosShift] Could not load from DB, using local state:", dbShiftErr);
          }
        }
      }

      return {
        businessId: finalBid,
        outletId: finalOid,
        outletName: finalOname,
        userId: finalUid,
      };
    })();

    shiftInitPromiseRef.current = initTask;
    initTask.finally(() => {
      if (!cancelled) setShiftHistoryReady(true);
    });
    initTask.catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [outletReloadTick]);

  // Live order sales during active shift (Cash vs Non-cash like QRIS/Transfer)
  const [liveCashSales, setLiveCashSales] = useState(0);
  const [liveNonCashSales, setLiveNonCashSales] = useState(0);
  const [liveOrderCount, setLiveOrderCount] = useState(0);
  const [hasLoadedLiveSales, setHasLoadedLiveSales] = useState(false);

  // Poll / sync sales_orders for active shift (strictly business_id + outlet_id + enum-safe status="paid")
  useEffect(() => {
    if (!activeShift?.startTime || !businessId) {
      setLiveCashSales(0);
      setLiveNonCashSales(0);
      setLiveOrderCount(0);
      setHasLoadedLiveSales(false);
      return;
    }

    const fetchShiftSales = async () => {
      try {
        // Use .eq("status", "paid") so Postgres enum public.order_status ('draft','paid','refunded','cancelled')
        // never rejects the query with "invalid input value for enum order_status: 'completed'"
        // Proyeksi ringan: hanya 3 kolom yang dipakai menjumlah kas/non-kas.
        // Dulu `select('*')` tiap 10 detik — order lengkap dengan metadata.
        let q = supabase
          .from("sales_orders")
          .select("id, total, payment_method")
          .eq("business_id", businessId)
          .eq("status", "paid")
          .gte("created_at", activeShift.startTime);

        const targetOid = activeShift.outletId || outletId;
        if (targetOid && targetOid !== "all" && targetOid !== "default") {
          q = q.eq("outlet_id", targetOid);
        }

        let { data: orders, error } = await q;

        // Safe fallback if a legacy schema uses a text status column with other paid labels
        if (error) {
          const fallbackQuery = (supabase.from("sales_orders") as any)
            .select("id, total, total_amount, payment_method, status")
            .eq("business_id", businessId)
            .gte("created_at", activeShift.startTime);
          const fallbackScoped =
            targetOid && targetOid !== "all" && targetOid !== "default"
              ? fallbackQuery.eq("outlet_id", targetOid)
              : fallbackQuery;
          const fallbackRes = await fallbackScoped;
          if (fallbackRes.error) throw fallbackRes.error;
          orders = (fallbackRes.data || []).filter((row: any) => {
            const st = String(row.status || "").toLowerCase();
            return st === "paid" || st === "completed";
          });
        }

        let cashSum = 0;
        let nonCashSum = 0;
        let count = 0;

        (orders || []).forEach((o: any) => {
          count++;
          const tot = Number((o as any).total ?? (o as any).total_amount ?? 0);
          const method = String(o.payment_method || "cash").toLowerCase();
          if (method === "cash" || method === "tunai") {
            cashSum += tot;
          } else {
            nonCashSum += tot;
          }
        });

        setLiveCashSales(cashSum);
        setLiveNonCashSales(nonCashSum);
        setLiveOrderCount(count);
        setHasLoadedLiveSales(true);
      } catch (err) {
        console.warn("[PosShift] fetchShiftSales warning:", err);
      }
    };

    fetchShiftSales();
    // 30 detik (dulu 10 detik) + skip saat layar mati: total shift tetap
    // terasa live, tetapi egress turun 3x. Order baru tetap memicu refresh
    // lewat event `order:created` di layar kasir.
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void fetchShiftSales();
    }, SHIFT_SALES_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [activeShift?.startTime, activeShift?.outletId, outletId, businessId]);

  // Compute live cash metrics for active shift
  const currentShiftMovements = useMemo(() => {
    if (!activeShift) return [];
    return movements.filter((m) => m.shiftId === activeShift.id);
  }, [movements, activeShift]);

  const totalCashIn = useMemo(() => {
    return currentShiftMovements
      .filter((m) => m.type === "in")
      .reduce((sum, m) => sum + m.amount, 0);
  }, [currentShiftMovements]);

  const totalCashOut = useMemo(() => {
    // Exclude refund/void reversal movements tagged with ORDER_REVERSAL_MARKER because
    // a refunded/voided order is no longer status="paid" and is already excluded from liveCashSales.
    return currentShiftMovements
      .filter(
        (m) =>
          m.type === "out" &&
          !String(m.notes || "").startsWith(ORDER_REVERSAL_MARKER),
      )
      .reduce((sum, m) => sum + m.amount, 0);
  }, [currentShiftMovements]);

  // Real Cash Sales: ALWAYS use liveCashSales from the database when online (never Math.max with cached shift.cashSales,
  // which would mask voids/refunds and hide real cash discrepancies!). Only fall back to cached cashSales when offline.
  const effectiveCashSales = useMemo(() => {
    if (isOnline() && hasLoadedLiveSales) {
      return liveCashSales;
    }
    if (!isOnline()) {
      return Number(activeShift?.cashSales) || 0;
    }
    return liveCashSales;
  }, [liveCashSales, hasLoadedLiveSales, activeShift?.cashSales]);

  // Expected Cash calculation:
  // Saldo Awal + Penjualan Cash + Cash In - Cash Out = Saldo Akhir
  /**
   * Shift revenue (cash + non-cash), and its order count.
   *
   * `cash_sales` alone is not revenue: a shift that took QRIS or transfer used
   * to close with `total_sales = 0`. Online, these come from the same live DB
   * query the cash figures use; offline they fall back to the cached shift.
   */
  const effectiveShiftTotalSales = useMemo(() => {
    if (isOnline() && hasLoadedLiveSales) return liveCashSales + liveNonCashSales;
    if (!isOnline()) return Number(activeShift?.totalSales) || 0;
    return liveCashSales + liveNonCashSales;
  }, [isOnline, hasLoadedLiveSales, liveCashSales, liveNonCashSales, activeShift?.totalSales]);

  const effectiveShiftOrderCount = useMemo(() => {
    if (isOnline() && hasLoadedLiveSales) return liveOrderCount;
    if (!isOnline()) return Number(activeShift?.totalOrders) || 0;
    return liveOrderCount;
  }, [isOnline, hasLoadedLiveSales, liveOrderCount, activeShift?.totalOrders]);
  const expectedEndingCash = useMemo(() => {
    if (!activeShift) return 0;
    const start = Number(activeShift.startingCash) || 0;
    return start + effectiveCashSales + totalCashIn - totalCashOut;
  }, [activeShift, effectiveCashSales, totalCashIn, totalCashOut]);

  // Handle Open Shift (DB Persistence + LocalStorage)
  const handleOpenShift = async () => {
    if (isOpeningShiftRef.current) return;
    if (activeShift) {
      toast.error("Shift sudah aktif. Tutup shift saat ini sebelum membuka shift baru.");
      return;
    }
    if (openShiftCount > 0 && dbOpenShiftHint) {
      setActiveShift(dbOpenShiftHint);
      localStorage.setItem(getShiftStorageKey(dbOpenShiftHint.outletId || outletId || "default"), JSON.stringify(dbOpenShiftHint));
      localStorage.setItem(STORAGE_ACTIVE_SHIFT, JSON.stringify(dbOpenShiftHint));
      toast.success("Shift terbuka dipulihkan dari server", {
        description: `${dbOpenShiftHint.cashierName} · ${new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" }).format(new Date(dbOpenShiftHint.startTime))} WIB`,
      });
      return;
    }
    if (openShiftCount > 0) {
      toast.error(
        "Ada shift terbuka di cabang ini. Muat ulang halaman atau gunakan tombol Lanjutkan Shift.",
      );
      return;
    }
    const startCash = parseNumberFromDots(startingCashInput);
    if (startCash < 0) {
      toast.error("Modal awal tidak valid");
      return;
    }

    isOpeningShiftRef.current = true;
    setIsOpeningShift(true);

    try {
      let resolvedBusinessId = businessId;
      let resolvedOutletId = outletId;
      let resolvedOutletName = outletName;
      let resolvedUserId = userId;

      // Jika businessId belum terisi saat tombol diketuk (mis. jaringan/async belum selesai),
      // otomatis tunggu inisialisasi aktif & jalankan resolver outlet + business_id terlebih dahulu!
      if (!isValidUuid(resolvedBusinessId)) {
        if (shiftInitPromiseRef.current) {
          try {
            const initRes = await shiftInitPromiseRef.current;
            if (isValidUuid(initRes?.businessId)) resolvedBusinessId = initRes.businessId;
            if (initRes?.outletId && initRes.outletId !== "default") {
              resolvedOutletId = initRes.outletId;
            }
            if (initRes?.outletName && initRes.outletName !== "Outlet Utama") {
              resolvedOutletName = initRes.outletName;
            }
            if (initRes?.userId) resolvedUserId = initRes.userId;
          } catch {}
        }

        if (!isValidUuid(resolvedBusinessId)) {
          const onDemand = await resolveShiftBusinessAndOutlet({
            snapshot,
            currentBusinessId: resolvedBusinessId,
            currentOutletId: resolvedOutletId,
            currentOutletName: resolvedOutletName,
          });
          if (isValidUuid(onDemand.businessId)) resolvedBusinessId = onDemand.businessId;
          if (onDemand.outletId && onDemand.outletId !== "default") {
            resolvedOutletId = onDemand.outletId;
          }
          if (onDemand.outletName && onDemand.outletName !== "Outlet Utama") {
            resolvedOutletName = onDemand.outletName;
          }
          if (onDemand.userId) resolvedUserId = onDemand.userId;
        }

        if (isValidUuid(resolvedBusinessId)) setBusinessId(resolvedBusinessId);
        if (resolvedOutletId) setOutletId(resolvedOutletId);
        if (resolvedOutletName) setOutletName(resolvedOutletName);
        if (resolvedUserId) setUserId(resolvedUserId);
      }

      // Final arbitration before the INSERT: `outlets.business_id` in the database is the
      // only authority. A business_id cached in localStorage for an archived/consolidated
      // business must never become `pos_shifts.business_id` again (that is exactly how the
      // stray open shift landed under 5fecce3d while the outlet belonged to eec6999f).
      try {
        const scope = await resolveTenantScope({
          businessId: resolvedBusinessId,
          outletId: resolvedOutletId,
        });
        if (isValidUuid(scope.businessId)) {
          if (resolvedBusinessId && resolvedBusinessId !== scope.businessId) {
            console.warn(
              `[PosShift] business_id ${resolvedBusinessId} diganti ${scope.businessId} sesuai outlet.business_id.`,
            );
          }
          resolvedBusinessId = scope.businessId;
        }
        if (scope.outletId && scope.outletId !== resolvedOutletId) {
          resolvedOutletId = scope.outletId;
        }
        if (scope.outletName && scope.outletName !== "Outlet Utama") {
          resolvedOutletName = scope.outletName;
        }
      } catch (scopeErr) {
        console.warn("[PosShift] Verifikasi tenant scope gagal, memakai nilai resolusi:", scopeErr);
      }

      if (!resolvedBusinessId) {
        toast.error("Bisnis belum terdeteksi. Muat ulang halaman lalu coba lagi.");
        return;
      }

      if (isValidUuid(resolvedBusinessId)) setBusinessId(resolvedBusinessId);
      if (resolvedOutletId) setOutletId(resolvedOutletId);
      if (resolvedOutletName) setOutletName(resolvedOutletName);

      const localShiftId = `shift-${Date.now()}`;
      let createdShiftId = localShiftId;
      let persistedToDatabase = false;
      const teamMembers = teamMembersInput.trim() || undefined;
      const startTimeIso = new Date().toISOString();
      const safeOutletUuid = isValidUuid(resolvedOutletId) ? resolvedOutletId : null;
      const safeUserUuid = isValidUuid(resolvedUserId) ? resolvedUserId : null;

      if (isOnline()) {
        try {
          const { data: inserted, error: insertErr } = await supabase
            .from("pos_shifts" as any)
            .insert({
              business_id: resolvedBusinessId,
              outlet_id: safeOutletUuid,
              cashier_id: safeUserUuid,
              cashier_name: cashierName,
              outlet_name: resolvedOutletName,
              opening_cash: startCash,
              start_time: startTimeIso,
              status: "open",
              cash_sales: 0,
              total_cash_in: 0,
              total_cash_out: 0,
              expected_ending_cash: startCash,
              notes: teamMembers ? `Kru: ${teamMembers}` : null,
            })
            .select("id")
            .maybeSingle();

          if (insertErr || !(inserted as any)?.id) {
            if (isLikelyNetworkError(insertErr)) {
              console.warn("[pos_shifts] Buka shift antre offline (jaringan):", insertErr?.message);
            } else {
              console.error("[pos_shifts] Gagal menyimpan buka shift ke database:", insertErr);
              toast.error("Gagal membuka shift di database", {
                description:
                  insertErr?.message ||
                  "Shift tidak dapat disimpan ke server. Periksa koneksi/izin lalu coba lagi.",
              });
              return;
            }
          }

          createdShiftId = (inserted as any).id;
          persistedToDatabase = true;
        } catch (err: any) {
          if (isOnline()) {
            toast.error("Gagal membuka shift di database", {
              description: err?.message || "Terjadi kesalahan saat menyimpan shift ke server.",
            });
            return;
          }
          console.warn("[pos_shifts] Offline fallback for open shift:", err);
        }
      }

      const newShift: PosShift = {
        id: createdShiftId,
        cashierName,
        cashierId: resolvedUserId || undefined,
        teamMembers,
        outletName: resolvedOutletName,
        outletId: resolvedOutletId || undefined,
        startingCash: startCash,
        startTime: startTimeIso,
        status: "open",
        cashSales: 0,
        totalCashIn: 0,
        totalCashOut: 0,
        expectedEndingCash: startCash,
        notes: teamMembers ? `Kru: ${teamMembers}` : undefined,
      };

      setActiveShift(newShift);
      localStorage.setItem(getShiftStorageKey(resolvedOutletId), JSON.stringify(newShift));
      localStorage.setItem(STORAGE_ACTIVE_SHIFT, JSON.stringify(newShift));
      localStorage.setItem("kebabschoicepos_active_cashier_name", cashierName);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("pos:cashier-changed", { detail: { cashierName } }));
        window.dispatchEvent(new CustomEvent("pos:shift-updated"));
      }

      // Cache catalog outlet (menu, kategori, varian) ke IndexedDB saat buka shift (scoped by business_id)
      try {
        let catalogQuery = supabase.from("products").select("*");
        if (resolvedBusinessId) {
          catalogQuery = catalogQuery.eq("business_id", resolvedBusinessId);
        }
        catalogQuery.then(({ data: prods }) => {
          cacheOutletCatalog(resolvedOutletId || "all", {
            businessId: resolvedBusinessId,
            products: prods || [],
          }).catch(() => {});
        });
      } catch {}

      if (!persistedToDatabase && resolvedBusinessId) {
        await queueOfflineShiftOpenFromTablet({
          businessId: resolvedBusinessId,
          outletId: safeOutletUuid,
          clientShiftId: createdShiftId,
          payload: {
            business_id: resolvedBusinessId,
            outlet_id: safeOutletUuid,
            cashier_id: safeUserUuid,
            cashier_name: cashierName,
            outlet_name: resolvedOutletName,
            opening_cash: startCash,
            start_time: startTimeIso,
            status: "open",
            cash_sales: 0,
            total_cash_in: 0,
            total_cash_out: 0,
            expected_ending_cash: startCash,
            notes: teamMembers ? `Kru: ${teamMembers}` : null,
            client_shift_id: createdShiftId,
          },
        });
      }

      toast.success(`Shift kasir dibuka untuk ${cashierName}`, {
        description: persistedToDatabase
          ? `Modal Kas Awal: ${formatRupiah(startCash)} (Tersimpan ke Database & Lokal)`
          : `Modal Kas Awal: ${formatRupiah(startCash)} (Mode Offline — antrean sync aktif)`,
      });
    } finally {
      isOpeningShiftRef.current = false;
      setIsOpeningShift(false);
    }
  };

  // Handle Add Cash Movement (Cash In / Cash Out)
  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) {
      toast.error("Tidak ada shift aktif. Buka shift terlebih dahulu.");
      return;
    }

    const amount = parseNumberFromDots(movementAmount);
    if (amount <= 0) {
      toast.error("Nominal harus lebih dari Rp 0");
      return;
    }

    if (!movementNotes.trim()) {
      toast.error("Keterangan wajib diisi");
      return;
    }

    const newMovementId = `mov-${Date.now()}`;
    const idempotencyKey = `cash_mov_${newMovementId}`;
    let movementDbId = newMovementId;
    let syncedToServer = false;
    const isDbShift = isValidUuid(activeShift.id);
    const localShiftNote = !isDbShift ? ` [Ref Shift Lokal: ${activeShift.id}]` : "";

    const queueMovementOffline = async () => {
      if (!businessId) return;
      await queueOfflineCashMovement({
        idempotency_key: idempotencyKey,
        business_id: businessId,
        outlet_id: isValidUuid(outletId) ? outletId : null,
        client_shift_id: isDbShift ? null : activeShift.id,
        payload: {
          business_id: businessId,
          outlet_id: isValidUuid(outletId) ? outletId : null,
          shift_id: isDbShift ? activeShift.id : null,
          client_shift_id: isDbShift ? null : activeShift.id,
          type: movementType,
          amount,
          description: `${movementNotes.trim()}${localShiftNote}`,
          idempotency_key: idempotencyKey,
          created_at: new Date().toISOString(),
        },
      });
    };

    if (!isOnline()) {
      await queueMovementOffline();
    } else {
      try {
        const { data: inserted, error } = await supabase
          .from("cash_movements" as any)
          .insert({
            business_id: businessId,
            outlet_id: isValidUuid(outletId) ? outletId : null,
            shift_id: isDbShift ? activeShift.id : null,
            type: movementType,
            amount,
            description: `${movementNotes.trim()}${localShiftNote}`,
            idempotency_key: idempotencyKey,
            client_shift_id: isDbShift ? null : activeShift.id,
          })
          .select("id")
          .maybeSingle();

        if (!error && (inserted as any)?.id && isValidUuid((inserted as any).id)) {
          movementDbId = (inserted as any).id;
          syncedToServer = true;
        } else if (error) {
          console.warn("[cash_movements] DB insert error, retrying minimal:", error.message);
          const { data: retryRow, error: retryErr } = await supabase
            .from("cash_movements" as any)
            .insert({
              business_id: businessId,
              outlet_id: isValidUuid(outletId) ? outletId : null,
              shift_id: isDbShift ? activeShift.id : null,
              type: movementType,
              amount,
              description: `${movementNotes.trim()}${localShiftNote}`,
              created_at: new Date().toISOString(),
            })
            .select("id")
            .maybeSingle();

          if (!retryErr && (retryRow as any)?.id && isValidUuid((retryRow as any).id)) {
            movementDbId = (retryRow as any).id;
            syncedToServer = true;
          } else if (isLikelyNetworkError(error) || isLikelyNetworkError(retryErr)) {
            await queueMovementOffline();
          } else if (error) {
            toast.error("Catatan kas gagal disimpan ke server", {
              description: retryErr?.message || error.message,
              duration: 10000,
            });
          }
        }
      } catch (err) {
        console.warn("[cash_movements] DB insert warning, local saved:", err);
        if (isLikelyNetworkError(err as any)) {
          await queueMovementOffline();
        }
      }
    }

    if (!syncedToServer && !isOnline()) {
      /* already queued */
    } else if (!syncedToServer && !isDbShift) {
      await queueMovementOffline();
    }

    if (
      movementType === "out" &&
      businessId &&
      amount >= DEFAULT_OWNER_NOTIFICATION_PREFS.largeCashOutThreshold
    ) {
      pushEvents.largeCashOut({
        businessId,
        outletId: activeShift.outletId || outletId || null,
        entityId: movementDbId,
        outletName: activeShift.outletName || undefined,
        amount,
        reason: movementNotes.trim() || undefined,
      });
    }

    const newMovement: CashMovement = {
      id: movementDbId,
      shiftId: activeShift.id,
      type: movementType,
      amount,
      notes: movementNotes.trim(),
      timestamp: new Date().toISOString(),
      syncStatus: syncedToServer ? "synced" : "pending",
    };

    const currentOid = activeShift.outletId || outletId;
    const updated = [newMovement, ...movements];
    setMovements(updated);
    localStorage.setItem(getMovementsStorageKey(currentOid), JSON.stringify(updated));
    localStorage.setItem(STORAGE_MOVEMENTS, JSON.stringify(updated));

    setMovementAmount("");
    setMovementNotes("");

    toast.success(
      movementType === "in" ? "Cash In berhasil dicatat" : "Cash Out berhasil dicatat",
      {
        description: `${formatRupiah(amount)} - ${newMovement.notes}`,
      },
    );
  };

  // Handle Close Shift (DB Update + LocalStorage)
  const handleCloseShift = async () => {
    if (!activeShift) return;

    const actual = parseNumberFromDots(actualCashInput);
    const computedExpected =
      (Number(activeShift.startingCash) || 0) + effectiveCashSales + totalCashIn - totalCashOut;
    const diff = actual - computedExpected;
    const endTime = new Date().toISOString();
    const resolvedCloseOutletName =
      (activeShift.outletName && activeShift.outletName.trim()) ||
      (activeShift.outletId ? outletNameMap[activeShift.outletId] : null) ||
      outletName ||
      "Outlet Utama";

    const closePayload = {
      end_time: endTime,
      status: "closed",
      outlet_name: resolvedCloseOutletName,
      cash_sales: effectiveCashSales,
      total_cash_in: totalCashIn,
      total_cash_out: totalCashOut,
      expected_ending_cash: computedExpected,
      actual_ending_cash: actual,
      cash_difference: diff,
      notes: closingNotes,
      updated_at: endTime,
    };

    let closePersistedRemotely = false;

    if (isValidUuid(activeShift.id)) {
      if (!businessId) {
        toast.error("Bisnis tidak terdeteksi. Muat ulang halaman lalu coba tutup shift lagi.");
        return;
      }
      if (!isOnline()) {
        await queueOfflineShiftCloseFromTablet({
          businessId,
          outletId: activeShift.outletId || outletId,
          clientShiftId: activeShift.id,
          shiftId: activeShift.id,
          payload: closePayload,
        });
      } else {
      try {
        const { data: closedRows, error: closeErr } = await supabase
          .from("pos_shifts" as any)
          .update({
            end_time: endTime,
            status: "closed",
            outlet_name: resolvedCloseOutletName,
            cash_sales: effectiveCashSales,
            total_cash_in: totalCashIn,
            total_cash_out: totalCashOut,
            expected_ending_cash: computedExpected,
            actual_ending_cash: actual,
            cash_difference: diff,
            notes: closingNotes,
            updated_at: endTime,
          })
          .eq("id", activeShift.id)
          .eq("business_id", businessId)
          .eq("status", "open")
          .select("id");

        if (closeErr || !closedRows || closedRows.length === 0) {
          if (isLikelyNetworkError(closeErr)) {
            await queueOfflineShiftCloseFromTablet({
              businessId,
              outletId: activeShift.outletId || outletId,
              clientShiftId: activeShift.id,
              shiftId: activeShift.id,
              payload: closePayload,
            });
          } else {
            console.error("[pos_shifts] Gagal menutup shift di database:", closeErr);
            toast.error("Gagal menutup shift di database", {
              description:
                closeErr?.message ||
                "Shift sudah ditutup di terminal lain atau tidak ditemukan. Muat ulang halaman untuk sinkronisasi.",
            });
            return;
          }
        } else {
          closePersistedRemotely = true;
        }
      } catch (err: any) {
        if (isLikelyNetworkError(err)) {
          await queueOfflineShiftCloseFromTablet({
            businessId,
            outletId: activeShift.outletId || outletId,
            clientShiftId: activeShift.id,
            shiftId: activeShift.id,
            payload: closePayload,
          });
        } else {
          console.error("[pos_shifts] DB close update exception:", err);
          toast.error("Gagal menutup shift di database", {
            description: err?.message || "Periksa koneksi internet lalu coba tutup shift kembali.",
          });
          return;
        }
      }
      }
    } else if (businessId) {
      await queueOfflineShiftCloseFromTablet({
        businessId,
        outletId: activeShift.outletId || outletId,
        clientShiftId: activeShift.id,
        shiftId: null,
        payload: closePayload,
      });
    }

    let opBundle: ShiftOperationalBundle | null = null;
    try {
      opBundle = await collectShiftOperationalData({
        businessId: businessId || activeShift.outletId || "",
        outletId: activeShift.outletId || outletId || null,
        startTime: activeShift.startTime,
        endTime,
      });
    } catch (opErr) {
      console.warn("[PosShift] gagal mengumpulkan data operasional shift:", opErr);
    }
    setClosedShiftOperatingData(opBundle);

    if (businessId && (diff !== 0 || actual < (Number(activeShift.startingCash) || 0))) {
      pushEvents.shiftCashAnomaly({
        businessId,
        outletId: activeShift.outletId || outletId || null,
        entityId: activeShift.id,
        outletName: resolvedCloseOutletName,
        cashierName: activeShift.cashierName || undefined,
        variance: diff,
      });
    }

    const closedShift: PosShift = {
      ...activeShift,
      outletName: resolvedCloseOutletName,
      endTime,
      status: "closed",
      cashSales: effectiveCashSales,
      totalSales: effectiveShiftTotalSales,
      totalOrders: effectiveShiftOrderCount,
      totalCashIn,
      totalCashOut,
      expectedEndingCash: computedExpected,
      actualEndingCash: actual,
      cashDifference: diff,
      notes: closingNotes,
    };

    const currentOid = activeShift.outletId || outletId;
    const updatedHistory = [closedShift, ...shiftHistory];
    setClosedShiftForReport(closedShift);
    setShiftHistory(updatedHistory);
    localStorage.setItem(getHistoryStorageKey(currentOid), JSON.stringify(updatedHistory));
    localStorage.setItem(STORAGE_HISTORY, JSON.stringify(updatedHistory));

    // Clear active shift from both global and outlet-specific storage keys
    setActiveShift(null);
    localStorage.removeItem(STORAGE_ACTIVE_SHIFT);
    localStorage.removeItem("kebabschoicepos_active_cashier_name");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("pos:cashier-changed", { detail: { cashierName: null } }));
    }
    if (activeShift.outletId) {
      localStorage.removeItem(getShiftStorageKey(activeShift.outletId));
    }
    if (outletId) {
      localStorage.removeItem(getShiftStorageKey(outletId));
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("pos:shift-updated"));
    }
    setOpenShiftCount(0);
    setDbOpenShiftHint(null);
    setIsClosingModalOpen(false);
    setIsCountRevealed(false);
    setActualCashInput("");
    setClosingNotes("");

    toast.success("Shift kasir resmi ditutup", {
      description: `Saldo Akhir Kas: ${formatRupiah(actual)} (Selisih: ${formatRupiah(diff)})`,
    });
  };

  const morningShift = masterShifts.find((s) => s.shift_name.toLowerCase().includes("pagi"));
  const nightShift = masterShifts.find((s) => s.shift_name.toLowerCase().includes("malam"));
  const morningHours = morningShift
    ? `(${morningShift.start_time} - ${morningShift.end_time})`
    : "(07:00 - 16:00)";
  const nightHours = nightShift
    ? `(${nightShift.start_time} - ${nightShift.end_time})`
    : "(13:00 - 22:00)";

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const activeShiftNeedsClosing = useMemo(() => {
    if (!activeShift) return false;
    const start = new Date(activeShift.startTime).getTime();
    if (!Number.isFinite(start)) return false;
    return wibDateKey(activeShift.startTime) !== wibDateKey(new Date(clockNow)) || clockNow - start >= 24 * 60 * 60 * 1000;
  }, [activeShift, clockNow]);

  const wibDayStartMs = (dateKey: string) => Date.parse(`${dateKey}T00:00:00+07:00`);

  const filteredShiftHistory = useMemo(() => {
    const todayKey = wibDateKey(new Date(clockNow));
    const todayStart = wibDayStartMs(todayKey);
    const sevenDayStart = todayStart - 6 * 24 * 60 * 60 * 1000;
    const thirtyDayStart = todayStart - 29 * 24 * 60 * 60 * 1000;
    return shiftHistory.filter((shift) => {
      const dateKey = wibDateKey(shift.endTime || shift.startTime);
      const dayStart = wibDayStartMs(dateKey);
      if (historyPeriod === "today") return dateKey === todayKey;
      if (historyPeriod === "7days") return dayStart >= sevenDayStart && dayStart <= todayStart;
      if (historyPeriod === "30days") return dayStart >= thirtyDayStart && dayStart <= todayStart;
      return (!historyStartDate || dateKey >= historyStartDate) && (!historyEndDate || dateKey <= historyEndDate);
    });
  }, [shiftHistory, historyPeriod, historyStartDate, historyEndDate, clockNow]);

  /** Payload all-in-one (v2.0.133): kas per shift + stok masuk + kerusakan + SOP + catatan. */
  const buildAllInOneShiftReportPayload = () => {
    if (!closedShiftForReport) return null;
    const totalSales = Number(closedShiftForReport.totalSales) || 0;
    const cashSales = Number(closedShiftForReport.cashSales) || 0;
    const qrisSales = Math.max(0, totalSales - cashSales);
    const shiftEndIso = closedShiftForReport.endTime || new Date().toISOString();
    // Kas keluar/masuk HANYA milik shift ini (sudah tersaring by shift_id di currentShiftMovements).
    const cashOutItems = currentShiftMovements
      .filter(
        (m) =>
          m.type === "out" &&
          !String(m.notes || "").startsWith(ORDER_REVERSAL_MARKER),
      )
      .map((m) => ({ id: m.id, type: "out" as const, amount: Number(m.amount) || 0, notes: m.notes || null, createdAt: new Date(m.timestamp || shiftEndIso).toISOString() }));
    const cashInItems = currentShiftMovements
      .filter((m) => m.type === "in")
      .map((m) => ({ id: m.id, type: "in" as const, amount: Number(m.amount) || 0, notes: m.notes || null, createdAt: new Date(m.timestamp || shiftEndIso).toISOString() }));
    const op = closedShiftOperatingData;
    return {
      outletName: formatReceiptStoreTitle("Kebab's Choice", closedShiftForReport.outletName || ""),
      cashierName: closedShiftForReport.cashierName,
      startTime: closedShiftForReport.startTime,
      endTime: shiftEndIso,
      startingCash: Number(closedShiftForReport.startingCash) || 0,
      cashSales,
      qrisSales,
      cashOut: Number(closedShiftForReport.totalCashOut) || 0,
      totalCashIn: Number(closedShiftForReport.totalCashIn) || 0,
      actualCash: Number(closedShiftForReport.actualEndingCash) || 0,
      expectedCash: Number(closedShiftForReport.expectedEndingCash) || 0,
      difference: Number(closedShiftForReport.cashDifference) || 0,
      cashOutItems,
      cashInItems,
      stockInItems: op?.stockInItems || [],
      damageItems: op?.damageItems || [],
      sopDueSlots: op?.sopDueSlots || [],
      sopCompletedSlotIds: op?.sopCompletedSlotIds || [],
      shiftNotes: closedShiftForReport.notes || "",
    };
  };

  const handlePrintShiftReport58 = async () => {
    const payload = buildAllInOneShiftReportPayload();
    if (!payload) return;
    try {
      const buf = encodeEscPosShiftCloseReport(payload);
      const rawOk = sendToRawBT(buf);
      if (!rawOk) await sendToNativeBluetoothPrinter(buf);
      toast.success("Laporan shift dikirim ke printer thermal (58mm)");
    } catch (e) {
      toast.error("Gagal mencetak laporan shift", { description: e instanceof Error ? e.message : undefined });
    }
  };

  const handleShareShiftReport = async () => {
    if (!closedShiftForReport) return;
    setIsSharingShiftReport(true);
    try {
      const totalSales = Number(closedShiftForReport.totalSales) || closedShiftForReport.cashSales;
      const result = await sharePngFile(
        await createPosShiftReportImage(buildAllInOneShiftReportPayload()!),
        `Laporan Shift ${closedShiftForReport.outletName}`,
        { androidTarget: "whatsapp" },
      );
      if (result === "shared") toast.success("Laporan PNG dibagikan ke WhatsApp");
      else if (result === "downloaded") toast.info("Laporan PNG diunduh. Lampirkan ke chat Owner.");
      else if (result === "failed") toast.error("Gagal membagikan laporan shift");
    } catch (error) {
      toast.error("Gagal membuat laporan shift", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setIsSharingShiftReport(false);
    }
  };

  return (
    <div className="space-y-3 w-full max-w-none pb-6">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Wallet className="size-4.5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black tracking-tight text-foreground truncate">
              {t("shift.page_title", "Shift & Kas Laci Kasir")}
            </h1>
            <p className="text-xs text-muted-foreground truncate">
              {t("shift.branch_label", "Cabang")}: <strong className="text-foreground">{outletName}</strong> · {t("shift.page_sub", "Buka shift, mutasi kas, & rekonsiliasi.")}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {activeShift ? (
            <Badge
              variant="outline"
              className="bg-success-soft text-success border-success/30 px-2.5 py-1 text-xs font-bold"
            >
              {t("shift.active_badge", "Shift Aktif")}: {activeShift.cashierName}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="bg-destructive/10 text-destructive border-destructive/30 px-2.5 py-1 text-xs font-bold"
            >
              {t("shift.closed_badge", "Shift Tutup")}
            </Badge>
          )}
        </div>
      </div>

      {(activeShiftNeedsClosing || openShiftCount > 1) && activeShift && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs font-bold text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          <span>
            {activeShiftNeedsClosing
              ? `Shift sebelumnya belum ditutup. Shift aktif dimulai ${new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium" }).format(new Date(activeShift.startTime))} WIB.`
              : `Ada ${openShiftCount} shift aktif di cabang ini. Pastikan shift sebelumnya ditutup.`}
          </span>
          <div className="ml-auto flex gap-2">
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs font-bold" onClick={() => { if (dbOpenShiftHint) { setActiveShift(dbOpenShiftHint); localStorage.setItem(STORAGE_ACTIVE_SHIFT, JSON.stringify(dbOpenShiftHint)); toast.success("Shift dilanjutkan"); } }}>Lanjutkan Shift Ini</Button>
          </div>
        </div>
      )}

      {/* Main Content: Shift Closed vs Shift Active */}
      {!activeShift ? (
        /* SAAT SHIFT TUTUP: 1 KARTU RINGKAS TERPUSAT (max-w-lg mx-auto) */
        <div className="max-w-lg mx-auto space-y-4">
          {closedShiftForReport && (
            <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4 shadow-xs">
              <p className="text-xs font-bold text-foreground">Shift berhasil ditutup. Ringkasan siap dikirim ke Owner.</p>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button type="button" variant="outline" className="h-10 rounded-xl text-xs font-black" onClick={() => void handlePrintShiftReport58()}>
                  <Printer className="mr-2 size-4" /> Cetak Laporan Shift (58mm)
                </Button>
                <Button
                  type="button"
                  disabled={isSharingShiftReport}
                  onClick={() => void handleShareShiftReport()}
                  className="h-10 rounded-xl text-xs font-black"
                >
                  {isSharingShiftReport ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Receipt className="mr-2 size-4" />}
                  {isSharingShiftReport ? "Menyiapkan PNG..." : "Kirim ke WA Owner"}
                </Button>
                <Button type="button" variant="secondary" className="h-10 rounded-xl text-xs font-bold sm:col-span-2" onClick={() => setClosedShiftForReport(null)}>
                  Tutup
                </Button>
              </div>
            </div>
          )}
          <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-xs space-y-3.5">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2.5">
              <div className="flex items-center gap-2.5">
                <div className="size-9 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
                  <Clock className="size-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-black text-foreground leading-tight">
                    {t("shift.open_new_title", "Buka Shift Kasir Baru")}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {t("shift.open_new_desc", "Pilih kasir, kru pendamping, & modal awal laci kas.")}
                  </p>
                </div>
              </div>
            </div>

            {/* Baris Outlet Aktif (Locked ReadOnly) & Nama Kasir */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs font-bold text-foreground">
                  {t("shift.active_outlet", "Outlet Aktif")}
                </Label>
                <div className="relative mt-1">
                  <Store className="absolute left-3 top-2.5 size-3.5 text-muted-foreground" />
                  <Input
                    value={outletName}
                    readOnly
                    aria-readonly="true"
                    placeholder="Outlet Cabang"
                    className="h-9 pl-8 rounded-xl bg-muted/50 text-xs font-bold text-foreground cursor-not-allowed"
                  />
                </div>
              </div>

              <div>
                <Label className="text-xs font-bold text-foreground">
                  {t("shift.cashier_on_duty", "Nama Kasir Bertugas *")}
                </Label>
                <div className="relative mt-1">
                  <User className="absolute left-3 top-2.5 size-3.5 text-muted-foreground" />
                  <Input
                    value={cashierName}
                    onChange={(e) => setCashierName(e.target.value)}
                    placeholder="Nama Kasir Bertugas"
                    className="h-9 pl-8 rounded-xl text-xs font-bold"
                    required
                  />
                </div>
              </div>
            </div>

            {/* Quick Select Staff Pills */}
            {branchStaffList.length > 0 && (
              <div>
                <span className="text-[11px] font-semibold text-muted-foreground block mb-1">
                  Pilih Cepat Kasir Cabang:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {branchStaffList.map((st) => {
                    const isMorning = todayRoster?.morningStaff.includes(st.name);
                    const isNight = todayRoster?.nightStaff.includes(st.name);
                    const isSelected =
                      cashierName.trim().toLowerCase() === st.name.trim().toLowerCase();

                    return (
                      <button
                        key={st.user_id || st.id}
                        type="button"
                        onClick={() => setCashierName(st.name)}
                        className={cn(
                          "px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1 active:scale-95",
                          isSelected
                            ? "bg-primary text-primary-foreground border-primary shadow-xs"
                            : "bg-secondary/60 hover:bg-secondary text-foreground border-border/80",
                        )}
                      >
                        <User className="size-3" />
                        <span>{st.name}</span>
                        {(isMorning || isNight) && (
                          <span
                            className={cn(
                              "text-[10px] px-1 rounded font-bold",
                              isSelected ? "bg-white/20 text-white" : "bg-muted text-foreground/75",
                            )}
                          >
                            {isMorning ? "Pagi" : "Malam"}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Kru Pendamping (Otomatis Mengecualikan Kasir Terpilih) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-bold text-foreground">
                  Kru Pendamping (Opsional)
                </Label>
                {selectedCompanionList.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTeamMembersInput("")}
                    className="text-[11px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    Reset ({selectedCompanionList.length})
                  </button>
                )}
              </div>

              {availableCompanionCrew.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-muted/25 p-2">
                  {availableCompanionCrew.map((crew) => {
                    const isPicked = selectedCompanionList.some(
                      (n) => n.toLowerCase() === crew.name.toLowerCase(),
                    );
                    return (
                      <button
                        key={crew.name}
                        type="button"
                        onClick={() => toggleCompanionMember(crew.name)}
                        className={cn(
                          "px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-1 active:scale-95",
                          isPicked
                            ? "bg-primary text-primary-foreground border-primary shadow-xs"
                            : "bg-card hover:bg-secondary text-foreground border-border/80",
                        )}
                      >
                        <Users className="size-3 shrink-0" />
                        <span>{crew.name}</span>
                        {crew.shiftTag && (
                          <span
                            className={cn(
                              "text-[10px] px-1 rounded font-bold",
                              isPicked ? "bg-white/20 text-white" : "bg-muted text-foreground/75",
                            )}
                          >
                            {crew.shiftTag}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground rounded-xl border border-dashed border-border bg-muted/20 px-2.5 py-1.5">
                  Tidak ada kru pendamping lain selain {cashierName}.
                </p>
              )}

              {/* Accordion Collapsible Jadwal Tim Cabang Hari Ini */}
              <div className="rounded-xl border border-border/70 bg-muted/20 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setIsScheduleAccordionOpen((prev) => !prev)}
                  className="w-full px-3 py-2 flex items-center justify-between text-xs font-bold text-foreground/85 hover:bg-secondary/50 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Calendar className="size-3.5 text-primary" />
                    <span>{t("shift.schedule_today", "Jadwal Tim Cabang Hari Ini")}</span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-4 text-muted-foreground transition-transform duration-150",
                      isScheduleAccordionOpen && "rotate-180",
                    )}
                  />
                </button>

                {isScheduleAccordionOpen && (
                  <div className="px-3 pb-3 pt-1.5 border-t border-border/60 space-y-2 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="rounded-lg border border-border/60 bg-card p-2 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-[11px] text-foreground">
                            Shift Pagi {morningHours}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-5 px-1.5 text-[10px] font-bold rounded"
                            onClick={() => {
                              if (todayRoster?.morningStaff && todayRoster.morningStaff.length > 0) {
                                const activeLower = cashierName.trim().toLowerCase();
                                const companions = todayRoster.morningStaff.filter(
                                  (n) => n.trim().toLowerCase() !== activeLower,
                                );
                                setTeamMembersInput(companions.join(", "));
                                toast.success("Kru pendamping Shift Pagi dipilih");
                              }
                            }}
                          >
                            Isi Pagi
                          </Button>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {todayRoster?.morningStaff && todayRoster.morningStaff.length > 0
                            ? todayRoster.morningStaff.join(", ")
                            : "Belum ada jadwal"}
                        </p>
                      </div>

                      <div className="rounded-lg border border-border/60 bg-card p-2 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-[11px] text-foreground">
                            Shift Malam {nightHours}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-5 px-1.5 text-[10px] font-bold rounded"
                            onClick={() => {
                              if (todayRoster?.nightStaff && todayRoster.nightStaff.length > 0) {
                                const activeLower = cashierName.trim().toLowerCase();
                                const companions = todayRoster.nightStaff.filter(
                                  (n) => n.trim().toLowerCase() !== activeLower,
                                );
                                setTeamMembersInput(companions.join(", "));
                                toast.success("Kru pendamping Shift Malam dipilih");
                              }
                            }}
                          >
                            Isi Malam
                          </Button>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {todayRoster?.nightStaff && todayRoster.nightStaff.length > 0
                            ? todayRoster.nightStaff.join(", ")
                            : "Belum ada jadwal"}
                        </p>
                      </div>
                    </div>

                    {todayRoster?.offOrLeaveStaff && todayRoster.offOrLeaveStaff.length > 0 && (
                      <div className="pt-1 border-t border-border/40 text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-foreground">OFF/Izin:</span>
                        {todayRoster.offOrLeaveStaff.map((st, i) => (
                          <span key={i} className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold">
                            {st.name} ({st.status})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Awal Cepat */}
            <div>
              <Label className="text-xs font-bold text-foreground">
                {t("shift.opening_float_label", "Modal Awal Kasir (Uang Kembalian)")}
              </Label>
              <div className="relative mt-1">
                <span className="absolute left-3 top-2 text-xs font-bold text-muted-foreground">
                  Rp
                </span>
                <Input
                  type="text"
                  inputMode="numeric"
                  value={startingCashInput}
                  onChange={(e) => setStartingCashInput(formatRupiahInput(e.target.value))}
                  placeholder="200.000"
                  className="h-9 pl-9 rounded-xl font-bold text-sm tabular-nums"
                />
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                {[100000, 200000, 300000, 500000].map((preset) => {
                  const formattedPreset = formatRupiahInput(preset);
                  const isCurrent = parseNumberFromDots(startingCashInput) === preset;
                  return (
                    <Button
                      key={preset}
                      type="button"
                      size="sm"
                      variant={isCurrent ? "default" : "outline"}
                      onClick={() => setStartingCashInput(formattedPreset)}
                      className="h-8 rounded-lg text-xs font-bold tabular-nums px-2"
                    >
                      {formattedPreset}
                    </Button>
                  );
                })}
              </div>
            </div>

            <Button
              onClick={handleOpenShift}
              disabled={isOpeningShift}
              className="w-full h-11 rounded-xl font-black text-sm shadow-brand gap-2 active:scale-95 transition-transform duration-100"
            >
              {isOpeningShift ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>Membuka Shift...</span>
                </>
              ) : (
                t("shift.open_shift_btn", "Buka Shift Sekarang")
              )}
            </Button>
          </div>
        </div>
      ) : (
        /* SAAT SHIFT AKTIF: 4 KARTU KPI SEJAJAR 1 BARIS + 2 KOLOM BAWAH */
        <div className="space-y-4">
          {/* 4 Kartu KPI Sejajar 1 Baris di Atas */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                {t("shift.opening_cash", "Modal Awal")}
              </span>
              <div className="text-lg xl:text-xl font-black text-foreground tabular-nums mt-0.5">
                {formatRupiah(activeShift.startingCash)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1">
                <Clock className="size-3" />
                Mulai{" "}
                {new Date(activeShift.startTime).toLocaleTimeString("id-ID", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}{" "}
                WIB
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                {t("shift.cash_sales", "Penjualan Tunai")}
              </span>
              <div className="text-lg xl:text-xl font-black text-success tabular-nums mt-0.5">
                +{formatRupiah(effectiveCashSales)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                {liveOrderCount} order ({formatRupiah(liveNonCashSales)} Non-Tunai)
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                {t("shift.cash_in_out", "Kas Masuk/Keluar")}
              </span>
              <div className="text-sm xl:text-base font-black text-foreground tabular-nums mt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-success">+{formatRupiah(totalCashIn)}</span>
                <span className="text-muted-foreground">/</span>
                <span className="text-destructive">-{formatRupiah(totalCashOut)}</span>
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {currentShiftMovements.length} mutasi kas
              </div>
            </div>

            {showExpectedCash && (
              <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3.5 shadow-xs">
                <span className="text-[11px] font-bold text-primary uppercase tracking-wider">
                  {t("shift.expected_cash", "Ekspektasi Kas")}
                </span>
                <div className="text-lg xl:text-xl font-black text-primary tabular-nums mt-0.5">
                  {formatRupiah(expectedEndingCash)}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  Modal + Tunai + In - Out
                </div>
              </div>
            )}
          </div>

          {/* 2 Kolom di Bawah: Kiri = + Kas Masuk / - Kas Keluar / Tutup Shift, Kanan = Riwayat Shift */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* KOLOM KIRI (md:col-span-5): + Kas Masuk, - Kas Keluar & Tutup Shift */}
            <div className="md:col-span-5 space-y-3.5">
              <div className="rounded-2xl border border-border bg-card p-4 shadow-xs space-y-3">
                <h3 className="font-black text-sm text-foreground flex items-center gap-2">
                  <Calculator className="size-4 text-primary" />
                  {t("shift.drawer_actions_title", "Aksi Kas Laci (+ Kas Masuk / - Kas Keluar)")}
                </h3>

                <form onSubmit={handleAddMovement} className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMovementType("in")}
                      className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                        movementType === "in"
                          ? "bg-success text-success-foreground border-success shadow-xs"
                          : "bg-secondary text-muted-foreground border-border hover:bg-secondary/80"
                      }`}
                    >
                      <ArrowDownLeft className="size-3.5" />
                      {t("shift.cash_in_btn", "+ Kas Masuk")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMovementType("out")}
                      className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                        movementType === "out"
                          ? "bg-destructive text-destructive-foreground border-destructive shadow-xs"
                          : "bg-secondary text-muted-foreground border-border hover:bg-secondary/80"
                      }`}
                    >
                      <ArrowUpRight className="size-3.5" />
                      {t("shift.cash_out_btn", "- Kas Keluar")}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs font-bold text-foreground">
                        {t("shift.amount_label", "Nominal (Rp)")}
                      </Label>
                      <Input
                        type="text"
                        inputMode="numeric"
                        value={movementAmount}
                        onChange={(e) => setMovementAmount(formatRupiahInput(e.target.value))}
                        placeholder="50.000"
                        className="mt-1 h-9 rounded-xl text-xs font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-foreground">
                        {t("shift.notes_label", "Keterangan *")}
                      </Label>
                      <Input
                        value={movementNotes}
                        onChange={(e) => setMovementNotes(e.target.value)}
                        placeholder={
                          movementType === "in" ? "Modal receh" : "Beli es batu / gas"
                        }
                        className="mt-1 h-9 rounded-xl text-xs"
                      />
                      {movementType === "out" && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {["Beli gas", "Beli es", "Beli plastik"].map((reason) => (
                            <button
                              key={reason}
                              type="button"
                              onClick={() => setMovementNotes(reason)}
                              className={`rounded-lg border px-2 py-1 text-[10px] font-bold ${movementNotes === reason ? "border-primary bg-primary/10 text-primary" : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"}`}
                            >
                              {reason}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <Button type="submit" size="sm" className="w-full h-9 rounded-xl text-xs font-bold">
                    <Plus className="size-3.5 mr-1" />
                    {t("shift.save_movement_btn", "Simpan Mutasi Kas")}
                  </Button>
                </form>

                {currentShiftMovements.length > 0 && (
                  <div className="pt-2 border-t border-border/60 space-y-1.5 max-h-36 overflow-y-auto">
                    <span className="text-[11px] font-bold text-muted-foreground block">
                      Mutasi Shift Ini ({currentShiftMovements.length})
                    </span>
                    {currentShiftMovements.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/40 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <span className="truncate text-foreground font-medium block">{m.notes}</span>
                          {m.syncStatus === "pending" && (
                            <span className="text-[10px] font-semibold text-muted-foreground">
                              Menunggu Sync
                            </span>
                          )}
                          {m.syncStatus === "synced" && (
                            <span className="text-[10px] font-semibold text-primary">Tersinkron</span>
                          )}
                        </div>
                        <span
                          className={cn(
                            "font-bold tabular-nums shrink-0",
                            m.type === "in" ? "text-success" : "text-destructive",
                          )}
                        >
                          {m.type === "in" ? "+" : "-"}
                          {formatRupiah(m.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Kartu Tutup Shift */}
              <div className="rounded-2xl border border-border bg-card p-4 shadow-xs flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-black text-sm text-foreground">
                    {t("shift.close_reconcile_title", "Tutup Shift & Rekonsiliasi")}
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    {t("shift.close_reconcile_desc", "Hitung uang fisik laci kasir saat pergantian shift.")}
                  </p>
                </div>
                <Button
                  variant="destructive"
                  onClick={() => setIsClosingModalOpen(true)}
                  className="h-10 rounded-xl font-bold px-4 text-xs shrink-0 shadow-xs active:scale-95 transition-transform duration-100"
                >
                  {t("shift.close_shift", "Tutup Shift")}
                </Button>
              </div>
            </div>

            {/* KOLOM KANAN (md:col-span-7): Riwayat Shift */}
            <div className="md:col-span-7 rounded-2xl border border-border bg-card p-4 shadow-xs">
              <button
                type="button"
                aria-expanded={isShiftHistoryOpen}
                onClick={() => setIsShiftHistoryOpen((open) => !open)}
                className="flex w-full items-center justify-between gap-2 border-b border-border/70 pb-2 text-left"
              >
                <span className="font-black text-sm text-foreground flex items-center gap-2">
                  <FileSpreadsheet className="size-4 text-primary" />
                  {t("shift.shift_history", "Riwayat Shift")}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground font-semibold">
                  {!shiftHistoryReady ? t("shift.loading_history", "Memuat riwayat…") : `${shiftHistory.filter((s) => s.status === "closed").length} ${t("shift.shifts_completed", "shift selesai")}`}
                  <ChevronDown className={`size-4 transition-transform ${isShiftHistoryOpen ? "rotate-180" : ""}`} />
                </span>
              </button>

              {isShiftHistoryOpen && (
                <div className="space-y-3 pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  ["today", "Hari Ini"],
                  ["7days", "7 Hari"],
                  ["30days", "30 Hari"],
                  ["custom", "Rentang Tanggal"],
                ] as const).map(([period, label]) => (
                  <button
                    key={period}
                    type="button"
                    aria-pressed={historyPeriod === period}
                    onClick={() => { setHistoryPeriod(period); setHistoryVisibleCount(10); }}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${historyPeriod === period ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}
                  >
                    {label}
                  </button>
                ))}
                {historyPeriod === "custom" && (
                  <div className="flex items-center gap-1.5">
                    <Input type="date" aria-label="Dari tanggal" value={historyStartDate} onChange={(event) => { setHistoryStartDate(event.target.value); setHistoryVisibleCount(10); }} className="h-8 w-32 rounded-lg text-[11px]" />
                    <span className="text-[11px] text-muted-foreground">sampai</span>
                    <Input type="date" aria-label="Sampai tanggal" value={historyEndDate} onChange={(event) => { setHistoryEndDate(event.target.value); setHistoryVisibleCount(10); }} className="h-8 w-32 rounded-lg text-[11px]" />
                  </div>
                )}
              </div>

              {filteredShiftHistory.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  Tidak ada riwayat shift pada periode ini.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground uppercase text-[10px] tracking-wider sticky top-0 bg-card">
                      <tr>
                        <th className="py-2 px-2 font-bold">Waktu</th>
                        <th className="py-2 px-2 font-bold">Kasir</th>
                        <th className="py-2 px-2 font-bold text-right">Modal</th>
                        <th className="py-2 px-2 font-bold text-right">Tunai</th>
                        <th className="py-2 px-2 font-bold text-right">Fisik</th>
                        <th className="py-2 px-2 font-bold text-right">Selisih</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {filteredShiftHistory.slice(0, historyVisibleCount).map((s) => {
                        const openingCash = Number(s.startingCash ?? (s as any).opening_cash) || 0;
                        const cashSales = Number(s.cashSales ?? (s as any).cash_sales) || 0;
                        const cashIn = Number(s.totalCashIn ?? (s as any).total_cash_in) || 0;
                        const cashOut = Number(s.totalCashOut ?? (s as any).total_cash_out) || 0;
                        const expectedCash = openingCash + cashSales + cashIn - cashOut;
                        const actualCash =
                          s.actualEndingCash !== undefined && s.actualEndingCash !== null
                            ? Number(s.actualEndingCash)
                            : expectedCash;
                        const variance = actualCash - expectedCash;
                        const rowOutletName =
                          (s.outletName && s.outletName.trim()) ||
                          (s.outletId ? outletNameMap[s.outletId] : null) ||
                          outletName ||
                          "Outlet Utama";

                        return (
                          <tr key={s.id} className="hover:bg-secondary/40 transition-colors">
                            <td className="py-2.5 px-2 font-medium whitespace-nowrap">
                              <div>{new Date(s.startTime).toLocaleDateString("id-ID")}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {new Date(s.startTime).toLocaleTimeString("id-ID", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                                {s.endTime
                                  ? ` - ${new Date(s.endTime).toLocaleTimeString("id-ID", {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}`
                                  : ""}
                              </div>
                            </td>
                            <td className="py-2.5 px-2">
                              <div className="font-bold text-foreground">{(s.cashierName && s.cashierName !== "Kasir" ? s.cashierName : (s as { cashier?: string }).cashier) || s.cashierName || "—"}</div>
                              <div className="text-[10px] text-muted-foreground max-w-[11rem] leading-snug">
                                {rowOutletName}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {formatRupiah(openingCash)}
                              {(cashIn > 0 || cashOut > 0) && (
                                <div className="text-[9px] font-semibold text-muted-foreground mt-0.5 space-y-0.5">
                                  {cashIn > 0 ? <div>Masuk +{formatRupiah(cashIn)}</div> : null}
                                  {cashOut > 0 ? <div>Keluar -{formatRupiah(cashOut)}</div> : null}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums text-success font-semibold">
                              +{formatRupiah(cashSales)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-bold text-foreground tabular-nums">
                              {formatRupiah(actualCash)}
                            </td>
                            <td
                              className={cn(
                                "py-2.5 px-2 text-right font-bold tabular-nums",
                                variance === 0
                                  ? "text-muted-foreground"
                                  : variance > 0
                                    ? "text-success"
                                    : "text-destructive",
                              )}
                            >
                              {variance > 0 ? `+${formatRupiah(variance)}` : formatRupiah(variance)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {filteredShiftHistory.length > historyVisibleCount && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setHistoryVisibleCount((count) => count + 10)}
                  className="w-full rounded-xl text-xs font-bold"
                >
                  Tampilkan 10 Shift Lagi
                </Button>
              )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL / DIALOG CLOSE SHIFT (BLIND CASH COUNT ENTERPRISE) */}
      {isClosingModalOpen && activeShift && (
        <div
          data-backdrop-locked="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200"
        >
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-base font-black text-foreground flex items-center gap-2">
                  <ShieldCheck className="size-5 text-primary" />
                  Rekonsiliasi & Tutup Shift
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Hitung fisik uang tunai di laci kasir sebelum menutup shift.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full size-8 p-0"
                onClick={() => {
                  setIsClosingModalOpen(false);
                  setIsCountRevealed(false);
                }}
              >
                ✕
              </Button>
            </div>

            {showExpectedCash && (
            <div className="rounded-xl bg-secondary/60 p-3.5 space-y-1.5 text-xs font-semibold">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Modal Awal:</span>
                <span className="tabular-nums font-bold text-foreground">
                  {formatRupiah(activeShift.startingCash)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Penjualan Tunai POS:</span>
                <span className="tabular-nums font-bold text-foreground">
                  +{formatRupiah(effectiveCashSales)}
                </span>
              </div>
              {liveNonCashSales > 0 && (
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Penjualan Non-Tunai (QRIS/EDC):</span>
                  <span className="tabular-nums">{formatRupiah(liveNonCashSales)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Kas Masuk / Keluar:</span>
                <span className="tabular-nums font-bold text-foreground">
                  +{formatRupiah(totalCashIn)} / -{formatRupiah(totalCashOut)}
                </span>
              </div>
              <div className="border-t border-border pt-1.5 flex justify-between font-bold text-sm">
                <span className="text-foreground">Ekspektasi Kas Sistem:</span>
                <span className="text-primary font-black tabular-nums">
                  {formatRupiah(expectedEndingCash)}
                </span>
              </div>
            </div>
            )}

            {!showExpectedCash && (
              <p className="text-xs text-muted-foreground rounded-xl border border-border bg-muted/30 p-3">
                Mode blind close aktif: hitung uang fisik di laci tanpa melihat target kas sistem.
                Selisih tetap dicatat setelah konfirmasi tutup shift.
              </p>
            )}

            <div className="space-y-3">
              <div>
                <Label className="text-xs font-bold text-foreground flex items-center justify-between">
                  <span>Uang Fisik Aktual di Laci Kasir</span>
                  {allowCashReveal && isCountRevealed && (
                    <button
                      type="button"
                      onClick={() => setIsCountRevealed(false)}
                      className="text-[11px] text-primary hover:underline font-bold"
                    >
                      Koreksi Hitungan
                    </button>
                  )}
                </Label>
                <div className="relative mt-1">
                  <span className="absolute left-3.5 top-2.5 text-sm font-bold text-muted-foreground">
                    Rp
                  </span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={actualCashInput}
                    onChange={(e) => {
                      setActualCashInput(formatRupiahInput(e.target.value));
                    }}
                    placeholder="Contoh: 200.000"
                    className="pl-10 rounded-xl font-black text-base tabular-nums"
                    autoFocus
                  />
                </div>
                <div
                  className={cn(
                    "mt-2 grid gap-1.5",
                    showExpectedCash ? "grid-cols-4" : "grid-cols-3",
                  )}
                >
                  {[
                    ...(showExpectedCash
                      ? [{ label: "Sesuai Sistem", val: expectedEndingCash }]
                      : []),
                    { label: "100.000", val: 100000 },
                    { label: "200.000", val: 200000 },
                    { label: "500.000", val: 500000 },
                  ].map((preset) => (
                    <Button
                      key={preset.label}
                      type="button"
                      size="sm"
                      variant={
                        actualCashInput !== "" &&
                        parseNumberFromDots(actualCashInput) === preset.val
                          ? "default"
                          : "outline"
                      }
                      onClick={() => setActualCashInput(formatRupiahInput(preset.val))}
                      className="h-8 rounded-xl text-xs font-bold tabular-nums px-1.5"
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>

              {showCashDifference && actualCashInput !== "" && (
                <div
                  className={`p-3 rounded-xl border text-xs font-bold space-y-0.5 ${
                    parseNumberFromDots(actualCashInput) - expectedEndingCash === 0
                      ? "bg-success-soft text-success border-success/30"
                      : parseNumberFromDots(actualCashInput) - expectedEndingCash > 0
                        ? "bg-muted text-foreground/75 border-border"
                        : "bg-destructive/10 text-destructive border-destructive/30"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="uppercase tracking-wider text-[10px]">
                      {parseNumberFromDots(actualCashInput) - expectedEndingCash === 0
                        ? "Status: PAS / IMPAS (Selisih Rp 0)"
                        : parseNumberFromDots(actualCashInput) - expectedEndingCash > 0
                          ? "Status: SELISIH LEBIH"
                          : "Status: SELISIH KURANG"}
                    </span>
                    <span className="font-black text-sm tabular-nums">
                      {formatRupiah(parseNumberFromDots(actualCashInput) - expectedEndingCash)}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <Label className="text-xs font-bold text-foreground">Catatan Penutupan Shift</Label>
                <Input
                  value={closingNotes}
                  onChange={(e) => setClosingNotes(e.target.value)}
                  placeholder="Catatan serah terima shift..."
                  className="mt-1 rounded-xl"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <Button
                variant="outline"
                className="rounded-xl font-bold text-xs"
                onClick={() => {
                  setIsClosingModalOpen(false);
                  setIsCountRevealed(false);
                }}
              >
                Batal
              </Button>

              <Button
                variant="destructive"
                className="rounded-xl font-black text-xs shadow-xs"
                onClick={handleCloseShift}
                disabled={!actualCashInput}
              >
                Konfirmasi & Tutup Shift
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
