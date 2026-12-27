import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bell, Settings2 } from "lucide-react";
import { useAnimatedPresence } from "@/hooks/use-animated-presence";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatNumberWithDots, parseNumberFromDots } from "@/lib/input-formatters";
import type { OwnerNotificationCenterSnapshot } from "@/lib/owner-notifications";
import {
  getCachedOwnerNotificationCenter,
  setOwnerNotificationDisplayCache,
} from "@/lib/owner-notification-display-cache";
import {
  readOwnerNotificationPreferences,
  saveOwnerNotificationPreferences,
  type OwnerNotificationCategoryKey,
  type OwnerNotificationPreferences,
} from "@/lib/owner-notification-preferences";
import {
  buildOwnerNotificationCenter,
  markAllOwnerActivityRead,
  markOwnerActivityRead,
  readOwnerActivityReadKeys,
  type BuildOwnerNotificationsInput,
  type OwnerNotificationItem,
} from "@/lib/owner-notifications";

const EMPTY_CENTER: OwnerNotificationCenterSnapshot = {
  actionItems: [],
  activityItems: [],
  actionBadgeCount: 0,
  unreadActivityCount: 0,
};

const FOREST = {
  primary: "#007D10",
  deep: "#01420F",
  ink: "#02060E",
  accent: "#ECF7EE",
  urgent: "#B91C1C",
};

const CATEGORY_LABELS: Record<OwnerNotificationCategoryKey, string> = {
  stock_pending: "Permintaan stok pending",
  maintenance_open: "Laporan kerusakan terbuka",
  stock_critical: "Stok bahan kritis",
  sop_missed: "SOP terlewat",
  shift_cash_anomaly: "Selisih kas shift",
  shift_lifecycle: "Buka / tutup shift",
  void_or_cancel: "Void & pembatalan",
  large_cash_out: "Kas keluar besar",
  stock_restock: "Stok masuk / restock",
};

export type OwnerNotificationFeed = Omit<
  BuildOwnerNotificationsInput,
  "prefs" | "readActivityKeys" | "nowMs"
>;

type TabKey = "action" | "activity";

export function HqOwnerNotificationBell({
  businessId,
  feed,
  ready,
  businessSettings,
}: {
  businessId: string;
  feed: OwnerNotificationFeed | null;
  ready: boolean;
  businessSettings?: Record<string, unknown> | null;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<TabKey>("action");
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefs, setPrefs] = useState<OwnerNotificationPreferences>(() =>
    readOwnerNotificationPreferences(businessSettings),
  );
  const [readBump, setReadBump] = useState(0);
  const isMounted = useAnimatedPresence(open, 150);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPrefs(readOwnerNotificationPreferences(businessSettings));
  }, [businessId, businessSettings]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !popoverRef.current?.contains(event.target)) {
        setOpen(false);
        setPrefsOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setPrefsOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const center = useMemo(() => {
    void readBump;
    if (!feed) {
      return getCachedOwnerNotificationCenter(businessId);
    }
    const readActivityKeys = readOwnerActivityReadKeys(businessId);
    const built = buildOwnerNotificationCenter({
      ...feed,
      prefs,
      readActivityKeys,
    });
    setOwnerNotificationDisplayCache(businessId, { center: built, feed, ready });
    return built;
  }, [feed, prefs, businessId, readBump]);

  const badge = center.actionBadgeCount;
  const activityUnread = center.unreadActivityCount;

  const toggleCategory = (key: OwnerNotificationCategoryKey) => {
    const next = {
      ...prefs,
      enabled: { ...prefs.enabled, [key]: !prefs.enabled[key] },
    };
    setPrefs(saveOwnerNotificationPreferences(next));
  };

  const onItemClick = (item: OwnerNotificationItem) => {
    if (item.tab === "activity" && item.activityKey) {
      markOwnerActivityRead(businessId, [item.activityKey]);
      setReadBump((n) => n + 1);
    }
    setOpen(false);
  };

  const markAllActivity = () => {
    markAllOwnerActivityRead(businessId, center.activityItems);
    setReadBump((n) => n + 1);
  };

  const list = tab === "action" ? center.actionItems : center.activityItems;

  return (
    <div ref={popoverRef} className="relative shrink-0">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Notifikasi Owner${badge ? `, ${badge} perlu tindakan` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="relative size-8 sm:size-9 rounded-xl border-border bg-card/80 shadow-xs"
      >
        <Bell className="size-4" style={{ color: FOREST.primary }} />
        {badge > 0 && (
          <span
            aria-label={`${badge} perlu tindakan`}
            className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-0.5 text-[9px] font-black text-white ring-2 ring-card"
            style={{ backgroundColor: FOREST.urgent }}
          >
            {badge > 9 ? "9+" : badge}
          </span>
        )}
      </Button>
      {isMounted && (
        <div
          data-state={open ? "open" : "closed"}
          className="ios-popover-content absolute right-0 top-full z-50 mt-2 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border shadow-lg"
          style={{
            transformOrigin: "top right",
            borderColor: "#E5E7EB",
            backgroundColor: "#FFFFFF",
            boxShadow: "0 12px 40px rgba(2, 6, 14, 0.12)",
          }}
        >
          <div
            className="flex items-center justify-between border-b px-3.5 py-3 text-white"
            style={{
              borderColor: "#E5E7EB",
              background: `linear-gradient(135deg, ${FOREST.primary} 0%, ${FOREST.deep} 55%, ${FOREST.ink} 100%)`,
            }}
          >
            <p className="text-xs font-black tracking-wide">Pusat Notifikasi</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Preferensi notifikasi"
                onClick={() => setPrefsOpen((v) => !v)}
                className="rounded-lg p-1.5 transition-colors hover:bg-white/15"
              >
                <Settings2 className="size-3.5 text-white" />
              </button>
            </div>
          </div>

          <div className="flex gap-1 border-b border-[#E5E7EB] bg-[#ECF7EE] p-2">
            {(
              [
                ["action", "Perlu Tindakan", badge],
                ["activity", "Semua Aktivitas", activityUnread],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1 rounded-xl px-2 py-2 text-[10px] font-bold transition-all",
                  tab === key ? "text-white shadow-sm" : "text-[#374151] hover:text-[#111827]",
                )}
                style={
                  tab === key
                    ? { backgroundColor: FOREST.primary }
                    : { backgroundColor: "#FFFFFF" }
                }
              >
                {label}
                {count > 0 && (
                  <span
                    className="rounded-full px-1.5 py-0 text-[9px] font-black"
                    style={{ backgroundColor: key === "action" ? FOREST.urgent : FOREST.deep, color: "#FFFFFF" }}
                  >
                    {count > 99 ? "99+" : count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {prefsOpen && (
            <div className="max-h-48 overflow-y-auto border-b border-[#E5E7EB] bg-white px-3 py-2 text-[10px] text-[#374151]">
              <p className="mb-2 font-bold">Kategori yang ditampilkan</p>
              {(Object.keys(CATEGORY_LABELS) as OwnerNotificationCategoryKey[]).map((key) => (
                <label
                  key={key}
                  className="mb-1.5 flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-0.5 hover:bg-[#ECF7EE]"
                >
                  <span>{CATEGORY_LABELS[key]}</span>
                  <input
                    type="checkbox"
                    checked={prefs.enabled[key] !== false}
                    onChange={() => toggleCategory(key)}
                    className="size-3.5 accent-[#007D10]"
                  />
                </label>
              ))}
              <label className="mt-2 block">
                <span className="font-semibold">Ambang kas keluar (Rp)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatNumberWithDots(prefs.largeCashOutThreshold)}
                  onChange={(e) => {
                    const n = parseNumberFromDots(e.target.value);
                    if (!Number.isFinite(n) || n <= 0) return;
                    setPrefs(saveOwnerNotificationPreferences({ ...prefs, largeCashOutThreshold: n }));
                  }}
                  className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[#111827] font-semibold"
                />
              </label>
            </div>
          )}

          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-[10px] font-medium text-[#6B7280]">
              {!ready ? "Memuat…" : tab === "activity" && activityUnread > 0
                ? `${activityUnread} belum dibaca`
                : tab === "action"
                  ? `${center.actionItems.length} item`
                  : `${center.activityItems.length} aktivitas`}
            </span>
            {tab === "activity" && activityUnread > 0 && (
              <button
                type="button"
                onClick={markAllActivity}
                className="text-[10px] font-bold hover:underline"
                style={{ color: FOREST.primary }}
              >
                Tandai semua dibaca
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto p-2 pt-0">
            {list.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-[#6B7280]">
                {tab === "action" ? "Tidak ada tindakan yang menunggu." : "Belum ada aktivitas hari ini."}
              </p>
            ) : (
              list.slice(0, 12).map((item) => (
                <Link
                  key={item.id}
                  to={item.route as "/"}
                  onClick={() => onItemClick(item)}
                  className="mb-1 block rounded-xl border border-transparent px-2.5 py-2 transition-transform duration-150 ease-out active:scale-[0.98] hover:border-[#E5E7EB] hover:bg-[#ECF7EE]"
                >
                  <p
                    className="text-xs font-bold"
                    style={{ color: item.urgent ? FOREST.urgent : "#111827" }}
                  >
                    {item.title}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-[#4B5563]">{item.body}</p>
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}