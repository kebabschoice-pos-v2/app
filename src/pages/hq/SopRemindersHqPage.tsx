import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BellRing,
  CheckCircle2,
  Clock,
  Plus,
  RefreshCw,
  Save,
  Store,
  Trash2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { resolveActiveBusinessId } from "@/services/menu.service";
import { getOutletList, type OutletItem } from "@/services/outlet.service";
import {
  createDefaultSopRemindersConfig,
  getWibDateKey,
  makeSopSlotId,
  normalizeSopTime,
  parseSopRemindersConfig,
  sopConfigStorageKey,
  sopLogStorageKey,
  summarizeSopCompliance,
  validateSopRemindersConfig,
  type SopComplianceLogEntry,
  type SopRemindersConfig,
  type SopReminderSlot,
} from "@/lib/sop-reminders";

const FOREST = "#01420F";
const FOREST_SOFT = "#ECF7EE";

/**
 * v2.0.133 (Fitur B): Pengaturan & pantauan log kepatuhan Pengingat SOP di HQ.
 * Owner bisa mengaktifkan/menonaktifkan fitur atau per slot, mengubah jam,
 * judul, pesan, checklist, menambah/menghapus jadwal, dan melihat riwayat
 * kepatuhan harian per cabang.
 */
export function SopRemindersHqPage({ businessId }: { businessId?: string }) {
  const [bid, setBid] = useState(businessId || "");
  const [outlets, setOutlets] = useState<OutletItem[]>([]);
  const [selectedOutletId, setSelectedOutletId] = useState<string>("");
  const [config, setConfig] = useState<SopRemindersConfig>(() => createDefaultSopRemindersConfig());
  const [draftChecklist, setDraftChecklist] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [log, setLog] = useState<SopComplianceLogEntry[]>([]);
  const [logDate, setLogDate] = useState(() => getWibDateKey());

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const resolvedBid = bid || (await resolveActiveBusinessId());
      if (!resolvedBid) {
        toast.error("Bisnis aktif belum terdeteksi");
        return;
      }
      if (resolvedBid !== bid) setBid(resolvedBid);
      const list = await getOutletList(resolvedBid);
      const active = list.filter((o) => o.status !== "inactive");
      setOutlets(active);
      const targetOutletId =
        selectedOutletId && active.some((o) => o.id === selectedOutletId)
          ? selectedOutletId
          : active[0]?.id || "";
      setSelectedOutletId(targetOutletId);

      // Konfigurasi: cache lokal dulu, lalu Supabase outlets.settings.operational.sop_reminders.
      let nextConfig: SopRemindersConfig | null = null;
      try {
        const cached = localStorage.getItem(sopConfigStorageKey(resolvedBid, targetOutletId || null));
        if (cached) nextConfig = parseSopRemindersConfig(JSON.parse(cached));
      } catch {}
      if (targetOutletId) {
        try {
          const { data } = await supabase
            .from("outlets")
            .select("settings")
            .eq("id", targetOutletId)
            .maybeSingle();
          const settings = (data?.settings && typeof data.settings === "object" ? (data.settings as any) : {}) as any;
          const raw = settings?.operational?.sop_reminders ?? settings?.sop_reminders;
          if (raw) nextConfig = parseSopRemindersConfig(raw);
        } catch {}
      }
      setConfig(nextConfig || createDefaultSopRemindersConfig());
    } catch (err: any) {
      toast.error("Gagal memuat pengaturan SOP", { description: err?.message });
    } finally {
      setLoading(false);
    }
  }, [bid, selectedOutletId]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadLog = useCallback(async () => {
    if (!bid || !selectedOutletId) {
      setLog([]);
      return;
    }
    const merged: SopComplianceLogEntry[] = [];
    try {
      const raw = localStorage.getItem(sopLogStorageKey(bid));
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        for (const e of parsed as SopComplianceLogEntry[]) {
          if (e && e.outletId === selectedOutletId) merged.push(e);
        }
      }
    } catch {}
    try {
      const { data } = await (supabase.from("sop_compliance_logs" as any) as any)
        .select("id,business_id,outlet_id,outlet_name,cashier_name,slot_id,slot_title,scheduled_time,completed_date,completed_at,checked_items")
        .eq("business_id", bid)
        .eq("outlet_id", selectedOutletId)
        .eq("completed_date", logDate)
        .order("completed_at", { ascending: false });
      for (const row of (data || []) as any[]) {
        merged.push({
          id: row.id,
          businessId: row.business_id,
          outletId: row.outlet_id,
          outletName: row.outlet_name || "",
          cashierName: row.cashier_name || "",
          slotId: row.slot_id,
          slotTitle: row.slot_title || "",
          scheduledTime: row.scheduled_time || "",
          completedDate: row.completed_date || logDate,
          completedAt: row.completed_at || "",
          checkedItems: Array.isArray(row.checked_items) ? row.checked_items : [],
        });
      }
    } catch {}
    // Dedupe by slotId + completedDate (local + remote)
    const seen = new Set<string>();
    const deduped = merged.filter((e) => {
      const key = `${e.slotId}|${e.completedDate}|${e.completedAt}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    setLog(deduped);
  }, [bid, selectedOutletId, logDate]);

  useEffect(() => {
    void loadLog();
  }, [loadLog]);

  const [clockMs, setClockMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setClockMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const compliance = useMemo(
    () =>
      summarizeSopCompliance({
        config,
        dateKey: logDate,
        completedLog: log,
        nowMs: logDate === getWibDateKey(clockMs) ? clockMs : Date.parse(`${logDate}T23:59:00+07:00`),
      }),
    [config, logDate, log, clockMs],
  );

  const logBySlot = useMemo(() => {
    const map = new Map<string, SopComplianceLogEntry>();
    for (const e of log) {
      // Simpan yang terbaru per slot.
      const existing = map.get(e.slotId);
      if (!existing || (e.completedAt || "") > (existing.completedAt || "")) map.set(e.slotId, e);
    }
    return map;
  }, [log]);

  const updateSlot = (slotId: string, patch: Partial<SopReminderSlot>) => {
    setConfig((prev) => ({
      ...prev,
      slots: prev.slots.map((s) => (s.id === slotId ? { ...s, ...patch } : s)),
    }));
  };

  const addChecklistItem = (slotId: string) => {
    const text = (draftChecklist[slotId] || "").trim();
    if (!text) return;
    setConfig((prev) => ({
      ...prev,
      slots: prev.slots.map((s) =>
        s.id === slotId ? { ...s, checklist: [...s.checklist, text] } : s,
      ),
    }));
    setDraftChecklist((prev) => ({ ...prev, [slotId]: "" }));
  };

  const removeChecklistItem = (slotId: string, index: number) => {
    setConfig((prev) => ({
      ...prev,
      slots: prev.slots.map((s) =>
        s.id === slotId ? { ...s, checklist: s.checklist.filter((_, i) => i !== index) } : s,
      ),
    }));
  };

  const addSlot = () => {
    const existingIds = config.slots.map((s) => s.id);
    const nextTime = normalizeSopTime("10:00") || "10:00";
    const id = makeSopSlotId(nextTime, existingIds);
    setConfig((prev) => ({
      ...prev,
      slots: [...prev.slots, { id, time: nextTime, title: "Jadwal SOP Baru", message: "", checklist: [], enabled: true }],
    }));
  };

  const removeSlot = (slotId: string) => {
    if (config.slots.length <= 1) {
      toast.error("Minimal 1 jadwal SOP harus ada");
      return;
    }
    setConfig((prev) => ({ ...prev, slots: prev.slots.filter((s) => s.id !== slotId) }));
  };

  const handleSave = async () => {
    if (!bid) {
      toast.error("Bisnis aktif belum terdeteksi");
      return;
    }
    const normalized: SopRemindersConfig = {
      enabled: config.enabled !== false,
      slots: config.slots.map((s) => ({
        ...s,
        time: normalizeSopTime(s.time) || s.time,
        title: String(s.title || "").trim(),
        message: String(s.message || "").trim(),
        checklist: (s.checklist || []).map((c) => String(c).trim()).filter(Boolean),
      })),
    };
    const validation = validateSopRemindersConfig(normalized);
    if (!validation.valid) {
      toast.error(validation.reason || "Konfigurasi SOP tidak valid");
      return;
    }
    setSaving(true);
    try {
      // Cache lokal dulu agar POS langsung menerapkan (offline-first).
      try {
        const payload = JSON.stringify(normalized);
        localStorage.setItem(sopConfigStorageKey(bid, selectedOutletId || null), payload);
        localStorage.setItem(sopConfigStorageKey(bid, null), payload);
      } catch {}
      if (selectedOutletId) {
        const { data: row, error: readErr } = await supabase
          .from("outlets")
          .select("settings")
          .eq("id", selectedOutletId)
          .maybeSingle();
        if (readErr) throw readErr;
        const curr = (row?.settings && typeof row.settings === "object" ? (row.settings as any) : {}) as any;
        const operational = (curr.operational && typeof curr.operational === "object" ? curr.operational : {}) as any;
        const merged = {
          ...curr,
          operational: { ...operational, sop_reminders: normalized },
          sop_reminders: normalized,
        };
        const { error: updErr } = await supabase
          .from("outlets")
          .update({ settings: merged, updated_at: new Date().toISOString() } as any)
          .eq("id", selectedOutletId);
        if (updErr) throw updErr;
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("sop-config:updated", { detail: { outletId: selectedOutletId } }));
        }
      }
      toast.success("Pengaturan Pengingat SOP berhasil disimpan");
    } catch (err: any) {
      toast.error("Pengaturan tersimpan lokal, tetapi gagal disinkronkan ke Supabase", {
        description: err?.message,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 w-full max-w-none pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: FOREST_SOFT, color: FOREST }}>
            <BellRing className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-black tracking-tight text-foreground truncate">Pengingat SOP Otomatis</h1>
            <p className="text-xs text-muted-foreground">
              Jadwal SOP harian berbasis WIB, 100% offline di perangkat kasir (tanpa biaya server).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-9 rounded-xl text-xs font-bold" onClick={() => { void loadAll(); void loadLog(); }} disabled={loading}>
            <RefreshCw className={`mr-1.5 size-3.5 ${loading ? "animate-spin" : ""}`} /> Muat Ulang
          </Button>
          <Button size="sm" className="h-9 rounded-xl text-xs font-black" onClick={() => void handleSave()} disabled={saving}>
            <Save className="mr-1.5 size-3.5" /> {saving ? "Menyimpan…" : "Simpan Pengaturan"}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 space-y-3">
          <div className="rounded-2xl border border-border bg-card p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="text-xs font-bold text-foreground">Cabang</label>
                <select
                  value={selectedOutletId}
                  onChange={(e) => {
                    setSelectedOutletId(e.target.value);
                    void loadAll();
                  }}
                  className="block mt-1 h-9 min-w-[220px] rounded-xl border border-border bg-background px-3 text-xs font-bold"
                >
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>{o.name || o.outlet_name}</option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs font-bold text-foreground cursor-pointer">
                <Switch
                  checked={config.enabled !== false}
                  onCheckedChange={(v) => setConfig((prev) => ({ ...prev, enabled: v }))}
                />
                {config.enabled !== false ? "Fitur Pengingat SOP Aktif" : "Fitur Nonaktif"}
              </label>
            </div>
          </div>

          {config.slots.map((slot) => (
            <div key={slot.id} className="rounded-2xl border border-border bg-card p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Switch checked={slot.enabled !== false} onCheckedChange={(v) => updateSlot(slot.id, { enabled: v })} />
                  <div className="min-w-0">
                    <Input
                      type="time"
                      value={slot.time}
                      onChange={(e) => updateSlot(slot.id, { time: e.target.value })}
                      className="h-8 w-[110px] rounded-lg text-xs font-bold"
                    />
                    <span className="ml-2 text-[0.6875rem] text-muted-foreground">WIB</span>
                  </div>
                  <Input
                    value={slot.title}
                    onChange={(e) => updateSlot(slot.id, { title: e.target.value })}
                    placeholder="Judul SOP"
                    className="h-8 min-w-[200px] flex-1 rounded-lg text-xs font-bold"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 rounded-lg text-xs font-bold text-destructive hover:text-destructive"
                  onClick={() => removeSlot(slot.id)}
                  title="Hapus jadwal"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
              <Input
                value={slot.message}
                onChange={(e) => updateSlot(slot.id, { message: e.target.value })}
                placeholder="Pesan pengingat"
                className="h-9 rounded-xl text-xs"
              />
              <div className="space-y-1.5">
                <p className="text-[0.6875rem] font-bold text-muted-foreground uppercase tracking-wide">Checklist</p>
                {slot.checklist.map((item, idx) => (
                  <div key={`${slot.id}-${idx}`} className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5">
                    <span className="flex-1 text-xs text-foreground">{item}</span>
                    <button
                      type="button"
                      onClick={() => removeChecklistItem(slot.id, idx)}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                      aria-label="Hapus item checklist"
                    >
                      <XCircle className="size-3.5" />
                    </button>
                  </div>
                ))}
                <div className="flex items-center gap-1.5">
                  <Input
                    value={draftChecklist[slot.id] || ""}
                    onChange={(e) => setDraftChecklist((prev) => ({ ...prev, [slot.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addChecklistItem(slot.id);
                      }
                    }}
                    placeholder="Tambah poin checklist..."
                    className="h-8 rounded-lg text-xs"
                  />
                  <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs font-bold" onClick={() => addChecklistItem(slot.id)}>
                    <Plus className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ))}

          <Button variant="outline" className="w-full h-10 rounded-xl text-xs font-bold border-dashed" onClick={addSlot}>
            <Plus className="mr-1.5 size-4" /> Tambah Jadwal SOP
          </Button>
        </div>

        <div className="lg:col-span-4 space-y-3">
          <div className="rounded-2xl border border-border bg-card p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-black text-foreground flex items-center gap-1.5">
                <Store className="size-4" /> Kepatuhan SOP
              </h2>
              <Input
                type="date"
                value={logDate}
                onChange={(e) => setLogDate(e.target.value || getWibDateKey())}
                className="h-8 w-[140px] rounded-lg text-xs font-bold"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl p-3 border" style={{ backgroundColor: FOREST_SOFT, borderColor: "#01420F33" }}>
                <p className="text-[0.6875rem] font-bold text-muted-foreground">Selesai</p>
                <p className="text-xl font-black" style={{ color: FOREST }}>
                  {compliance.completedCount}/{compliance.totalDueCount}
                </p>
              </div>
              <div className="rounded-xl p-3 border border-border bg-background">
                <p className="text-[0.6875rem] font-bold text-muted-foreground">Terlewat</p>
                <p className="text-xl font-black" style={{ color: compliance.missed.length > 0 ? "#B91C1C" : FOREST }}>
                  {compliance.missed.length}
                </p>
              </div>
            </div>
            <div className="space-y-1.5">
              {compliance.slotsDue.length === 0 ? (
                <p className="text-xs text-muted-foreground">Belum ada jadwal SOP aktif untuk tanggal ini.</p>
              ) : (
                compliance.slotsDue.map((slot) => {
                  const done = compliance.completed.some((c) => c.id === slot.id);
                  const upcoming = compliance.upcoming.some((c) => c.id === slot.id);
                  const entry = logBySlot.get(slot.id);
                  return (
                    <div key={slot.id} className="flex items-start justify-between gap-2 rounded-lg border border-border px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-foreground truncate">
                          <Clock className="mr-1 inline size-3 text-muted-foreground" />
                          {slot.time} · {slot.title}
                        </p>
                        {done && entry && (
                          <p className="text-[0.6875rem] text-muted-foreground mt-0.5">
                            {entry.cashierName || "Kasir"} ·{" "}
                            {entry.completedAt
                              ? new Date(entry.completedAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })
                              : "-"}{" "}
                            WIB
                          </p>
                        )}
                      </div>
                      {done ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[0.6875rem] font-black" style={{ color: FOREST }}>
                          <CheckCircle2 className="size-3.5" /> Selesai
                        </span>
                      ) : upcoming ? (
                        <span className="shrink-0 text-[0.6875rem] font-black text-muted-foreground">
                          Belum Waktunya
                        </span>
                      ) : (
                        <span className="shrink-0 text-[0.6875rem] font-black" style={{ color: "#B91C1C" }}>
                          Terlewat
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-xs space-y-2">
            <h2 className="text-sm font-black text-foreground">Riwayat Keputusan Checklist</h2>
            {log.length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada log kepatuhan untuk tanggal ini.</p>
            ) : (
              <ul className="space-y-1.5">
                {log.map((entry, idx) => (
                  <li key={entry.id || `${entry.slotId}-${idx}`} className="rounded-lg border border-border px-2.5 py-2 text-[0.6875rem]">
                    <p className="font-bold text-foreground">
                      {entry.scheduledTime} · {entry.slotTitle}
                    </p>
                    <p className="text-muted-foreground">
                      {entry.cashierName || "Kasir"} ·{" "}
                      {entry.completedAt
                        ? new Date(entry.completedAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
                        : "-"}{" "}
                      WIB
                    </p>
                    {entry.checkedItems.length > 0 && (
                      <p className="text-muted-foreground mt-0.5">✓ {entry.checkedItems.length} poin dicek</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
