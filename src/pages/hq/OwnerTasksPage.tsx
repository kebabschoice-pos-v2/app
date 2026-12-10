import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  ListTodo,
  MapPin,
  Plus,
  RotateCcw,
  Store,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
  listOwnerTasks,
  updateOwnerTaskStatus,
  type OwnerTaskRow,
} from "@/services/owner-tasks.service";
import type { OwnerTaskRecurrence } from "@/lib/owner-task-recurrence";

type ViewMode = "agenda" | "calendar";

type Monitoring = Awaited<ReturnType<typeof fetchOwnerMonitoring>>;

const RECURRENCE_LABEL: Record<OwnerTaskRecurrence, string> = {
  none: "Sekali",
  daily: "Harian",
  weekly: "Mingguan",
  monthly: "Bulanan",
};

export function OwnerTasksPage({ businessId }: { businessId: string }) {
  const [tasks, setTasks] = useState<OwnerTaskRow[]>([]);
  const [outletNames, setOutletNames] = useState<Record<string, string>>({});
  const [monitoring, setMonitoring] = useState<Monitoring | null>(null);
  const [mode, setMode] = useState<ViewMode>("agenda");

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
        ? { ...task, status: "done" as const, completed_at: task.completed_at ?? new Date().toISOString() }
        : task,
    );
  }, [tasks, pendingDoneIds]);

  const groups = useMemo(() => groupOwnerAgenda(optimisticTasks), [optimisticTasks]);
  const dayCounts = useMemo(() => agendaDayCounts(optimisticTasks), [optimisticTasks]);
  const grid = useMemo(() => buildMonthGrid(monthCursor.year, monthCursor.month), [monthCursor]);
  const dayAgenda = useMemo(
    () => optimisticTasks.filter((task) => task.due_at && toWibDayKey(task.due_at) === selectedDay),
    [optimisticTasks, selectedDay],
  );

  const resetForm = () => {
    setTitle("");
    setDueDate("");
    setDueTime("");
    setLocation("");
    setRecurrence("none");
    setPriority("medium");
  };

  const quickAddOnDay = (dayKey: string) => {
    setMode("calendar");
    setSelectedDay(dayKey);
    setDueDate(dayKey);
    setDueTime("09:00");
    setEntryType("appointment");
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
      resetForm();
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
            ? { ...row, status: "done" as const, completed_at: row.completed_at ?? completedSnapshot }
            : row,
        ),
      );

      try {
        await updateOwnerTaskStatus(task.id, businessId, "done");
        toast.success(task.recurrence !== "none" ? "Selesai, jadwal berikutnya dibuat" : "Ditandai selesai");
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

  const outletOptions = useMemo(
    () => Object.entries(outletNames).sort((a, b) => a[1].localeCompare(b[1], "id")),
    [outletNames],
  );

  return (
    <div className="space-y-6 w-full max-w-none xl:max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarDays className="size-5 text-[#15803D]" />
          <h1 className="text-xl font-black">Tugas Owner</h1>
        </div>
        <div className="flex gap-1 rounded-xl border border-border bg-muted/50 p-1">
          <ModeChip active={mode === "agenda"} onClick={() => setMode("agenda")} label="Agenda" />
          <ModeChip
            active={mode === "calendar"}
            onClick={() => setMode("calendar")}
            label="Kalender"
          />
        </div>
      </div>

      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-black text-muted-foreground">Tambah agenda</p>
          <div className="flex gap-1">
            {(["task", "appointment"] as OwnerTaskEntryType[]).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setEntryType(type)}
                className={cn(
                  "h-8 rounded-lg border px-3 text-xs font-bold",
                  entryType === type
                    ? "border-[#15803D] bg-[#15803D] text-white"
                    : "border-border bg-card text-muted-foreground",
                )}
              >
                {OWNER_ENTRY_TYPE_LABEL[type]}
              </button>
            ))}
          </div>
        </div>

        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            entryType === "appointment"
              ? "Janji / jadwal (mis. Meeting supplier)"
              : "Judul tugas..."
          }
          className="h-10 w-full rounded-lg border px-3 text-sm font-medium bg-background"
        />

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1">
            <span className="text-[0.6875rem] font-bold text-muted-foreground">Tanggal</span>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="h-10 w-full rounded-lg border px-2 text-xs font-bold bg-background"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[0.6875rem] font-bold text-muted-foreground">Jam</span>
            <input
              type="time"
              value={dueTime}
              onChange={(e) => setDueTime(e.target.value)}
              className="h-10 w-full rounded-lg border px-2 text-xs font-bold bg-background"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[0.6875rem] font-bold text-muted-foreground">Cabang</span>
            <select
              value={outletId}
              onChange={(e) => setOutletId(e.target.value)}
              className="h-10 w-full rounded-lg border px-2 text-xs font-bold bg-background"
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
              className="h-10 w-full rounded-lg border px-2 text-xs font-bold bg-background"
            >
              {(Object.keys(RECURRENCE_LABEL) as OwnerTaskRecurrence[]).map((key) => (
                <option key={key} value={key}>
                  {RECURRENCE_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Pihak / lokasi (opsional) — mis. supplier ayam, kantor pusat"
            className="h-10 w-full rounded-lg border px-3 text-sm bg-background"
          />
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as "low" | "medium" | "high")}
            className="h-10 rounded-lg border px-2 text-xs font-bold bg-background"
          >
            <option value="low">Prioritas rendah</option>
            <option value="medium">Prioritas sedang</option>
            <option value="high">Prioritas tinggi</option>
          </select>
          <Button
            type="button"
            disabled={saving}
            className="h-10 font-bold bg-[#15803D] hover:bg-[#166534] text-white"
            onClick={() => void addTask()}
          >
            <Plus className="size-4 mr-1" />
            Simpan
          </Button>
        </div>
      </section>

      {mode === "agenda" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <AgendaSection
            title="Terlambat"
            tone="late"
            rows={groups.overdue}
            outletNames={outletNames}
            onDone={markDone}
          />
          <AgendaSection
            title="Hari Ini"
            tone="today"
            rows={groups.today}
            outletNames={outletNames}
            onDone={markDone}
          />
          <AgendaSection
            title="Mendatang"
            rows={groups.upcoming}
            outletNames={outletNames}
            onDone={markDone}
          />
          <AgendaSection
            title="Rutin"
            rows={groups.routine}
            outletNames={outletNames}
            onDone={markDone}
          />
          <AgendaSection
            title="Selesai"
            rows={groups.done.slice(0, 20)}
            outletNames={outletNames}
            onDone={markDone}
            muted
          />
        </div>
      ) : (
        <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Bulan sebelumnya"
                onClick={() =>
                  setMonthCursor(({ year, month }) =>
                    month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 },
                  )
                }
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
                onClick={() =>
                  setMonthCursor(({ year, month }) =>
                    month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 },
                  )
                }
                className="rounded-lg border border-border p-1.5 hover:bg-muted"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const key = toWibDayKey();
                setMonthCursor({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) });
                setSelectedDay(key);
              }}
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
                  onClick={() => setSelectedDay(day.key)}
                  className={cn(
                    "relative flex h-14 flex-col items-center justify-center rounded-lg border text-xs font-bold",
                    isSelected
                      ? "border-[#15803D] bg-[#15803D] text-white"
                      : day.inMonth
                        ? "border-border bg-background text-foreground hover:bg-muted"
                        : "border-transparent bg-transparent text-muted-foreground/40",
                    isToday && !isSelected && "border-[#15803D]/60",
                  )}
                >
                  <span className="tabular-nums">{day.day}</span>
                  {count > 0 && (
                    <span
                      className={cn(
                        "mt-1 flex items-center gap-0.5 text-[0.625rem] leading-none",
                        isSelected ? "text-white" : "text-[#15803D]",
                      )}
                    >
                      <span
                        className={cn(
                          "inline-block h-1.5 w-1.5 rounded-full",
                          isSelected ? "bg-white" : "bg-[#15803D]",
                        )}
                      />
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="border-t border-border pt-3 space-y-2">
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
                onClick={() => quickAddOnDay(selectedDay)}
              >
                <CalendarPlus className="size-3.5 mr-1" />
                Tambah Janji/Tugas di Tanggal Ini
              </Button>
            </div>
            {dayAgenda.length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada agenda di tanggal ini.</p>
            ) : (
              dayAgenda.map((task) => (
                <AgendaCard key={task.id} task={task} outletNames={outletNames} onDone={markDone} />
              ))
            )}
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-border bg-[#F5F0DC]/50 dark:bg-muted/30 p-4 space-y-3">
        <h2 className="text-sm font-black text-[#0B3B22] dark:text-[#A7F3D0]">Pantauan Otomatis</h2>
        {!monitoring ? (
          <p className="text-xs text-muted-foreground">Memuat pantauan...</p>
        ) : (
          <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(240px,1fr))] text-xs">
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
    </div>
  );
}

function ModeChip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-8 rounded-lg px-3 text-xs font-bold",
        active ? "bg-[#15803D] text-white" : "text-muted-foreground",
      )}
    >
      {label}
    </button>
  );
}

function AgendaSection({
  title,
  rows,
  outletNames,
  onDone,
  tone,
  muted,
}: {
  title: string;
  rows: OwnerTaskRow[];
  outletNames: Record<string, string>;
  onDone: (task: OwnerTaskRow) => void;
  tone?: "late" | "today";
  muted?: boolean;
}) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-border bg-card p-3 space-y-2",
        muted && "opacity-80",
      )}
    >
      <div className="flex items-center gap-2">
        {tone === "late" ? (
          <TriangleAlert className="size-3.5 text-destructive" />
        ) : tone === "today" ? (
          <Clock className="size-3.5 text-[#15803D]" />
        ) : (
          <ListTodo className="size-3.5 text-muted-foreground" />
        )}
        <h2 className="text-xs font-black">{title}</h2>
        <span className="text-[0.6875rem] font-bold text-muted-foreground tabular-nums">
          {rows.length}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Tidak ada entri.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((task) => (
            <AgendaCard key={task.id} task={task} outletNames={outletNames} onDone={onDone} />
          ))}
        </div>
      )}
    </section>
  );
}

function AgendaCard({
  task,
  outletNames,
  onDone,
}: {
  task: OwnerTaskRow;
  outletNames: Record<string, string>;
  onDone: (task: OwnerTaskRow) => void;
}) {
  const type = entryTypeOf(task);
  const calendarUrl = buildGoogleCalendarUrlForTask(task, {
    outletName: task.outlet_id ? resolveOutletName(outletNames, task.outlet_id) : null,
    description: task.description,
  });
  const done = task.status === "done";

  return (
    <article
      className={cn(
        "rounded-xl border border-border bg-background p-2.5 space-y-2 transition-all duration-300 ease-out",
        done && "opacity-70",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="rounded-md bg-[#15803D]/10 px-1.5 py-0.5 text-[0.625rem] font-black text-[#15803D] dark:text-[#A7F3D0]">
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
              done && "text-muted-foreground line-through decoration-[#15803D]/50 decoration-1",
            )}
          >
            {task.title}
          </p>
        </div>
        {done ? (
          <span
            aria-label="Selesai"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#15803D] px-2 py-1 text-[0.6875rem] font-black text-white brand-done-check"
          >
            <CheckCircle2 className="size-3.5" />
            Selesai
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

      {calendarUrl && (
        <a
          href={calendarUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-lg border border-[#15803D]/40 bg-[#15803D]/5 px-2 py-1 text-[0.6875rem] font-bold text-[#15803D] dark:text-[#A7F3D0] hover:bg-[#15803D]/10"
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
    <div className="rounded-xl border border-border bg-card p-3 min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-black text-foreground">
          {icon}
          {title}
        </span>
        <span
          className={cn(
            "shrink-0 rounded-md px-1.5 py-0.5 text-[0.625rem] font-black tabular-nums",
            count > 0 ? "bg-[#15803D] text-white" : "bg-muted text-muted-foreground",
          )}
        >
          {count}
        </span>
      </div>
      {children}
      <Link
        to={href}
        className="inline-flex items-center gap-1 text-[0.6875rem] font-bold text-[#15803D] dark:text-[#A7F3D0] hover:underline"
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
