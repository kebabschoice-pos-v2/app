import { useEffect, useRef, useState } from "react";
import { Play, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  POS_SOUND_EVENTS,
  POS_SOUND_EVENT_LABELS,
  getPosSoundSettings,
  hasCustomPosSound,
  playSound,
  preloadCustomPosSounds,
  resetCustomPosSound,
  saveCustomPosSound,
  savePosSoundSettings,
  testNotificationSound,
  validateCustomAudioUpload,
  type PosSoundEvent,
  type PosSoundSettings,
} from "@/lib/pos-sound-engine";
import {
  getReduceMotionPreference,
  setReduceMotionPreference,
} from "@/lib/pos-motion";
import { cn } from "@/lib/utils";
import { BRAND_SPLASH_PREVIEW_EVENT } from "@/lib/brand-splash";

export function PosExperienceSettings() {
  const [soundSettings, setSoundSettings] = useState<PosSoundSettings>(() => getPosSoundSettings());
  const [reduceMotion, setReduceMotion] = useState(() => getReduceMotionPreference());
  const [customEvents, setCustomEvents] = useState<Set<PosSoundEvent>>(() => new Set());
  const [uploadingEvent, setUploadingEvent] = useState<PosSoundEvent | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const targetEventRef = useRef<PosSoundEvent | null>(null);

  useEffect(() => {
    const syncSettings = (event: Event) => {
      const settings = (event as CustomEvent<PosSoundSettings>).detail;
      setSoundSettings(settings || getPosSoundSettings());
    };
    window.addEventListener("pos:sound-engine-changed", syncSettings);
    void preloadCustomPosSounds().then(async () => {
      const stored = await Promise.all(POS_SOUND_EVENTS.map(async (event) => [event, await hasCustomPosSound(event)] as const));
      setCustomEvents(new Set(stored.filter(([, exists]) => exists).map(([event]) => event)));
    });
    return () => window.removeEventListener("pos:sound-engine-changed", syncSettings);
  }, []);

  const updateSettings = (next: PosSoundSettings) => {
    const saved = savePosSoundSettings(next);
    setSoundSettings(saved);
  };

  const handleUpload = async (file?: File) => {
    const event = targetEventRef.current;
    targetEventRef.current = null;
    if (!event || !file) return;
    const validation = validateCustomAudioUpload(file);
    if (!validation.valid) {
      toast.error(
        validation.reason === "size"
          ? "Ukuran audio maksimal 500 KB per event."
          : validation.reason === "mime"
            ? "Gunakan file audio MP3, WAV, atau OGG."
            : "File audio kosong atau tidak valid.",
      );
      return;
    }

    setUploadingEvent(event);
    try {
      await saveCustomPosSound(event, file);
      setCustomEvents((current) => new Set(current).add(event));
      toast.success(`Audio custom untuk ${POS_SOUND_EVENT_LABELS[event]} tersimpan di perangkat ini.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menyimpan audio custom di perangkat.");
    } finally {
      setUploadingEvent(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleReset = async (event: PosSoundEvent) => {
    try {
      await resetCustomPosSound(event);
      setCustomEvents((current) => {
        const next = new Set(current);
        next.delete(event);
        return next;
      });
      toast.success(`Suara ${POS_SOUND_EVENT_LABELS[event]} kembali ke preset bawaan.`);
    } catch {
      toast.error("Gagal mereset audio custom.");
    }
  };

  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-border bg-card p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Volume2 className="size-4 text-primary" />
            <div>
              <h2 className="text-sm font-black text-foreground">Efek Suara</h2>
              <p className="text-xs text-muted-foreground">Nada offline; coba langsung di perangkat ini.</p>
            </div>
          </div>
          <Switch
            checked={soundSettings.enabled}
            aria-label="Efek Suara"
            onCheckedChange={(enabled) => updateSettings({ ...soundSettings, enabled })}
          />
        </div>

        {/* Pratinjau dua profil nada notifikasi (rilis 2.0.56). */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-muted/20 p-2.5">
          <p className="mr-auto text-[11px] font-semibold text-muted-foreground">
            Profil nada notifikasi
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!soundSettings.enabled}
            onClick={() => testNotificationSound("order")}
            className="h-8 rounded-lg text-xs font-semibold"
          >
            Tes Pesanan WA
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!soundSettings.enabled}
            onClick={() => testNotificationSound("general")}
            className="h-8 rounded-lg text-xs font-semibold"
          >
            Tes Suara Umum
          </Button>
        </div>

        <label className="block space-y-1.5">
          <span className="flex justify-between text-xs font-semibold text-muted-foreground">
            <span>Volume</span>
            <span>{Math.round(soundSettings.volume * 100)}%</span>
          </span>
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={Math.round(soundSettings.volume * 100)}
            aria-label="Volume efek suara"
            onChange={(event) =>
              updateSettings({ ...soundSettings, volume: Number(event.target.value) / 100 })
            }
            className="h-2 w-full cursor-pointer accent-primary"
          />
        </label>

        <div className="space-y-2">
          {POS_SOUND_EVENTS.map((event) => (
            <div key={event} className="rounded-xl border border-border/70 bg-muted/20 p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-foreground">{POS_SOUND_EVENT_LABELS[event]}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {customEvents.has(event) ? "Audio custom tersimpan" : "Menggunakan preset bawaan"}
                  </p>
                </div>
                <Switch
                  checked={soundSettings.events[event]}
                  aria-label={`Aktifkan suara ${POS_SOUND_EVENT_LABELS[event]}`}
                  onCheckedChange={(enabled) =>
                    updateSettings({
                      ...soundSettings,
                      events: { ...soundSettings.events, [event]: enabled },
                    })
                  }
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!soundSettings.enabled || !soundSettings.events[event] || soundSettings.volume === 0}
                  onClick={() => playSound(event)}
                  className="h-8 rounded-lg text-xs font-semibold"
                >
                  Tes Suara
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={uploadingEvent === event}
                  onClick={() => {
                    targetEventRef.current = event;
                    fileInputRef.current?.click();
                  }}
                  className="h-8 rounded-lg text-xs font-semibold"
                >
                  {uploadingEvent === event ? "Menyimpan..." : "Upload Suara Custom"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!customEvents.has(event)}
                  onClick={() => void handleReset(event)}
                  className={cn("h-8 rounded-lg text-xs font-semibold", !customEvents.has(event) && "opacity-60")}
                >
                  Reset ke Default
                </Button>
              </div>
            </div>
          ))}
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Audio MP3, WAV, atau OGG hingga 500 KB per event disimpan di IndexedDB pada perangkat ini.
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
          className="hidden"
          onChange={(event) => void handleUpload(event.target.files?.[0])}
        />
      </section>

      <section className="rounded-2xl border border-border bg-card p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-black text-foreground">Animasi Pembuka</h2>
          <p className="text-xs text-muted-foreground">Lihat kembali animasi logo saat aplikasi dibuka.</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-9 shrink-0 rounded-lg text-xs font-semibold"
          onClick={() => window.dispatchEvent(new Event(BRAND_SPLASH_PREVIEW_EVENT))}
        >
          <Play className="mr-1.5 size-3.5" />
          Pratinjau Animasi Pembuka
        </Button>
      </section>

      <section className="rounded-2xl border border-border bg-card p-4 shadow-xs flex items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-black text-foreground">Kurangi Animasi</h2>
          <p className="text-xs text-muted-foreground">
            Kurangi gerakan antarmuka. Preferensi perangkat juga dihormati.
          </p>
        </div>
        <Switch
          checked={reduceMotion}
          aria-label="Kurangi Animasi"
          onCheckedChange={(enabled) => {
            setReduceMotionPreference(enabled);
            setReduceMotion(enabled);
          }}
        />
      </section>
    </div>
  );
}