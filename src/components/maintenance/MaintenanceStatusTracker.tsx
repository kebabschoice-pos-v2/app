import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { MAINTENANCE_STATUS_LABEL } from "@/services/outlet-maintenance.service";
import { isMaintenanceStepComplete, MAINTENANCE_PROGRESS_STEPS, maintenanceProgressIndex } from "@/lib/maintenance-agenda";

/**
 * Step tracker horizontal ala Shopee: [1. Dilaporkan] --- [2. Diproses] --- [3. Selesai].
 * Tahap yang sudah lewat diberi centang; tahap aktif diberi cincin hijau #15803D.
 */
export function MaintenanceStatusTracker({
  status,
  className,
  compact = false,
}: {
  status: string;
  className?: string;
  compact?: boolean;
}) {
  const activeIndex = Math.max(0, maintenanceProgressIndex(status));

  return (
    <ol
      className={cn("flex w-full items-start gap-1", className)}
      aria-label="Tahap perbaikan tiket"
    >
      {MAINTENANCE_PROGRESS_STEPS.map((step, idx) => {
        const done = isMaintenanceStepComplete(status, idx);
        const active = idx === activeIndex && !done;
        return (
          <li key={step} className="flex min-w-0 flex-1 items-start">
            {idx > 0 && (
              <span
                aria-hidden
                className={cn(
                  "mt-3 h-[2px] w-2 shrink-0 rounded-full",
                  idx <= activeIndex ? "bg-[var(--brand-primary)]" : "bg-border",
                )}
              />
            )}
            <span className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <span
                className={cn(
                  "flex items-center justify-center rounded-full border-2 font-black tabular-nums",
                  compact ? "size-5 text-[0.5625rem]" : "size-6 text-[0.625rem]",
                  done && "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white",
                  active && "border-[var(--brand-primary)] bg-[#F1F5F9] text-[var(--brand-text)]",
                  !done && !active && "border-border bg-card text-muted-foreground",
                )}
              >
                {done ? <Check className={compact ? "size-3" : "size-3.5"} /> : idx + 1}
              </span>
              <span
                className={cn(
                  "text-center font-bold leading-tight",
                  compact ? "text-[0.5625rem]" : "text-[0.625rem]",
                  active
                    ? "text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]"
                    : done
                      ? "text-foreground"
                      : "text-muted-foreground",
                )}
              >
                {MAINTENANCE_STATUS_LABEL[step]}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
