import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BellRing, Check, Clock, ShieldCheck, Siren } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  canAutoShowSopModal,
  evaluateSopReminderTick,
  isChecklistComplete,
  makeSopSnooze,
  SOP_IDLE_DELAY_MS,
  SOP_POLL_INTERVAL_MS,
  type PosModalBusyState,
  type SopComplianceLogEntry,
  type SopRemindersConfig,
  type SopReminderSlot,
  type SopSnoozeState,
} from "@/lib/sop-reminders";

/**
 * v2.0.133 (Fitur B): Pill header + modal pengingat SOP Forest Noir.
 * Aturan anti-ganggu dijaga oleh `evaluateSopReminderTick` + `canAutoShowSopModal`
 * (murni di sop-reminders.ts) — komponen ini hanya merender.
 */
export interface PosSopReminderLayerProps {
  config: SopRemindersConfig | null | undefined;
  completedLog: SopComplianceLogEntry[];
  busyState: PosModalBusyState;
  onComplete: (slot: SopReminderSlot, checkedItems: string[]) => void;
  /** Chime lembut (fail-safe). Boleh diabaikan di lingkungan tanpa audio. */
  onChime?: () => void;
  businessId?: string;
  outletId?: string;
  outletName?: string;
  cashierName?: string;
  /** Disuntikkan untuk tes/demontrasi; default Date.now(). */
  nowProvider?: () => number;
}

export function playSopChime(): void {
  try {
    if (typeof window === "undefined") return;
    const AudioCtx =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    // Dua nada lembut (A5 → E6), volume rendah.
    [660, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.32);
    });
    window.setTimeout(() => {
      try {
        void ctx.close();
      } catch {}
    }, 1200);
  } catch {
    /* audio diblokir browser — diam saja, tidak boleh mengganggu kasir */
  }
}

export function PosSopReminderLayer({
  config,
  completedLog,
  busyState,
  onComplete,
  onChime,
  nowProvider,
}: PosSopReminderLayerProps) {
  const nowFn = nowProvider || (() => Date.now());
  const [tickMs, setTickMs] = useState(() => nowFn());
  const [snooze, setSnooze] = useState<SopSnoozeState | null>(null);
  const [manualSlot, setManualSlot] = useState<SopReminderSlot | null>(null);
  const [autoSlotId, setAutoSlotId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [lastShownSlotId, setLastShownSlotId] = useState<string | null>(null);
  const idleSinceRef = useRef<number | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setTickMs(nowFn()), SOP_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [nowFn]);

  const evalResult = useMemo(
    () =>
      evaluateSopReminderTick({
        config,
        nowMs: tickMs,
        completedLog,
        snooze,
        busyState,
        idleSinceMs: idleSinceRef.current,
        idleDelayMs: SOP_IDLE_DELAY_MS,
      }),
    [config, tickMs, completedLog, snooze, busyState],
  );

  // Track jeda idle ~2 detik saat kondisi transaksi baru selesai.
  useEffect(() => {
    const canAuto = canAutoShowSopModal(busyState);
    if (!canAuto) {
      idleSinceRef.current = null;
      return;
    }
    if (idleSinceRef.current === null) idleSinceRef.current = nowFn();
  }, [busyState, nowFn]);

  // Auto-popup HANYA setelah idle ≥ 2 detik dan kondisi transaksi benar-benar kosong.
  useEffect(() => {
    if (manualSlot) return;
    if (evalResult.autoShowSlot && evalResult.autoShowSlot.id !== lastShownSlotId) {
      setAutoSlotId(evalResult.autoShowSlot.id);
      setChecked(new Set());
      setLastShownSlotId(evalResult.autoShowSlot.id);
      if (onChime) onChime();
      else playSopChime();
    }
  }, [evalResult.autoShowSlot, manualSlot, lastShownSlotId, onChime]);

  // Slot yang ditampilkan: klik manual diprioritaskan; auto-popup hanya saat idle.
  const activeSlot: SopReminderSlot | null = useMemo(() => {
    if (manualSlot) return manualSlot;
    if (autoSlotId) {
      const found = (config?.slots || []).find((s) => s.id === autoSlotId) || null;
      if (found && evalResult.badgeSlot?.id === found.id) return found;
    }
    return null;
  }, [manualSlot, autoSlotId, config, evalResult.badgeSlot]);

  const badgeSlot = evalResult.badgeSlot;
  const badgeLabel = evalResult.badgeLabel;

  if (!config?.enabled) return null;

  const closeModal = () => {
    setManualSlot(null);
    setAutoSlotId(null);
    setChecked(new Set());
    // Jangan langsung memunculkan ulang slot yang sama dalam sesi ini.
    if (evalResult.badgeSlot) setLastShownSlotId(evalResult.badgeSlot.id);
  };

  const toggleCheck = (item: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(item)) next.delete(item);
      else next.add(item);
      return next;
    });
  };

  const handleSnooze = () => {
    if (!activeSlot) return;
    setSnooze(makeSopSnooze(activeSlot.id, nowFn()));
    closeModal();
  };

  const handleComplete = () => {
    if (!activeSlot) return;
    if (!isChecklistComplete(activeSlot, checked)) return;
    onComplete(activeSlot, activeSlot.checklist.filter((c) => checked.has(c)));
    closeModal();
  };

  const allChecked = activeSlot ? isChecklistComplete(activeSlot, checked) : false;

  return (
    <>
      {/* PILL KECIL DI HEADER — selalu tenang, tidak pernah menutupi layar */}
      {badgeSlot && !activeSlot && (
        <button
          type="button"
          data-testid="pos-sop-badge"
          onClick={() => {
            setManualSlot(badgeSlot);
            setChecked(new Set());
          }}
          style={{ backgroundColor: "#ECF7EE", color: "#01420F", borderColor: "#01420F33" }}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[0.6875rem] font-black whitespace-nowrap hover:brightness-95 cursor-pointer transition-all"
          title={`Pengingat SOP ${badgeSlot.time} — ${badgeSlot.title}. Klik untuk buka.`}
        >
          <BellRing className="size-3" />
          <span>{badgeLabel}</span>
        </button>
      )}

      {/* MODAL SOP — Forest Noir */}
      {activeSlot &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[9997] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div
              data-testid="pos-sop-modal"
              className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-white shadow-2xl"
              style={{ backgroundColor: "#FFFFFF", color: "#0f172a" }}
            >
              <div className="h-1.5 w-full" style={{ backgroundColor: "#01420F" }} />
              <div className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-black"
                      style={{ backgroundColor: "#ECF7EE", color: "#01420F" }}
                    >
                      <Clock className="size-3.5" />
                      {activeSlot.time} WIB
                    </span>
                    <h3 className="text-base font-black leading-tight text-slate-900 truncate">
                      {activeSlot.title}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    aria-label="Tutup pengingat SOP"
                    className="flex size-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                <p className="text-sm font-medium leading-relaxed text-slate-600">
                  {activeSlot.message}
                </p>

                <ul className="space-y-2">
                  {activeSlot.checklist.map((item) => {
                    const on = checked.has(item);
                    return (
                      <li key={item}>
                        <button
                          type="button"
                          onClick={() => toggleCheck(item)}
                          className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors cursor-pointer ${
                            on
                              ? "border-[#01420F]/30 bg-[#ECF7EE] text-[#01420F]"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <span
                            className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border ${
                              on
                                ? "border-[#01420F] bg-[#01420F] text-white"
                                : "border-slate-300 bg-white"
                            }`}
                          >
                            {on && <Check className="size-3" />}
                          </span>
                          <span>{item}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="flex items-center gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleSnooze}
                    className="flex-1 h-11 rounded-xl font-bold text-xs gap-1.5"
                  >
                    <Clock className="size-3.5" />
                    Tunda 5 Menit
                  </Button>
                  <Button
                    type="button"
                    disabled={!allChecked}
                    onClick={handleComplete}
                    style={{ backgroundColor: "#01420F", color: "#FFFFFF" }}
                    className="flex-1 h-11 rounded-xl font-black text-xs gap-1.5 hover:brightness-110 disabled:opacity-50"
                  >
                    <ShieldCheck className="size-3.5" />
                    Sudah Dicek
                  </Button>
                </div>
                {!allChecked && (
                  <p className="text-[0.6875rem] text-slate-400 text-center">
                    Centang semua poin checklist agar tombol "Sudah Dicek" aktif.
                  </p>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export { Siren };
