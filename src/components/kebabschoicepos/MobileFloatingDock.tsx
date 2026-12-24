import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftRight,
  BarChart3,
  Boxes,
  Building2,
  ChefHat,
  ClipboardList,
  CreditCard,
  FileText,
  Globe2,
  History,
  Home,
  KeyRound,
  ListTodo,
  Percent,
  Printer,
  Puzzle,
  Receipt,
  ReceiptText,
  ShieldCheck,
  ShoppingCart,
  Store,
  Trash2,
  TrendingUp,
  Truck,
  UserCheck,
  UserCog,
  UserRound,
  UsersRound,
  UtensilsCrossed,
  Wallet,
  WalletCards,
  Wrench,
  X,
  Plus,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { NavKey } from "@/components/kebabschoicepos/data";
import {
  getCachedManagerPermissions,
  getManagerPermissions,
  type ManagerPermissions,
} from "@/services/manager-permissions.service";
import { hasUnreadNotificationInGroup } from "@/lib/notification-state";
import type { Snapshot } from "@/components/kebabschoicepos/data";

type HqOperationalStatus = {
  notices: { feature: string }[];
  maintenanceUnread: number;
  stockUnread: number;
  wasteUnread: number;
  ownerUnread: number;
};

const POS_PAGE_KEYS = [
  "pos",
  "pos-orders",
  "pos-receipt",
  "pos-shift-cash",
  "pos-inventory",
  "pos-profile",
  "pos-attendance-in",
  "pos-attendance-out",
  "pos-attendance-history",
  "pos-attendance-shifts",
  "pos-maintenance",
] as const;

function isPosPageKey(value: string | null | undefined): boolean {
  return Boolean(value) && (POS_PAGE_KEYS as readonly string[]).includes(value as string);
}

type DockItem = {
  key: NavKey;
  label: string;
  href: string;
  icon: LucideIcon;
  isActive: (active: NavKey) => boolean;
  showUnread?: boolean;
};

function getNavLabel(key: NavKey, defaultLabel: string, t: (k: string, d: string) => string): string {
  const map: Partial<Record<NavKey, string>> = {
    dashboard: t("nav.dashboard", "Dashboard"),
    pos: t("rail.cashier", "Kasir"),
    "pos-orders": t("rail.orders", "Pesanan"),
    "pos-shift-cash": t("rail.shift", "Shift"),
    "pos-inventory": t("rail.stock", "Stok"),
    "pos-attendance-in": t("rail.attendance", "Absen"),
    "pos-maintenance": "Perbaikan",
    "pos-profile": t("rail.profile", "Profil"),
  };
  return map[key] ?? defaultLabel;
}

export function MobileFloatingDock({
  active,
  role,
  snapshot,
  showKdsLink = false,
  hasPosStockUnread = false,
  hasPosMaintenanceUnread = false,
  hasPosWaUnread = false,
  hqOperationalStatus,
}: {
  active: NavKey;
  role?: string;
  snapshot?: Snapshot | null;
  showKdsLink?: boolean;
  hasPosStockUnread?: boolean;
  hasPosMaintenanceUnread?: boolean;
  hasPosWaUnread?: boolean;
  hqOperationalStatus: HqOperationalStatus;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const normalizedRole = (role || "").toLowerCase();
  const isHQ = ["owner", "admin", "manager"].includes(normalizedRole);
  const isCashier = normalizedRole === "cashier" || (!isHQ && normalizedRole === "staff");
  const isOwnerOrAdmin = ["owner", "admin", "hq"].includes(normalizedRole);
  const isPosPage = isPosPageKey(active);
  const isPosMode = isCashier || isPosPage;

  const isManager = normalizedRole === "manager";
  const [liveMgrPerms, setLiveMgrPerms] = useState<ManagerPermissions>(() =>
    getCachedManagerPermissions(),
  );

  useEffect(() => {
    if (!isManager) return;
    let cancelled = false;
    getManagerPermissions(snapshot?.businessId || undefined, snapshot?.assignedOutletId || undefined)
      .then((perms) => {
        if (!cancelled) setLiveMgrPerms(perms);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isManager, snapshot?.businessId, snapshot?.assignedOutletId]);

  const managerPermissions: string[] = useMemo(() => {
    if (!isManager) return [];
    const allowed: string[] = [];
    if (liveMgrPerms.can_view_branch_reports) allowed.push("reports");
    if (liveMgrPerms.can_spend_ingredient_pockets || liveMgrPerms.can_view_owner_net_profit) {
      allowed.push("money-allocation");
    }
    if (liveMgrPerms.can_manage_inventory) allowed.push("inventory");
    if (liveMgrPerms.can_edit_menu_recipes) allowed.push("menu");
    if (liveMgrPerms.can_manage_staff_shift) allowed.push("staff_schedule", "payroll");
    return allowed;
  }, [isManager, liveMgrPerms]);

  const canSeeReports = !isManager || managerPermissions.includes("reports");
  const canSeeMoneyAllocation = !isManager || managerPermissions.includes("money-allocation");
  const canSeeMenu = !isManager || managerPermissions.includes("menu");
  const canSeeInventory = !isManager || managerPermissions.includes("inventory");
  const canSeeOutlets = !isManager || managerPermissions.includes("outlets");
  const canSeeStaff =
    !isManager ||
    managerPermissions.includes("staff_schedule") ||
    managerPermissions.includes("payroll");

  const posItems: DockItem[] = useMemo(
    () => [
      {
        key: "pos",
        label: "Kasir",
        href: "/pos",
        icon: ShoppingCart,
        isActive: (a) => a === "pos",
      },
      {
        key: "pos-orders",
        label: "Pesanan",
        href: "/pos/orders",
        icon: ReceiptText,
        isActive: (a) => a === "pos-orders" || a === "pos-receipt",
        showUnread: hasPosWaUnread,
      },
      {
        key: "pos-shift-cash",
        label: "Shift",
        href: "/pos/shift-cash",
        icon: WalletCards,
        isActive: (a) => a === "pos-shift-cash",
      },
      {
        key: "pos-inventory",
        label: "Stok",
        href: "/pos/inventory",
        icon: Boxes,
        isActive: (a) => a === "pos-inventory",
        showUnread: hasPosStockUnread,
      },
      {
        key: "pos-attendance-in",
        label: "Absen",
        href: "/pos/attendance",
        icon: UserCheck,
        isActive: (a) =>
          a === "pos-attendance-in" ||
          a === "pos-attendance-out" ||
          a === "pos-attendance-history" ||
          a === "pos-attendance-shifts",
      },
      {
        key: "pos-maintenance",
        label: "Perbaikan",
        href: "/pos/maintenance",
        icon: Wrench,
        isActive: (a) => a === "pos-maintenance",
        showUnread: hasPosMaintenanceUnread,
      },
      {
        key: "pos-profile",
        label: "Profil",
        href: "/pos/profile",
        icon: UserRound,
        isActive: (a) => a === "pos-profile",
      },
      ...(isHQ
        ? [{
            key: "dashboard" as NavKey,
            label: "HQ",
            href: "/dashboard",
            icon: Building2,
            isActive: (a: NavKey) => a === "dashboard",
          }]
        : []),
    ],
    [hasPosMaintenanceUnread, hasPosStockUnread, hasPosWaUnread, isHQ],
  );

  const hqItems: DockItem[] = useMemo(() => {
    const items: DockItem[] = [];
    const push = (item: DockItem) => items.push(item);

    push({
      key: "dashboard",
      label: "Dashboard",
      href: "/dashboard",
      icon: Home,
      isActive: (a) => a === "dashboard",
      showUnread: hqOperationalStatus.notices.length > 0,
    });
    if (!isCashier) {
      push({
        key: "pos",
        label: "POS Kasir",
        href: "/pos",
        icon: ShoppingCart,
        isActive: (a) => isPosPageKey(a),
      });
    }
    if (canSeeReports) {
      push({
        key: "orders",
        label: "Penjualan",
        href: "/orders",
        icon: ReceiptText,
        isActive: (a) => a === "orders",
      });
      push({
        key: "owner-tasks",
        label: "Tugas",
        href: "/owner-tasks",
        icon: ListTodo,
        isActive: (a) => a === "owner-tasks",
        showUnread: hqOperationalStatus.ownerUnread > 0,
      });
      push({
        key: "insight-analytics",
        label: "Insight",
        href: "/insight-analytics",
        icon: TrendingUp,
        isActive: (a) =>
          a === "insight-analytics" || a === "analytics" || a === "business-summary",
      });
      push({
        key: "performance-outlet",
        label: "Outlet",
        href: "/performance-outlet",
        icon: Store,
        isActive: (a) => a === "performance-outlet",
      });
      push({
        key: "performance-menu",
        label: "Menu",
        href: "/performance-menu",
        icon: UtensilsCrossed,
        isActive: (a) => a === "performance-menu",
      });
    }
    if (canSeeMoneyAllocation) {
      push({
        key: "money-allocation",
        label: "Alokasi",
        href: "/money-allocation",
        icon: Wallet,
        isActive: (a) => a === "money-allocation",
      });
    }
    if (canSeeMenu) {
      push({
        key: "menu",
        label: "Menu",
        href: "/menu",
        icon: UtensilsCrossed,
        isActive: (a) => a === "menu",
      });
    }
    if (canSeeInventory) {
      push({
        key: "inventory",
        label: "Stok",
        href: "/inventory",
        icon: Boxes,
        isActive: (a) => a === "inventory",
        showUnread: hasUnreadNotificationInGroup(hqOperationalStatus.notices, [
          "stock-transfer",
          "waste",
        ]),
      });
      push({
        key: "purchase-orders",
        label: "PO",
        href: "/purchase-orders",
        icon: FileText,
        isActive: (a) => a === "purchase-orders",
      });
      push({
        key: "stock-transfer",
        label: "Transfer",
        href: "/stock-transfer",
        icon: ArrowLeftRight,
        isActive: (a) => a === "stock-transfer",
        showUnread: hqOperationalStatus.stockUnread > 0,
      });
      push({
        key: "stock-opname",
        label: "Opname",
        href: "/stock-opname",
        icon: ClipboardList,
        isActive: (a) => a === "stock-opname",
      });
      push({
        key: "waste",
        label: "Waste",
        href: "/waste",
        icon: Trash2,
        isActive: (a) => a === "waste",
        showUnread: hqOperationalStatus.wasteUnread > 0,
      });
      push({
        key: "suppliers",
        label: "Supplier",
        href: "/suppliers",
        icon: Truck,
        isActive: (a) => a === "suppliers",
      });
    }
    if (canSeeOutlets) {
      push({
        key: "outlets",
        label: "Cabang",
        href: "/outlets",
        icon: Store,
        isActive: (a) => a === "outlets" || a === "outlet",
      });
    }
    if (canSeeStaff) {
      push({
        key: "staff",
        label: "Karyawan",
        href: "/staff",
        icon: UserCog,
        isActive: (a) => a === "staff",
      });
    }
    if (canSeeReports) {
      push({
        key: "customers",
        label: "CRM",
        href: "/customers",
        icon: UsersRound,
        isActive: (a) => a === "customers",
      });
      push({
        key: "vouchers",
        label: "Voucher",
        href: "/vouchers",
        icon: Percent,
        isActive: (a) => a === "vouchers",
      });
      push({
        key: "outlet-maintenance",
        label: "Perbaikan",
        href: "/outlet-maintenance",
        icon: Wrench,
        isActive: (a) => a === "outlet-maintenance",
        showUnread: hqOperationalStatus.maintenanceUnread > 0,
      });
    }
    if (showKdsLink && canSeeReports) {
      push({
        key: "dashboard",
        label: "KDS",
        href: "/kds",
        icon: ChefHat,
        isActive: () => false,
      });
    }
    push({
      key: "business-profile",
      label: "Bisnis",
      href: "/business-profile",
      icon: Building2,
      isActive: (a) => a === "business-profile" || a === "business",
    });
    push({
      key: "receipt-settings",
      label: "Struk",
      href: "/receipt-settings",
      icon: Receipt,
      isActive: (a) => a === "receipt-settings",
    });
    push({
      key: "printer-settings",
      label: "Printer",
      href: "/printer-settings",
      icon: Printer,
      isActive: (a) => a === "printer-settings",
    });
    push({
      key: "tax",
      label: "Pajak",
      href: "/tax",
      icon: Percent,
      isActive: (a) => a === "tax",
    });
    push({
      key: "payment",
      label: "Bayar",
      href: "/payment",
      icon: CreditCard,
      isActive: (a) => a === "payment",
    });
    push({
      key: "integration",
      label: "Integrasi",
      href: "/integration",
      icon: Puzzle,
      isActive: (a) => a === "integration",
    });
    push({
      key: "profile",
      label: "Profil",
      href: "/profile",
      icon: UserRound,
      isActive: (a) => a === "profile",
    });
    push({
      key: "language-settings",
      label: "Bahasa",
      href: "/language-settings",
      icon: Globe2,
      isActive: (a) => a === "language-settings" || a === "language",
    });
    if (isOwnerOrAdmin) {
      push({
        key: "security",
        label: "Keamanan",
        href: "/security",
        icon: ShieldCheck,
        isActive: (a) => a === "security",
      });
      push({
        key: "change-password",
        label: "Password",
        href: "/change-password",
        icon: KeyRound,
        isActive: (a) => a === "change-password",
      });
    }
    push({
      key: "login-activity",
      label: "Login",
      href: "/login-activity",
      icon: History,
      isActive: (a) => a === "login-activity",
    });
    return items;
  }, [
    canSeeInventory,
    canSeeMenu,
    canSeeMoneyAllocation,
    canSeeOutlets,
    canSeeReports,
    canSeeStaff,
    hqOperationalStatus,
    isCashier,
    isOwnerOrAdmin,
    showKdsLink,
  ]);

  const allItems = isPosMode ? posItems : hqItems;
  const shortcutKeys = isPosMode
    ? (["pos", "pos-orders", "pos-shift-cash", "pos-inventory"] as NavKey[])
    : (["dashboard", "pos", "orders", "menu"] as NavKey[]);

  const shortcuts = shortcutKeys
    .map((key) => allItems.find((i) => i.key === key))
    .filter(Boolean) as DockItem[];

  const dockGradient =
    "bg-gradient-to-r from-[#007D10] via-[#01420F] to-[#02060E]";

  const renderIconButton = (item: DockItem, compact: boolean) => {
    const Icon = item.icon;
    const selected = item.isActive(active);
    return (
      <Link
        key={`${item.href}-${item.label}`}
        to={item.href}
        tabIndex={compact || expanded ? undefined : -1}
        onClick={() => setExpanded(false)}
        className={cn(
          "relative flex flex-col items-center justify-center gap-0.5 transition-opacity duration-200 ease-out",
          compact ? "min-w-0 flex-1 py-1.5" : "rounded-xl p-2",
          compact
            ? selected
              ? "text-white"
              : "text-white/85 hover:text-white"
            : selected
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
        )}
      >
        <span className="relative inline-flex">
          <Icon className={cn(compact ? "size-5" : "size-5")} />
          {item.showUnread && (
            <span
              aria-hidden
              className={cn(
                "absolute -right-1 -top-1 size-2 rounded-full bg-red-500 ring-2",
                compact ? "ring-[#01420F]" : "ring-white",
              )}
            />
          )}
        </span>
        <span
          className={cn(
            "max-w-[4.5rem] truncate text-center font-bold leading-tight",
            compact ? "text-[0.62rem]" : "text-[0.68rem]",
          )}
        >
          {getNavLabel(item.key, item.label, t)}
        </span>
      </Link>
    );
  };

  return (
    <>
      {expanded && (
        <button
          type="button"
          aria-label="Tutup menu navigasi"
          className="fixed inset-0 z-40 min-[680px]:hidden bg-black/45 transition-opacity duration-200"
          onClick={() => setExpanded(false)}
        />
      )}
      <div
        className="fixed inset-x-3 bottom-3 z-50 flex items-end gap-2 min-[680px]:hidden pb-[env(safe-area-inset-bottom,0px)]"
        aria-label="Navigasi utama mobile"
      >
        <div
          className={cn(
            "min-w-0 flex-1 overflow-hidden border shadow-float transition-[max-height,border-radius,opacity] duration-300 ease-out will-change-transform origin-bottom",
            expanded
              ? "rounded-3xl border-border bg-white p-3 max-h-[min(70dvh,520px)] opacity-100"
              : cn("rounded-full border-white/20 p-1 max-h-14 opacity-100", dockGradient),
          )}
        >
          <div
            className={cn(
              "transition-[transform,opacity] duration-200 ease-out",
              expanded
                ? "max-h-[min(65dvh,480px)] translate-y-0 overflow-y-auto overscroll-contain opacity-100"
                : "pointer-events-none max-h-0 translate-y-2 overflow-hidden opacity-0",
            )}
            aria-hidden={!expanded}
          >
            <div className="mb-2 flex items-center gap-2 border-b border-border pb-2">
              <BarChart3 className="size-4 text-primary" />
              <span className="text-xs font-bold text-foreground">
                {isPosMode ? "Menu Kasir POS" : "Menu HQ Lengkap"}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {allItems.map((item) => renderIconButton(item, false))}
            </div>
          </div>
          <div
            className={cn(
              "transition-[transform,opacity] duration-200 ease-out",
              expanded
                ? "pointer-events-none absolute translate-y-2 opacity-0"
                : "translate-y-0 opacity-100",
            )}
          >
            {!expanded && (
              <div className="flex items-center justify-between gap-0.5">
                {shortcuts.map((item) => renderIconButton(item, true))}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          aria-label={expanded ? "Tutup menu" : "Buka semua menu"}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className={cn(
            "relative flex size-12 shrink-0 items-center justify-center rounded-full border border-white/20 text-white shadow-float transition-transform duration-300 ease-out will-change-transform",
            dockGradient,
          )}
        >
          <span className={cn("absolute transition-[transform,opacity] duration-200", expanded ? "rotate-45 opacity-0" : "rotate-0 opacity-100")}>
            <Plus className="size-6" />
          </span>
          <span className={cn("absolute transition-[transform,opacity] duration-200", expanded ? "rotate-0 opacity-100" : "-rotate-45 opacity-0")}>
            <X className="size-6" />
          </span>
        </button>
      </div>
    </>
  );
}