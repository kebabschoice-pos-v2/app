import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, CheckCircle2, ListTodo } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatRupiah } from "@/components/kebabschoicepos/data";
import {
  createOwnerTask,
  fetchOwnerMonitoring,
  listOwnerTasks,
  updateOwnerTaskStatus,
  type OwnerTaskRow,
} from "@/services/owner-tasks.service";
import type { OwnerTaskRecurrence } from "@/lib/owner-task-recurrence";

export function OwnerTasksPage({ businessId }: { businessId: string }) {
  const [tasks, setTasks] = useState<OwnerTaskRow[]>([]);
  const [filter, setFilter] = useState<"today" | "upcoming" | "routine" | "done">("today");
  const [monitoring, setMonitoring] = useState<Awaited<ReturnType<typeof fetchOwnerMonitoring>> | null>(null);
  const [title, setTitle] = useState("");
  const [recurrence, setRecurrence] = useState<OwnerTaskRecurrence>("none");

  const reload = useCallback(async () => {
    if (!businessId) return;
    const [t, m] = await Promise.all([listOwnerTasks(businessId), fetchOwnerMonitoring(businessId)]);
    setTasks(t);
    setMonitoring(m);
  }, [businessId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const todayStart = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);
  const todayEnd = useMemo(() => {
    const d = new Date(todayStart);
    d.setDate(d.getDate() + 1);
    return d;
  }, [todayStart]);

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (filter === "done") return t.status === "done";
      if (filter === "routine") return t.recurrence !== "none" && t.status !== "done";
      if (!t.due_at) return filter === "upcoming" && t.status !== "done";
      const due = new Date(t.due_at);
      if (filter === "today") return due >= todayStart && due < todayEnd && t.status !== "done";
      return due >= todayEnd && t.status !== "done";
    });
  }, [tasks, filter, todayStart, todayEnd]);

  const addTask = async () => {
    if (!title.trim()) return;
    try {
      await createOwnerTask({ businessId, title, recurrence });
      setTitle("");
      setRecurrence("none");
      toast.success("Tugas ditambahkan");
      await reload();
    } catch {
      toast.error("Gagal menyimpan tugas");
    }
  };

  const filterBtn = (key: typeof filter, label: string) => (
    <button
      type="button"
      onClick={() => setFilter(key)}
      className={cn(
        "h-9 rounded-lg px-3 text-xs font-bold border",
        filter === key
          ? "bg-emerald-600 text-white border-emerald-600"
          : "bg-card border-border text-muted-foreground",
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-6 w-full max-w-none xl:max-w-4xl">
      <div className="flex items-center gap-2">
        <ListTodo className="size-5 text-emerald-700" />
        <h1 className="text-xl font-black">Tugas Owner</h1>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <p className="text-xs font-bold text-muted-foreground">Quick-add tugas</p>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Judul tugas..."
            className="h-10 flex-1 rounded-lg border px-3 text-sm font-medium bg-background"
          />
          <select
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value as OwnerTaskRecurrence)}
            className="h-10 rounded-lg border px-2 text-xs font-bold bg-background"
          >
            <option value="none">Sekali</option>
            <option value="daily">Harian</option>
            <option value="weekly">Mingguan</option>
            <option value="monthly">Bulanan</option>
          </select>
          <Button type="button" className="h-10 font-bold bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => void addTask()}>
            <Plus className="size-4 mr-1" />Tambah
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {filterBtn("today", "Hari Ini")}
          {filterBtn("upcoming", "Mendatang")}
          {filterBtn("routine", "Rutin")}
          {filterBtn("done", "Selesai")}
        </div>
      </div>

      <div className="grid gap-2">
        {filtered.length === 0 ? (
          <p className="text-xs text-muted-foreground">Tidak ada tugas di filter ini.</p>
        ) : (
          filtered.map((task) => (
            <div key={task.id} className="rounded-xl border border-border bg-card p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">{task.title}</p>
                <p className="text-[0.6875rem] text-muted-foreground">
                  {task.recurrence !== "none" ? `Rutin ${task.recurrence}` : "Sekali"}
                  {task.due_at ? ` · ${new Date(task.due_at).toLocaleString("id-ID")}` : ""}
                </p>
              </div>
              {task.status !== "done" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0 font-bold text-xs"
                  onClick={async () => {
                    await updateOwnerTaskStatus(task.id, businessId, "done");
                    toast.success("Tugas selesai");
                    await reload();
                  }}
                >
                  <CheckCircle2 className="size-3.5 mr-1" />Selesai
                </Button>
              )}
            </div>
          ))
        )}
      </div>

      <section className="rounded-2xl border border-border bg-[#F5F0DC]/40 dark:bg-muted/30 p-4 space-y-3">
        <h2 className="text-sm font-black text-emerald-900 dark:text-emerald-100">Pantauan Otomatis</h2>
        {!monitoring ? (
          <p className="text-xs text-muted-foreground">Memuat pantauan...</p>
        ) : (
          <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(220px,1fr))] text-xs">
            <MemSection
              title="Stok di bawah minimum"
              empty="Semua bahan aman"
              lines={monitoring.lowStock.map((i) => `${i.name}: ${i.stock} / min ${i.minimum_stock}`)}
            />
            <MemSection
              title="Shift selisih kas > Rp 5.000"
              empty="Tidak ada selisih besar"
              lines={monitoring.cashVarianceShifts.map((s) => `${s.cashier_name}: ${formatRupiah(s.variance)}`)}
            />
            <MemSection
              title="Tiket kerusakan terbuka"
              empty="Tidak ada laporan terbuka"
              lines={monitoring.openMaintenanceTickets.map((t) => `${t.title} (${t.urgency})`)}
            />
          </div>
        )}
      </section>
    </div>
  );
}

function MemSection({ title, empty, lines }: { title: string; empty: string; lines: string[] }) {
  return (
    <div className="rounded-xl border bg-card p-3 min-w-0">
      <p className="font-black mb-2 text-foreground">{title}</p>
      {lines.length === 0 ? (
        <p className="text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1 list-disc pl-4">
          {lines.map((line, idx) => (
            <li key={idx}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
