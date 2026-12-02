import { useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  UI_SCALE_OPTIONS,
  type UiScale,
  getStoredUiScale,
  saveUiScale,
} from "@/lib/theme";
import { useTranslation } from "@/lib/i18n";

export function UiScalePicker({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { t, language } = useTranslation();
  const [uiScale, setUiScale] = useState<UiScale>(() => getStoredUiScale());

  useEffect(() => {
    const sync = (e: Event) => {
      const detail = (e as CustomEvent<UiScale>).detail;
      setUiScale(detail || getStoredUiScale());
    };
    window.addEventListener("ui-scale-changed", sync);
    return () => window.removeEventListener("ui-scale-changed", sync);
  }, []);

  const handleSelect = (scale: UiScale) => {
    setUiScale(scale);
    saveUiScale(scale);
    toast.success(
      language === "en"
        ? `Display scale set to ${scale}%`
        : `Ukuran tampilan diatur ke ${scale}%`,
    );
  };

  return (
    <div className={cn("rounded-2xl border border-border bg-card shadow-xs space-y-2.5", compact ? "p-3" : "p-3.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Monitor className="size-4 text-primary shrink-0" />
          <h2 className={cn("font-black text-foreground", compact ? "text-xs sm:text-sm" : "text-sm sm:text-base")}>
            {t("profile.ui_scale_title", "Ukuran Tampilan (70% – 100%)")}
          </h2>
        </div>
        <span className="text-[11px] font-semibold text-muted-foreground whitespace-nowrap">
          {t("profile.ui_scale_auto", "Otomatis 75% di Tablet")}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "profile.ui_scale_desc",
          "Mengatur skala proporsional seluruh halaman HQ & POS (menu, transaksi, stok, dan profil).",
        )}
      </p>
      <div className="grid grid-cols-3 min-[420px]:grid-cols-6 gap-1.5">
        {UI_SCALE_OPTIONS.map((opt) => {
          const active = uiScale === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => handleSelect(opt.value)}
              className={cn(
                "flex flex-col items-center justify-center rounded-xl border py-2 px-1 text-xs font-bold transition-all cursor-pointer active:scale-95",
                active
                  ? "border-primary bg-primary text-primary-foreground shadow-brand"
                  : "border-border bg-muted/30 text-foreground hover:bg-muted/60",
              )}
            >
              <span className="text-xs sm:text-sm font-black">{opt.label}</span>
              {!compact && (
                <span
                  className={cn(
                    "text-[11px] font-medium mt-0.5 leading-tight",
                    active ? "text-primary-foreground/85" : "text-muted-foreground",
                  )}
                >
                  {opt.desc}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
