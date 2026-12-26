import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bell, Settings2 } from "lucide-react";
import { useAnimatedPresence } from "@/hooks/use-animated-presence";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
    const readActivityKeys = readOwnerActivityReadKeys(businessId);
    return buildOwnerNotificationCenter({
      ...feed,
      prefs,
      readActivityKeys,
    });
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
            borderColor: FOREST.deep,
            background: `linear-gradient(165deg, ${FOREST.ink} 0%, ${FOREST.deep} 55%, ${FOREST.ink} 100%)`,
          }}
        >
          <div
            className="flex items-center justify-between border-b px-3.5 py-3"
            style={{ borderColor: "rgba(236,247,238,0.12)" }}
          >
            <p className="text-xs font-black tracking-wide" style={{ color: FOREST.accent }}>
              Pusat Notifikasi
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Preferensi notifikasi"
                onClick={() => setPrefsOpen((v) => !v)}
                className="rounded-lg p-1.5 transition-colors hover:bg-white/10"
              >
                <Settings2 className="size-3.5" style={{ color: FOREST.accent }} />
              </button>
            </div>
          </div>

          <div className="flex gap-1 p-2" style={{ backgroundColor: "rgba(2,6,14,0.35)" }}>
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
                  tab === key ? "text-white shadow-sm" : "text-white/60 hover:text-white/80",
                )}
                style={
                  tab === key
                    ? { backgroundColor: FOREST.primary }
                    : { backgroundColor: "rgba(255,255,255,0.06)" }
                }
              >
                {label}
                {count > 0 && (
                  <span
                    className="rounded-full px-1.5 py-0 text-[9px] font-black"
                    style={{ backgroundColor: key === "action" ? FOREST.urgent : FOREST.accent, color: FOREST.ink }}
                  >
                    {count > 99 ? "99+" : count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {prefsOpen && (
            <div
              className="max-h-48 overflow-y-auto border-b px-3 py-2 text-[10px]"
              style={{ borderColor: "rgba(236,247,238,0.12)", color: FOREST.accent }}
            >
              <p className="mb-2 font-bold">Kategori yang ditampilkan</p>
              {(Object.keys(CATEGORY_LABELS) as OwnerNotificationCategoryKey[]).map((key) => (
                <label
                  key={key}
                  className="mb-1.5 flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-0.5 hover:bg-white/5"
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
                  type="number"
                  min={1}
                  step={1000}
                  value={prefs.largeCashOutThreshold}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (!Number.isFinite(n) || n <= 0) return;
                    setPrefs(saveOwnerNotificationPreferences({ ...prefs, largeCashOutThreshold: n }));
                  }}
                  className="mt-1 w-full rounded-lg border border-white/20 bg-black/30 px-2 py-1 text-white"
                />
              </label>
            </div>
          )}

          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-[10px] font-medium text-white/50">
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
              <p className="px-2 py-8 text-center text-xs text-white/45">
                {tab === "action" ? "Tidak ada tindakan yang menunggu." : "Belum ada aktivitas hari ini."}
              </p>
            ) : (
              list.slice(0, 12).map((item) => (
                <Link
                  key={item.id}
                  to={item.route as "/"}
                  onClick={() => onItemClick(item)}
                  className="mb-1 block rounded-xl px-2.5 py-2 transition-transform duration-150 ease-out active:scale-[0.98] hover:bg-white/8"
                >
                  <p
                    className="text-xs font-bold"
                    style={{ color: item.urgent ? FOREST.urgent : "#FFFFFF" }}
                  >
                    {item.title}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-white/55">{item.body}</p>
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}