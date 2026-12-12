import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { RefreshCw, ArrowLeft, Wifi, WifiOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  fetchKdsTicketsForOutlet,
  setKdsTicketStatus,
  type KdsTicketRecord,
} from "@/services/kds.service";
import { getOutletList } from "@/services/outlet.service";
import { parseOutletOperationalConfig } from "@/lib/outlet-operational-config";
import { formatKitchenChannelLabel } from "@/lib/kitchen-ticket";
import { playSound } from "@/lib/pos-sound-engine";
import {
  kdsActionLabel,
  nextKdsStatus,
  prevKdsStatus,
  type KdsStation,
  type KdsStatus,
} from "@/lib/kds-ticket";
import { KDS_POLL_INTERVAL_MS } from "@/lib/egress-budget";

const POLL_MS = KDS_POLL_INTERVAL_MS;
const KDS_OUTLET_KEY = "kebabschoicepos_kds_outlet_id";
const ACCENT = "#1B7F4E";

type DisplayItem = {
  quantity: number;
  name: string;
  variantLines: string[];
  modifierLines: string[];
  notes: string | null;
};

function isUuid(v: string | null | undefined): v is string {
  return !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

function resolveInitialOutletId(): string {
  if (typeof window === "undefined") return "";
  try {
    const fromQuery = new URLSearchParams(window.location.search).get("outlet");
    if (isUuid(fromQuery)) return fromQuery;
    const candidates = [
      localStorage.getItem(KDS_OUTLET_KEY),
      localStorage.getItem("kebabschoicepos_selected_outlet_id"),
      localStorage.getItem("kebabschoicepos_active_outlet_id"),
    ];
    for (const c of candidates) if (isUuid(c)) return c;
    const raw = localStorage.getItem("kebabschoicepos_active_outlet");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isUuid(parsed?.id)) return parsed.id;
    }
  } catch {
    /* ignore */
  }
  return "";
}

function formatElapsed(createdAt: string, nowMs: number): string {
  const start = Date.parse(createdAt);
  if (!Number.isFinite(start)) return "--:--";
  const sec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function elapsedMinutes(createdAt: string, nowMs: number): number {
  const start = Date.parse(createdAt);
  return Number.isFinite(start) ? (nowMs - start) / 60000 : 0;
}

function ticketItems(raw: unknown): DisplayItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const o = (row || {}) as Record<string, unknown>;
    return {
      quantity: Number(o.quantity) || 1,
      name: String(o.name || "Item"),
      variantLines: Array.isArray(o.variant_lines) ? (o.variant_lines as string[]) : [],
      modifierLines: Array.isArray(o.modifier_lines) ? (o.modifier_lines as string[]) : [],
      notes: typeof o.notes === "string" && o.notes.trim() ? o.notes.trim() : null,
    };
  });
}

const STATUS_LABEL: Record<KdsStatus, string> = {
  new: "Baru",
  preparing: "Diproses",
  ready: "Siap Saji",
  served: "Selesai",
};

export function KdsDisplayPage() {
  const [outletId, setOutletId] = useState<string>("");
  const [outletOptions, setOutletOptions] = useState<{ id: string; name: string }[]>([]);
  const [stationFilter, setStationFilter] = useState<KdsStation | "all">("all");
  const [tab, setTab] = useState<"active" | "done">("active");
  const [tickets, setTickets] = useState<KdsTicketRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [realtimeOk, setRealtimeOk] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const reloadSeq = useRef(0);
  const previousTicketIds = useRef<Set<string> | null>(null);
  const [incomingTicketIds, setIncomingTicketIds] = useState<Set<string>>(() => new Set());
  const incomingTicketTimer = useRef<number | null>(null);

  useEffect(() => {
    setOutletId(resolveInitialOutletId());
    void getOutletList()
      .then((list) => {
        const opts = list
          .filter((o) => parseOutletOperationalConfig(o).enable_kds)
          .map((o) => ({
            id: o.id,
            name: (o as { outlet_name?: string }).outlet_name || o.name || "Outlet",
          }));
        setOutletOptions(opts);
        setOutletId((cur) => cur || (opts.length === 1 ? opts[0]?.id ?? cur : cur));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    previousTicketIds.current = null;
    setIncomingTicketIds(new Set());
  }, [outletId]);

  useEffect(() => {
    if (!outletId) return;
    try {
      localStorage.setItem(KDS_OUTLET_KEY, outletId);
    } catch {
      /* ignore */
    }
  }, [outletId]);

  const reload = useCallback(async () => {
    if (!outletId) {
      setTickets([]);
      setLoading(false);
      return;
    }
    const seq = ++reloadSeq.current;
    setLoading(true);
    try {
      const rows = await fetchKdsTicketsForOutlet(outletId, { activeOnly: true });
      if (seq === reloadSeq.current) {
        const nextIds = new Set(rows.map((ticket) => ticket.id));
        const previousIds = previousTicketIds.current;
        const incoming = previousIds
          ? rows.filter((ticket) => ticket.status === "new" && !previousIds.has(ticket.id))
          : [];
        previousTicketIds.current = nextIds;
        if (incoming.length > 0) {
          const incomingIds = incoming.map((ticket) => ticket.id);
          setIncomingTicketIds((current) => new Set([...current, ...incomingIds]));
          playSound("kds_new_order");
          if (incomingTicketTimer.current !== null) window.clearTimeout(incomingTicketTimer.current);
          incomingTicketTimer.current = window.setTimeout(() => {
            setIncomingTicketIds((current) => {
              const next = new Set(current);
              incomingIds.forEach((id) => next.delete(id));
              return next;
            });
            incomingTicketTimer.current = null;
          }, 700);
        }
        setTickets(rows);
      }
    } finally {
      if (seq === reloadSeq.current) setLoading(false);
    }
  }, [outletId]);

  // Initial load + fallback polling setiap 10 detik
  useEffect(() => {
    void reload();
    const id = window.setInterval(() => {
      // Layar dapur yang dimatikan tidak perlu menarik tiket terus-menerus.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void reload();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [reload]);

  // Jam berjalan untuk durasi tunggu (tanpa memicu fetch)
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Supabase Realtime
  useEffect(() => {
    if (!outletId) return;
    const channel = supabase
      .channel(`kds-tickets-${outletId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "kds_tickets",
          filter: `outlet_id=eq.${outletId}`,
        },
        () => void reload(),
      )
      .subscribe((status) => setRealtimeOk(status === "SUBSCRIBED"));
    return () => {
      setRealtimeOk(false);
      void supabase.removeChannel(channel);
    };
  }, [outletId, reload]);

  const { activeTickets, doneToday, counts } = useMemo(() => {
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const startMs = dayStart.getTime();
    const active: KdsTicketRecord[] = [];
    const done: KdsTicketRecord[] = [];
    const c = { all: 0, kitchen: 0, bar: 0 };
    for (const t of tickets) {
      if (t.status !== "served") {
        c.all += 1;
        c[t.station === "bar" ? "bar" : "kitchen"] += 1;
      }
      if (stationFilter !== "all" && t.station !== stationFilter) continue;
      if (t.status !== "served") {
        active.push(t);
        continue;
      }
      const doneAt = Date.parse(t.completed_at || t.updated_at);
      if (Number.isFinite(doneAt) && doneAt >= startMs) done.push(t);
    }
    active.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    done.sort(
      (a, b) =>
        Date.parse(b.completed_at || b.updated_at) - Date.parse(a.completed_at || a.updated_at),
    );
    return { activeTickets: active, doneToday: done, counts: c };
  }, [tickets, stationFilter]);

  const shown = tab === "active" ? activeTickets : doneToday;

  async function changeStatus(ticket: KdsTicketRecord, status: KdsStatus) {
    setBusyId(ticket.id);
    const nowIso = new Date().toISOString();
    setTickets((prev) =>
      prev.map((t) =>
        t.id === ticket.id
          ? { ...t, status, updated_at: nowIso, completed_at: status === "served" ? nowIso : null }
          : t,
      ),
    );
    const ok = await setKdsTicketStatus(ticket.id, status);
    setBusyId(null);
    if (!ok) void reload();
  }

  return (
    <div className="min-h-screen bg-neutral-100 text-neutral-900 flex flex-col">
      <header className="sticky top-0 z-10 border-b border-neutral-300 bg-white px-3 sm:px-4 py-3 flex flex-wrap items-center gap-3 justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <Button variant="ghost" size="sm" asChild className="h-10">
            <Link to="/pos">
              <ArrowLeft className="h-4 w-4 mr-1" />
              POS
            </Link>
          </Button>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">Layar Dapur / Bar</h1>
          <span
            className={cn(
              "inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-md border",
              realtimeOk
                ? "border-[#1B7F4E]/40 text-[#1B7F4E]"
                : "border-neutral-300 text-neutral-500",
            )}
            title={realtimeOk ? "Realtime aktif" : "Mode polling 10 detik"}
          >
            {realtimeOk ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {realtimeOk ? "Live" : "Polling"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {outletOptions.length > 1 && (
            <select
              className="h-10 rounded-lg border border-neutral-300 bg-white px-2 text-sm font-semibold"
              value={outletId}
              onChange={(e) => setOutletId(e.target.value)}
            >
              <option value="">Pilih cabang</option>
              {outletOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}
          <div className="flex rounded-lg border border-neutral-300 overflow-hidden">
            {(
              [
                ["all", "Semua", counts.all],
                ["kitchen", "Dapur", counts.kitchen],
                ["bar", "Bar", counts.bar],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStationFilter(key)}
                className={cn(
                  "px-4 h-10 text-sm font-bold transition-colors",
                  stationFilter === key ? "text-white" : "bg-white text-neutral-700",
                )}
                style={stationFilter === key ? { backgroundColor: ACCENT } : undefined}
              >
                {label}
                <span className="ml-1.5 tabular-nums opacity-80">{count}</span>
              </button>
            ))}
          </div>
          <div className="flex rounded-lg border border-neutral-300 overflow-hidden">
            <button
              type="button"
              onClick={() => setTab("active")}
              className={cn(
                "px-3 h-10 text-sm font-bold",
                tab === "active" ? "bg-neutral-900 text-white" : "bg-white text-neutral-700",
              )}
            >
              Antrean
            </button>
            <button
              type="button"
              onClick={() => setTab("done")}
              className={cn(
                "px-3 h-10 text-sm font-bold",
                tab === "done" ? "bg-neutral-900 text-white" : "bg-white text-neutral-700",
              )}
            >
              Selesai Hari Ini
              <span className="ml-1.5 tabular-nums opacity-80">{doneToday.length}</span>
            </button>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void reload()}
            className="h-10 w-10 p-0"
            aria-label="Muat ulang"
          >
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
        </div>
      </header>

      {!outletId ? (
        <div className="flex-1 flex items-center justify-center p-8 text-center text-neutral-600 text-base">
          Pilih cabang terlebih dahulu (buka KDS dari POS cabang atau pilih cabang di atas).
        </div>
      ) : (
        <main className="flex-1 p-3 sm:p-4 grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 content-start">
          {shown.length === 0 ? (
            <div className="col-span-full text-center py-20 text-neutral-500 text-lg font-semibold">
              {tab === "active" ? "Tidak ada antrean aktif" : "Belum ada pesanan selesai hari ini"}
            </div>
          ) : (
            shown.map((ticket) => {
              const items = ticketItems(ticket.items);
              const status = ticket.status as KdsStatus;
              const channel = formatKitchenChannelLabel({
                channel: ticket.order_channel,
                tableNumber: ticket.table_number,
              });
              const showTable =
                ticket.table_number && !channel.toLowerCase().includes("meja");
              const action = kdsActionLabel(status);
              const mins = elapsedMinutes(ticket.created_at, nowMs);
              const late = tab === "active" && mins >= 15;
              return (
                <article
                  key={ticket.id}
                  className={cn(
                    "rounded-xl border-2 bg-white flex flex-col overflow-hidden",
                    incomingTicketIds.has(ticket.id) && "pos-kds-ticket-enter",
                    status === "ready"
                      ? "border-[#1B7F4E]"
                      : status === "preparing"
                        ? "border-neutral-800"
                        : "border-neutral-300",
                  )}
                >
                  <div
                    className={cn(
                      "px-4 py-3 flex justify-between items-start gap-3",
                      status === "ready" ? "text-white" : "border-b border-neutral-200",
                    )}
                    style={status === "ready" ? { backgroundColor: ACCENT } : undefined}
                  >
                    <div className="min-w-0">
                      <p className="text-2xl font-black font-mono leading-tight break-all">
                        {ticket.order_number}
                      </p>
                      <p className="text-sm font-bold mt-1 opacity-90">
                        {channel}
                        {showTable ? ` · Meja ${ticket.table_number}` : ""}
                      </p>
                      <p className="text-xs uppercase tracking-wider font-bold mt-1 opacity-80">
                        {ticket.station === "bar" ? "Bar" : "Dapur"} · {STATUS_LABEL[status]}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={cn(
                          "text-3xl font-mono font-black tabular-nums leading-none",
                          late && status !== "ready" && "text-red-700",
                        )}
                      >
                        {tab === "done"
                          ? new Date(ticket.completed_at || ticket.updated_at).toLocaleTimeString(
                              "id-ID",
                              { hour: "2-digit", minute: "2-digit" },
                            )
                          : formatElapsed(ticket.created_at, nowMs)}
                      </p>
                      <p className="text-[0.7rem] uppercase font-semibold mt-1 opacity-70">
                        {tab === "done" ? "selesai" : "menunggu"}
                      </p>
                    </div>
                  </div>
                  <ul className="px-4 py-3 flex-1 space-y-2.5">
                    {items.map((it, idx) => (
                      <li key={idx} className="border-b border-neutral-100 pb-2.5 last:border-0 last:pb-0">
                        <div className="flex gap-2 items-baseline">
                          <span className="font-black text-xl tabular-nums shrink-0">
                            {it.quantity}x
                          </span>
                          <span className="font-bold text-lg leading-snug">{it.name}</span>
                        </div>
                        {[...it.variantLines, ...it.modifierLines].map((v, i) => (
                          <p key={`${v}-${i}`} className="text-base text-neutral-700 pl-8 leading-snug">
                            {v}
                          </p>
                        ))}
                        {it.notes ? (
                          <p className="text-base font-bold text-neutral-900 border-l-4 border-neutral-900 bg-neutral-100 pl-2 py-1 mt-1.5 ml-8">
                            Catatan: {it.notes}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  <div className="p-3 border-t border-neutral-200 bg-neutral-50 flex gap-2">
                    {tab === "done" ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busyId === ticket.id}
                        className="flex-1 h-12 text-base font-bold"
                        onClick={() => {
                          const prev = prevKdsStatus(status);
                          if (prev) void changeStatus(ticket, prev);
                        }}
                      >
                        Undo
                      </Button>
                    ) : action ? (
                      <Button
                        type="button"
                        disabled={busyId === ticket.id}
                        className="flex-1 h-12 text-base font-bold text-white hover:opacity-90"
                        style={{ backgroundColor: status === "new" ? "#171717" : ACCENT }}
                        onClick={() => {
                          const next = nextKdsStatus(status);
                          if (next) void changeStatus(ticket, next);
                        }}
                      >
                        {action}
                      </Button>
                    ) : null}
                  </div>
                </article>
              );
            })
          )}
        </main>
      )}
    </div>
  );
}
