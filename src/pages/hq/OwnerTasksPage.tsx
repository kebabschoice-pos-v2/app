import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  ListTodo,
  Lock,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Store,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import {
  buildMonthGrid,
  buildOutletNameMap,
  buildGoogleCalendarUrlForTask,
  agendaDayCounts,
  composeWibInstant,
  entryTypeOf,
  groupOwnerAgenda,
  OWNER_ENTRY_TYPE_LABEL,
  resolveOutletName,
  toWibClockLabel,
  toWibDateLabel,
  toWibDayKey,
  AGENDA_MONTH_LABEL,
  AGENDA_WEEKDAY_LABEL,
  type OwnerTaskEntryType,
} from "@/lib/owner-agenda";
import {
  createOwnerTask,
  fetchOutletLookup,
  fetchOwnerMonitoring,
  deleteOwnerTask,
  listOwnerTasks,
  updateOwnerTaskStatus,
  type OwnerTaskRow,
} from "@/services/owner-tasks.service";
import {
  filterCompletedRoutineRollovers,
  nextRoutineDueAtForCompletedTask,
  routineLockState,
  type OwnerTaskRecurrence,
  type RoutineLockState,
} from "@/lib/owner-task-recurrence";

type AgendaTab = "today" | "overdue" | "upcoming" | "routine" | "done" | "calendar";

type Monitoring = Awaited<ReturnType<typeof fetchOwnerMonitoring>>;

const RECURRENCE_LABEL: Record<OwnerTaskRecurrence, string> = {
  none: "Sekali",
  daily: "Harian",
  weekly: "Mingguan",
  monthly: "Bulanan",
};

const RECURRENCE_DAYS_LABEL: Record<Exclude<OwnerTaskRecurrence, "none">, string> = {
  daily: "besok",
  weekly: "7 hari lagi",
  monthly: "bulan depan",
};

/** Jumlah riwayat "Selesai" yang tampil sebelum tombol "Tampilkan lebih banyak". */
const DONE_PAGE_SIZE = 10;

export function OwnerTasksPage({ businessId }: { businessId: string }) {
  const [tasks, setTasks] = useState<OwnerTaskRow[]>([]);
  const [outletNames, setOutletNames] = useState<Record<string, string>>({});
  const [monitoring, setMonitoring] = useState<Monitoring | null>(null);

  const [tab, setTab] = useState<Exclude<AgendaTab, "calendar">>("today");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [doneVisible, setDoneVisible] = useState(DONE_PAGE_SIZE);
  const [query, setQuery] = useState("");
  const [outletFilter, setOutletFilter] = useState("");

  const [title, setTitle] = useState("");
  const [entryType, setEntryType] = useState<OwnerTaskEntryType>("task");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [location, setLocation] = useState("");
  const [outletId, setOutletId] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high">("medium");
  const [recurrence, setRecurrence] = useState<OwnerTaskRecurrence>("none");
  const [saving, setSaving] = useState(false);
  /** ID tugas yang sudah di-klik "Selesai" di UI (optimistic, menunggu jaringan). */
  const [pendingDoneIds, setPendingDoneIds] = useState<Set<string>>(() => new Set());
  /** Lock in-flight UI: satu klik per tugas, tidak pernah request ganda. */
  const pendingDoneRef = useRef<Set<string>>(new Set());
  /** ID tugas yang sedang dihapus (optimistic, menunggu jaringan). */
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<string>>(() => new Set());
  const pendingDeleteRef = useRef<Set<string>>(new Set());
  /** Tugas yang menunggu konfirmasi hapus di dialog. */
  const [deleteTarget, setDeleteTarget] = useState<OwnerTaskRow | null>(null);

  const [monthCursor, setMonthCursor] = useState(() => {
    const key = toWibDayKey();
    return { year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) };
  });
  const [selectedDay, setSelectedDay] = useState(() => toWibDayKey());

  const reload = useCallback(async () => {
    if (!businessId) return;
    const [rows, outlets, snapshot] = await Promise.all([
      listOwnerTasks(businessId),
      fetchOutletLookup(businessId),
      fetchOwnerMonitoring(businessId),
    ]);
    setTasks(rows);
    setOutletNames(buildOutletNameMap(outlets));
    setMonitoring(snapshot);
  }, [businessId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /**
   * Daftar tugas yang ditampilkan.
   *
   * Optimistic UI: begitu owner menekan "Selesai", baris tugas langsung dibaca
   * sebagai `done` di UI (centang hijau + teks tercoret + pindah ke kelompok
   * Selesai) TANPA menunggu jaringan. Jadwal rutin berikutnya muncul setelah
   * server merespons, lalu `reload()` menyelaraskan data.
   */
  const optimisticTasks = useMemo<OwnerTaskRow[]>(() => {
    if (pendingDoneIds.size === 0) return tasks;
    return tasks.map((task) =>
      pendingDoneIds.has(task.id)
        ? {
            ...task,
            status: "done" as const,
            completed_at: task.completed_at ?? new Date().toISOString(),
          }
        : task,
    );
  }, [tasks, pendingDoneIds]);

  const activeTasks = useMemo(
    () => filterCompletedRoutineRollovers(optimisticTasks),
    [optimisticTasks],
  );
  const dayCounts = useMemo(() => agendaDayCounts(activeTasks), [activeTasks]);
  const grid = useMemo(() => buildMonthGrid(monthCursor.year, monthCursor.month), [monthCursor]);
  const dayAgenda = useMemo(
    () => activeTasks.filter((task) => task.due_at && toWibDayKey(task.due_at) === selectedDay),
    [activeTasks, selectedDay],
  );
  const nextRoutineDueById = useMemo(() => {
    const nextDueById: Record<string, string> = {};
    for (const task of optimisticTasks) {
      const nextDue = nextRoutineDueAtForCompletedTask(task, optimisticTasks);
      if (nextDue) nextDueById[task.id] = nextDue;
    }
    return nextDueById;
  }, [optimisticTasks]);

  /**
   * Status kunci per tugas rutin. Dihitung dari seluruh baris (termasuk yang
   * selesai) supaya jadwal periode berikutnya tahu bahwa periode sebelumnya
   * sudah diselesaikan → tidak bisa dicentang lagi sebelum tanggalnya tiba.
   */
  const lockStates = useMemo(() => {
    const map: Record<string, RoutineLockState> = {};
    for (const task of optimisticTasks) {
      if (task.recurrence === "none") continue;
      map[task.id] = routineLockState(task, optimisticTasks);
    }
    return map;
  }, [optimisticTasks]);

  // Filter ringkas: teks bebas + cabang. Berlaku ke setiap tab.
  const filteredTasks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return activeTasks.filter((task) => {
      if (outletFilter && (task.outlet_id || "") !== outletFilter) return false;
      if (!needle) return true;
      const haystack = [task.title, task.location, task.description, task.category]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [activeTasks, query, outletFilter]);

  const filteredGroups = useMemo(() => groupOwnerAgenda(filteredTasks), [filteredTasks]);
  const filteredDayAgenda = useMemo(
    () => filteredTasks.filter((task) => task.due_at && toWibDayKey(task.due_at) === selectedDay),
    [filteredTasks, selectedDay],
  );

  const outletOptions = useMemo(
    () => Object.entries(outletNames).sort((a, b) => a[1].localeCompare(b[1], "id")),
    [outletNames],
  );

  const resetForm = () => {
    setTitle("");
    setDueDate("");
    setDueTime("");
    setLocation("");
    setRecurrence("none");
    setPriority("medium");
  };

  const closeForm = () => {
    setFormOpen(false);
    resetForm();
  };

  const quickAddOnDay = (dayKey: string) => {
    setSelectedDay(dayKey);
    setDueDate(dayKey);
    setDueTime("09:00");
    setEntryType("appointment");
    setFormOpen(true);
  };

  const openCreateForm = () => {
    resetForm();
    const today = toWibDayKey();
    setDueDate(today);
    setDueTime("09:00");
    setEntryType("task");
    setFormOpen(true);
  };

  const addTask = async () => {
    if (!title.trim()) {
      toast.error("Isi judul terlebih dahulu");
      return;
    }
    const dueAt = dueDate ? composeWibInstant(dueDate, dueTime || "09:00") : null;
    if (dueDate && !dueAt) {
      toast.error("Tanggal atau jam tidak valid");
      return;
    }
    setSaving(true);
    try {
      await createOwnerTask({
        businessId,
        outletId: outletId || null,
        title,
        entryType,
        location: location || null,
        dueAt,
        priority,
        recurrence,
        category: entryType === "appointment" ? "janji" : null,
      });
      toast.success(entryType === "appointment" ? "Janji disimpan" : "Tugas disimpan");
      closeForm();
      await reload();
    } catch {
      toast.error("Gagal menyimpan agenda");
    } finally {
      setSaving(false);
    }
  };

  /**
   * Klik "Selesai" — optimistic, instan.
   *
   * 1. Lock in-flight per task ID (ref sinkron) → satu klik = satu request.
   * 2. UI langsung berubah (centang + coret + pindah ke Selesai) dalam 0ms.
   * 3. Update Supabase + pembuatan jadwal rutin berikutnya berjalan di background.
   * 4. Gagal → baris dikembalikan (rollback) dan toast error ditampilkan.
   */
  const markDone = useCallback(
    async (task: OwnerTaskRow) => {
      if (task.status === "done") return;
      if (pendingDoneRef.current.has(task.id)) return;
      pendingDoneRef.current.add(task.id);

      const completedSnapshot = new Date().toISOString();
      setPendingDoneIds((prev) => new Set(prev).add(task.id));
      // Sembunyikan baris dari kelompok aktif segera (state lokal) agar tidak
      // menunggu refetch; sumber kebenaran tetap `pendingDoneIds`.
      setTasks((prev) =>
        prev.map((row) =>
          row.id === task.id
            ? {
                ...row,
                status: "done" as const,
                completed_at: row.completed_at ?? completedSnapshot,
              }
            : row,
        ),
      );

      try {
        await updateOwnerTaskStatus(task.id, businessId, "done");
        toast.success(
          task.recurrence !== "none" ? "Selesai, jadwal berikutnya dibuat" : "Ditandai selesai",
        );
        await reload();
      } catch {
        // Rollback optimistic state.
        setTasks((prev) =>
          prev.map((row) =>
            row.id === task.id
              ? { ...row, status: task.status, completed_at: task.completed_at }
              : row,
          ),
        );
        toast.error("Gagal memperbarui status");
      } finally {
        pendingDoneRef.current.delete(task.id);
        setPendingDoneIds((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
      }
    },
    [businessId, reload],
  );

  /**
   * Hapus tugas — optimistic + rollback.
   *
   * Menghapus tugas rutin berarti menghentikan rutinitas itu sepenuhnya: tidak
   * ada baris baru yang dibuat setelahnya (rollover hanya terjadi saat "Selesai",
   * bukan saat hapus). Boleh untuk tugas terkunci (completed-this-period) —
   * justru itu cara owner menghentikan jadwal yang berulang.
   */
  const deleteTask = useCallback(
    async (task: OwnerTaskRow) => {
      if (pendingDeleteRef.current.has(task.id)) return;
      pendingDeleteRef.current.add(task.id);
      setPendingDeleteIds((prev) => new Set(prev).add(task.id));
      const snapshot = tasks;

      // Optimistic: baris hilang seketika.
      setTasks((prev) => prev.filter((row) => row.id !== task.id));

      try {
        await deleteOwnerTask(task.id, businessId);
        toast.success(
          task.recurrence !== "none" ? "Tugas rutin dihapus & rutinitas dihentikan" : "Tugas dihapus",
        );
        await reload();
      } catch (err: any) {
        // Rollback ke kondisi sebelum hapus.
        setTasks(snapshot);
        toast.error("Gagal menghapus tugas", {
          description: err?.message || "Periksa koneksi lalu coba lagi.",
        });
      } finally {
        pendingDeleteRef.current.delete(task.id);
        setPendingDeleteIds((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
      }
    },
    [businessId, reload, tasks],
  );

  /** Buka tab "Terlambat" otomatis bila ada yang terlewat (sekali, setelah load). */
  const jumpedToLateRef = useRef(false);
  useEffect(() => {
    if (jumpedToLateRef.current || tasks.length === 0) return;
    jumpedToLateRef.current = true;
    if (groupOwnerAgenda(tasks).overdue.length > 0) setTab("overdue");
  }, [tasks]);

  const counts: Record<Exclude<AgendaTab, "calendar">, number> = {
    today: filteredGroups.today.length,
    overdue: filteredGroups.overdue.length,
    upcoming: filteredGroups.upcoming.length,
    routine: filteredGroups.routine.length,
    done: filteredGroups.done.length,
  };

  const tabs: Array<{ key: Exclude<AgendaTab, "calendar">; label: string }> = [
    { key: "today", label: "Hari Ini" },
    { key: "overdue", label: "Terlambat" },
    { key: "upcoming", label: "Mendatang" },
    { key: "routine", label: "Rutin" },
    { key: "done", label: "Selesai" },
  ];

  const activeRows =
    tab === "today"
      ? filteredGroups.today
      : tab === "overdue"
        ? filteredGroups.overdue
        : tab === "upcoming"
          ? filteredGroups.upcoming
          : tab === "routine"
            ? filteredGroups.routine
            : filteredGroups.done;

  const visibleRows = tab === "done" ? activeRows.slice(0, doneVisible) : activeRows;

  const monitoringTotals = monitoring
    ? monitoring.lowStock.length +
      monitoring.cashVarianceShifts.length +
      monitoring.openMaintenanceTickets.length
    : 0;

  return (
    <div className="w-full max-w-none space-y-3 xl:max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarDays className="size-5 text-[var(--brand-text)]" />
          <h1 className="text-lg font-black">Tugas Owner</h1>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCalendarOpen((prev) => !prev)}
            aria-pressed={calendarOpen}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors",
              calendarOpen
                ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                : "border-border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <CalendarDays className="size-3.5" />
            Kalender
          </button>
          <Button
            type="button"
            className="h-9 bg-[var(--brand-primary)] font-bold text-white hover:bg-[var(--brand-primary-hover)]"
            onClick={openCreateForm}
          >
            <Plus className="size-4 mr-1" />
            Tambah Tugas / Janji
          </Button>
        </div>
      </div>

      {/* Filter ringkas 1 baris: cari + cabang. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari tugas atau janji..."
            aria-label="Cari tugas atau janji"
            className="h-9 w-full rounded-xl border bg-background pl-8 pr-2 text-xs font-medium"
          />
        </div>
        <select
          value={outletFilter}
          onChange={(e) => setOutletFilter(e.target.value)}
          aria-label="Filter cabang"
          className="h-9 max-w-[45%] rounded-xl border bg-background px-2 text-xs font-bold"
        >
          <option value="">Semua cabang</option>
          {outletOptions.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>

      {/* Tab horizontal ber-badge. */}
      <div
        role="tablist"
        aria-label="Kelompok tugas owner"
        className="flex items-stretch gap-1 overflow-x-auto border-b border-border no-scrollbar [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((item) => {
          const active = !calendarOpen && tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setCalendarOpen(false);
                setTab(item.key);
              }}
              className={cn(
                "-mb-px flex shrink-0 items-center gap-1 border-b-2 px-2.5 pb-1.5 pt-1 text-xs font-black transition-colors",
                active
                  ? "border-[var(--brand-primary)] text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
              <span
                className={cn(
                  "rounded-md px-1 tabular-nums text-[0.625rem] font-black",
                  active ? "bg-[var(--brand-primary)] text-white" : "bg-muted text-muted-foreground",
                )}
              >
                {counts[item.key]}
              </span>
            </button>
          );
        })}
      </div>

      {calendarOpen ? (
        <CalendarPanel
          grid={grid}
          monthCursor={monthCursor}
          selectedDay={selectedDay}
          dayCounts={dayCounts}
          dayAgenda={filteredDayAgenda}
          outletNames={outletNames}
          lockStates={lockStates}
          onPrevMonth={() =>
            setMonthCursor(({ year, month }) =>
              month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 },
            )
          }
          onNextMonth={() =>
            setMonthCursor(({ year, month }) =>
              month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 },
            )
          }
          onThisMonth={() => {
            const key = toWibDayKey();
            setMonthCursor({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) });
            setSelectedDay(key);
          }}
          onSelectDay={setSelectedDay}
          onQuickAdd={quickAddOnDay}
          onDone={markDone}
          onDelete={setDeleteTarget}
          deletingIds={pendingDeleteIds}
        />
      ) : (
        <section className="rounded-2xl border border-border bg-card p-3">
          {visibleRows.length === 0 ? (
            <p className="px-1 py-3 text-xs text-muted-foreground">
              {query || outletFilter ? "Tidak ada tugas pada filter ini." : "Tidak ada entri."}
            </p>
          ) : (
            <div className="space-y-2">
              {visibleRows.map((task) => (
                <AgendaCard
                  key={task.id}
                  task={task}
                  outletNames={outletNames}
                  lockState={lockStates[task.id] ?? "actionable"}
                  nextRoutineDueAt={nextRoutineDueById[task.id] ?? null}
                  onDone={markDone}
                  onDelete={setDeleteTarget}
                  deleting={pendingDeleteIds.has(task.id)}
                />
              ))}
            </div>
          )}
          {tab === "done" && activeRows.length > visibleRows.length && (
            <button
              type="button"
              onClick={() => setDoneVisible((prev) => prev + DONE_PAGE_SIZE)}
              className="mt-2 h-9 w-full rounded-xl border border-border text-xs font-bold text-muted-foreground hover:text-foreground"
            >
              Tampilkan lebih banyak ({activeRows.length - visibleRows.length} lagi)
            </button>
          )}
        </section>
      )}

      {/* Pantauan Otomatis: strip 1 baris, klik untuk membuka detail. */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC]">
        <button
          type="button"
          onClick={() => setMonitorOpen((prev) => !prev)}
          aria-expanded={monitorOpen}
          className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
        >
          <TriangleAlert className="size-3.5 text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]" />
          <span className="text-xs font-black text-[var(--brand-text)]">
            Pantauan Otomatis
          </span>
          <span
            className={cn(
              "rounded-md px-1.5 py-0.5 text-[0.625rem] font-black tabular-nums",
              monitoringTotals > 0 ? "bg-[var(--brand-primary)] text-white" : "bg-muted text-muted-foreground",
            )}
          >
            {monitoring ? monitoringTotals : "-"}
          </span>
          <span className="ml-auto flex items-center gap-1.5 text-[0.6875rem] font-bold text-muted-foreground">
            {monitoring ? (
              <>
                {monitoring.lowStock.length} stok · {monitoring.cashVarianceShifts.length} kas ·{" "}
                {monitoring.openMaintenanceTickets.length} alat
              </>
            ) : (
              "Memuat pantauan..."
            )}
            <ChevronDown
              className={cn("size-3.5 transition-transform", monitorOpen && "rotate-180")}
            />
          </span>
        </button>
        {monitorOpen && monitoring && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3 px-3 pb-3 text-xs">
            <MonitorCard
              title="Stok di bawah minimum"
              count={monitoring.lowStock.length}
              href="/inventory"
              icon={<TriangleAlert className="size-3.5" />}
            >
              {monitoring.lowStock.length === 0 ? (
                <p className="text-muted-foreground">Semua bahan aman</p>
              ) : (
                <ul className="space-y-1.5">
                  {monitoring.lowStock.slice(0, 6).map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate">{item.name}</span>
                      <span className="shrink-0 font-bold tabular-nums">
                        {item.stock}/{item.minimum_stock}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {monitoring.lowStock.length > 0 && (
                <OutletTag names={monitoring.lowStock.map((i) => i.outlet_id)} map={outletNames} />
              )}
            </MonitorCard>

            <MonitorCard
              title="Shift selisih kas > Rp 5.000"
              count={monitoring.cashVarianceShifts.length}
              href="/pos/shift-cash"
              icon={<Clock className="size-3.5" />}
            >
              {monitoring.cashVarianceShifts.length === 0 ? (
                <p className="text-muted-foreground">Tidak ada selisih besar</p>
              ) : (
                <ul className="space-y-1.5">
                  {monitoring.cashVarianceShifts.slice(0, 6).map((shift) => (
                    <li key={shift.id} className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate">
                        {shift.cashier_name}
                        <span className="ml-1 text-muted-foreground">
                          {resolveOutletName(outletNames, shift.outlet_id)}
                        </span>
                      </span>
                      <span className="shrink-0 font-bold tabular-nums">
                        {formatRupiah(shift.variance)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </MonitorCard>

            <MonitorCard
              title="Tiket kerusakan terbuka"
              count={monitoring.openMaintenanceTickets.length}
              href="/outlet-maintenance"
              icon={<Store className="size-3.5" />}
            >
              {monitoring.openMaintenanceTickets.length === 0 ? (
                <p className="text-muted-foreground">Tidak ada laporan terbuka</p>
              ) : (
                <ul className="space-y-1.5">
                  {monitoring.openMaintenanceTickets.slice(0, 6).map((ticket) => (
                    <li key={ticket.id} className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate">{ticket.title}</span>
                      <span className="shrink-0 font-bold text-muted-foreground">
                        {resolveOutletName(outletNames, ticket.outlet_id)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </MonitorCard>
          </div>
        )}
      </section>

      <Dialog open={formOpen} onOpenChange={(open) => (open ? setFormOpen(true) : closeForm())}>
        <DialogContent className="max-h-[90vh] w-[calc(100vw-1.5rem)] max-w-md overflow-y-auto p-4 sm:max-w-lg">
          <DialogHeader className="space-y-0.5 text-left">
            <DialogTitle className="text-sm font-black">
              {entryType === "appointment" ? "Tambah Janji" : "Tambah Tugas"}
            </DialogTitle>
            <DialogDescription className="text-[0.6875rem]">
              Isi detail lalu simpan. Tugas rutin otomatis terjadwal ulang saat diselesaikan.
            </DialogDescription>
          </DialogHeader>

          <div className="flex gap-1">
            {(["task", "appointment"] as OwnerTaskEntryType[]).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setEntryType(type)}
                className={cn(
                  "h-8 flex-1 rounded-lg border text-xs font-bold",
                  entryType === type
                    ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                    : "border-border bg-card text-muted-foreground",
                )}
              >
                {OWNER_ENTRY_TYPE_LABEL[type]}
              </button>
            ))}
          </div>

          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              entryType === "appointment"
                ? "Janji / jadwal (mis. Meeting supplier)"
                : "Judul tugas..."
            }
            className="h-10 w-full rounded-lg border bg-background px-3 text-sm font-medium"
          />

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[0.6875rem] font-bold text-muted-foreground">Tanggal</span>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-10 w-full rounded-lg border bg-background px-2 text-xs font-bold"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[0.6875rem] font-bold text-muted-foreground">Jam</span>
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="h-10 w-full rounded-lg border bg-background px-2 text-xs font-bold"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[0.6875rem] font-bold text-muted-foreground">Cabang</span>
              <select
                value={outletId}
                onChange={(e) => setOutletId(e.target.value)}
                className="h-10 w-full rounded-lg border bg-background px-2 text-xs font-bold"
              >
                <option value="">Semua cabang</option>
                {outletOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[0.6875rem] font-bold text-muted-foreground">Ulangi</span>
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as OwnerTaskRecurrence)}
                className="h-10 w-full rounded-lg border bg-background px-2 text-xs font-bold"
              >
                {(Object.keys(RECURRENCE_LABEL) as OwnerTaskRecurrence[]).map((key) => (
                  <option key={key} value={key}>
                    {RECURRENCE_LABEL[key]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Pihak / lokasi (opsional) — mis. supplier ayam, kantor pusat"
            className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
          />

          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as "low" | "medium" | "high")}
            className="h-10 w-full rounded-lg border bg-background px-2 text-xs font-bold"
          >
            <option value="low">Prioritas rendah</option>
            <option value="medium">Prioritas sedang</option>
            <option value="high">Prioritas tinggi</option>
          </select>

          <DialogFooter className="flex-row justify-end gap-1.5">
            <Button type="button" variant="outline" className="h-10 font-bold" onClick={closeForm}>
              Batal
            </Button>
            <Button
              type="button"
              disabled={saving}
              className="h-10 font-bold bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white"
              onClick={() => void addTask()}
            >
              <Plus className="size-4 mr-1" />
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Konfirmasi Hapus Tugas — berlaku juga untuk tugas rutin yang terkunci. */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-black">
              <Trash2 className="size-4 text-destructive" />
              Hapus Tugas
            </DialogTitle>
            <DialogDescription className="text-[0.6875rem]">
              {deleteTarget?.recurrence && deleteTarget.recurrence !== "none"
                ? "Tugas rutin ini akan dihapus dan rutinitasnya berhenti sepenuhnya — tidak ada jadwal baru yang dibuat lagi."
                : "Tugas yang dihapus tidak bisa dikembalikan."}
            </DialogDescription>
          </DialogHeader>
          {deleteTarget && (
            <div className="space-y-1.5 rounded-xl border border-border bg-muted/30 p-3">
              <p className="text-xs font-black text-foreground break-words">
                {deleteTarget.title}
              </p>
              <p className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
                <Store className="size-3" />
                {resolveOutletName(outletNames, deleteTarget.outlet_id)}
                {deleteTarget.recurrence !== "none" && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-bold">
                    <RotateCcw className="size-2.5" />
                    {RECURRENCE_LABEL[deleteTarget.recurrence]}
                  </span>
                )}
              </p>
            </div>
          )}
          <DialogFooter className="flex-row justify-end gap-1.5">
            <Button
              type="button"
              variant="outline"
              className="h-10 font-bold"
              onClick={() => setDeleteTarget(null)}
            >
              Batal
            </Button>
            <Button
              type="button"
              className="h-10 font-black bg-destructive text-white hover:bg-destructive/90"
              disabled={pendingDeleteIds.has(deleteTarget?.id || "")}
              onClick={() => {
                const target = deleteTarget;
                if (!target) return;
                setDeleteTarget(null);
                void deleteTask(target);
              }}
            >
              Hapus Tugas
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CalendarPanel({
  grid,
  monthCursor,
  selectedDay,
  dayCounts,
  dayAgenda,
  outletNames,
  lockStates,
  onPrevMonth,
  onNextMonth,
  onThisMonth,
  onSelectDay,
  onQuickAdd,
  onDone,
  onDelete,
  deletingIds,
}: {
  grid: ReturnType<typeof buildMonthGrid>;
  monthCursor: { year: number; month: number };
  selectedDay: string;
  dayCounts: Record<string, number>;
  dayAgenda: OwnerTaskRow[];
  outletNames: Record<string, string>;
  lockStates: Record<string, RoutineLockState>;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onThisMonth: () => void;
  onSelectDay: (day: string) => void;
  onQuickAdd: (day: string) => void;
  onDone: (task: OwnerTaskRow) => void;
  onDelete?: (task: OwnerTaskRow) => void;
  deletingIds?: Set<string>;
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Bulan sebelumnya"
            onClick={onPrevMonth}
            className="rounded-lg border border-border p-1.5 hover:bg-muted"
          >
            <ChevronLeft className="size-4" />
          </button>
          <p className="text-sm font-black px-1">
            {AGENDA_MONTH_LABEL[monthCursor.month - 1]} {monthCursor.year}
          </p>
          <button
            type="button"
            aria-label="Bulan berikutnya"
            onClick={onNextMonth}
            className="rounded-lg border border-border p-1.5 hover:bg-muted"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={onThisMonth}
          className="h-8 rounded-lg border border-border px-3 text-xs font-bold text-muted-foreground hover:text-foreground"
        >
          Bulan ini
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {AGENDA_WEEKDAY_LABEL.map((label) => (
          <span key={label} className="text-[0.6875rem] font-bold text-muted-foreground py-1">
            {label}
          </span>
        ))}
        {grid.flat().map((day) => {
          const count = dayCounts[day.key] ?? 0;
          const isToday = day.key === toWibDayKey();
          const isSelected = day.key === selectedDay;
          return (
            <button
              key={day.key}
              type="button"
              onClick={() => onSelectDay(day.key)}
              className={cn(
                "relative flex h-14 flex-col items-center justify-center rounded-lg border text-xs font-bold",
                isSelected
                  ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                  : day.inMonth
                    ? "border-border bg-background text-foreground hover:bg-muted"
                    : "border-transparent bg-transparent text-muted-foreground/40",
                isToday && !isSelected && "border-[var(--brand-primary)]/60",
              )}
            >
              <span className="tabular-nums">{day.day}</span>
              {count > 0 && (
                <span
                  className={cn(
                    "mt-1 flex items-center gap-0.5 text-[0.625rem] leading-none",
                    isSelected ? "text-white" : "text-[var(--brand-text)]",
                  )}
                >
                  <span
                    className={cn(
                      "inline-block h-1.5 w-1.5 rounded-full",
                      isSelected ? "bg-white" : "bg-[var(--brand-primary)]",
                    )}
                  />
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-black">
            Agenda {toWibDateLabel(selectedDay)}
            <span className="ml-2 text-muted-foreground">{dayAgenda.length} entri</span>
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="font-bold text-xs"
            onClick={() => onQuickAdd(selectedDay)}
          >
            <CalendarPlus className="size-3.5 mr-1" />
            Tambah Janji/Tugas di Tanggal Ini
          </Button>
        </div>
        {dayAgenda.length === 0 ? (
          <p className="text-xs text-muted-foreground">Belum ada agenda di tanggal ini.</p>
        ) : (
          dayAgenda.map((task) => (
            <AgendaCard
              key={task.id}
              task={task}
              outletNames={outletNames}
              lockState={lockStates[task.id] ?? "actionable"}
              onDone={onDone}
              onDelete={onDelete}
              deleting={deletingIds?.has(task.id) ?? false}
            />
          ))
        )}
      </div>
    </section>
  );
}

function AgendaCard({
  task,
  outletNames,
  lockState,
  nextRoutineDueAt = null,
  onDone,
  onDelete,
  deleting = false,
}: {
  task: OwnerTaskRow;
  outletNames: Record<string, string>;
  lockState: RoutineLockState;
  nextRoutineDueAt?: string | null;
  onDone: (task: OwnerTaskRow) => void;
  onDelete?: (task: OwnerTaskRow) => void;
  deleting?: boolean;
}) {
  const type = entryTypeOf(task);
  const calendarUrl = buildGoogleCalendarUrlForTask(task, {
    outletName: task.outlet_id ? resolveOutletName(outletNames, task.outlet_id) : null,
    description: task.description,
  });
  const done = task.status === "done";
  const locked = !done && lockState === "completed-this-period";

  return (
    <article
      className={cn(
        "space-y-2 rounded-xl border border-border bg-background p-2.5 transition-all duration-300 ease-out",
        done && "opacity-70",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="rounded-md bg-[var(--brand-primary)]/10 px-1.5 py-0.5 text-[0.625rem] font-black text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]">
              {OWNER_ENTRY_TYPE_LABEL[type]}
            </span>
            {task.recurrence !== "none" && (
              <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[0.625rem] font-bold text-muted-foreground">
                <RotateCcw className="size-2.5" />
                {RECURRENCE_LABEL[task.recurrence]}
              </span>
            )}
          </div>
          <p
            className={cn(
              "mt-1 text-sm font-bold break-words transition-all duration-300 ease-out",
              done && "text-muted-foreground line-through decoration-[var(--brand-primary)]/50 decoration-1",
            )}
          >
            {task.title}
          </p>
        </div>
        {done ? (
          <span
            aria-label="Selesai"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--brand-primary)] px-2 py-1 text-[0.6875rem] font-black text-white brand-done-check"
          >
            <CheckCircle2 className="size-3.5" />
            Selesai
          </span>
        ) : locked ? (
          <span
            aria-label="Terkunci sampai periode berikutnya"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-muted px-2 py-1 text-[0.6875rem] font-black text-muted-foreground"
          >
            <Lock className="size-3.5" />
            Terkunci
          </span>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="shrink-0 font-bold text-xs transition-transform duration-150 ease-out active:scale-95"
            onClick={() => onDone(task)}
          >
            <CheckCircle2 className="size-3.5 mr-1" />
            Selesai
          </Button>
        )}
        {onDelete && (
          <button
            type="button"
            aria-label="Hapus tugas"
            data-testid={`owner-task-delete-${task.id}`}
            disabled={deleting}
            onClick={() => onDelete(task)}
            className="shrink-0 rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive disabled:opacity-50"
            title="Hapus tugas"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-muted-foreground">
        {task.due_at && (
          <span className="inline-flex items-center gap-1 font-bold text-foreground">
            <Clock className="size-3" />
            {toWibDateLabel(task.due_at)} · {toWibClockLabel(task.due_at)}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <Store className="size-3" />
          {resolveOutletName(outletNames, task.outlet_id)}
        </span>
        {task.location && (
          <span className="inline-flex items-center gap-1">
            <MapPin className="size-3" />
            {task.location}
          </span>
        )}
      </div>

      {done && nextRoutineDueAt && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[0.6875rem] font-bold text-[var(--brand-text)]">
          Muncul lagi {toWibDateLabel(nextRoutineDueAt)}
        </p>
      )}

      {locked && (
        <p className="rounded-lg bg-[var(--brand-primary)]/8 px-2 py-1 text-[0.6875rem] font-bold text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]">
          Selesai untuk periode ini — aktif lagi {toWibDateLabel(task.due_at)}
          {task.recurrence !== "none" && (
            <span className="ml-1 font-semibold text-muted-foreground">
              ({RECURRENCE_DAYS_LABEL[task.recurrence as Exclude<OwnerTaskRecurrence, "none">]})
            </span>
          )}
        </p>
      )}

      {calendarUrl && !locked && (
        <a
          href={calendarUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--brand-primary)]/40 bg-[var(--brand-primary)]/5 px-2 py-1 text-[0.6875rem] font-bold text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)] hover:bg-[var(--brand-primary)]/10"
        >
          <ExternalLink className="size-3" />
          Simpan ke Google Calendar
        </a>
      )}
    </article>
  );
}

function MonitorCard({
  title,
  count,
  href,
  icon,
  children,
}: {
  title: string;
  count: number;
  href: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-black text-foreground">
          {icon}
          {title}
        </span>
        <span
          className={cn(
            "shrink-0 rounded-md px-1.5 py-0.5 text-[0.625rem] font-black tabular-nums",
            count > 0 ? "bg-[var(--brand-primary)] text-white" : "bg-muted text-muted-foreground",
          )}
        >
          {count}
        </span>
      </div>
      {children}
      <Link
        to={href}
        className="inline-flex items-center gap-1 text-[0.6875rem] font-bold text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)] hover:underline"
      >
        Buka halaman
        <ChevronRight className="size-3" />
      </Link>
    </div>
  );
}

function OutletTag({
  names,
  map,
}: {
  names: Array<string | null | undefined>;
  map: Record<string, string>;
}) {
  const unique = Array.from(
    new Set(
      names.filter((id): id is string => Boolean(id)).map((id) => resolveOutletName(map, id)),
    ),
  );
  if (unique.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {unique.slice(0, 4).map((name) => (
        <span
          key={name}
          className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[0.625rem] font-bold text-muted-foreground"
        >
          {name}
        </span>
      ))}
    </div>
  );
}
