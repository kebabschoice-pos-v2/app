import { useEffect, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";

import {
  getPosSoundSettings,
  normalizePosSoundSettings,
  savePosSoundSettings,
  testNotificationSound,
  type PosSoundSettings,
} from "@/lib/pos-sound-engine";
import { cn } from "@/lib/utils";

/**
 * Toggle suara notifikasi + tombol tes (rilis 2.0.56).
 *
 * Dipasang di popover lonceng "Update Penting" (HQ) dan panel notifikasi POS,
 * supaya owner maupun kasir bisa langsung mencoba kedua profil nada di
 * perangkatnya sendiri tanpa masuk ke halaman pengaturan.
 */
export function NotificationSoundControls({
  variant = "panel",
  className,
}: {
  variant?: "panel" | "compact";
  className?: string;
}) {
  const [settings, setSettings] = useState<PosSoundSettings>(() => getPosSoundSettings());

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<PosSoundSettings>).detail;
      setSettings(detail ? normalizePosSoundSettings(detail) : getPosSoundSettings());
    };
    window.addEventListener("pos:sound-engine-changed", sync);
    return () => window.removeEventListener("pos:sound-engine-changed", sync);
  }, []);

  return (
    <div
      data-testid="notification-sound-controls"
      className={cn(
        "flex flex-wrap items-center gap-1.5 border-b border-border",
        variant === "compact" ? "px-2 py-1.5" : "px-3 py-2",
        className,
      )}
    >
      <button
        type="button"
        role="switch"
        aria-checked={settings.enabled}
        aria-label={settings.enabled ? "Bisukan suara notifikasi" : "Aktifkan suara notifikasi"}
        onClick={() => setSettings(savePosSoundSettings({ ...settings, enabled: !settings.enabled }))}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-black transition-colors",
          settings.enabled
            ? "border-[#15803D]/40 bg-[#15803D]/10 text-[#15803D]"
            : "border-border bg-muted text-muted-foreground",
        )}
      >
        {settings.enabled ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
        {settings.enabled ? "Suara Aktif" : "Suara Bisu"}
      </button>
      <button
        type="button"
        onClick={() => testNotificationSound("order")}
        disabled={!settings.enabled}
        aria-label="Tes suara pesanan WA"
        className="inline-flex h-7 items-center rounded-lg border border-border bg-card px-2 text-[11px] font-bold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
      >
        Tes Pesanan
      </button>
      <button
        type="button"
        onClick={() => testNotificationSound("general")}
        disabled={!settings.enabled}
        aria-label="Tes suara notifikasi umum"
        className="inline-flex h-7 items-center rounded-lg border border-border bg-card px-2 text-[11px] font-bold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
      >
        Tes Suara
      </button>
    </div>
  );
}
