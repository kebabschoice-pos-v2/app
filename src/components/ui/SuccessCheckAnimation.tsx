import { cn } from "@/lib/utils";

export function SuccessCheckAnimation({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pos-success-check mx-auto flex size-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
        className,
      )}
    >
      <svg viewBox="0 0 48 48" className="size-9 overflow-visible">
        <circle cx="24" cy="24" r="19" fill="none" stroke="currentColor" strokeWidth="2.5" opacity="0.28" />
        <path
          className="pos-success-check-path"
          d="m14 24 7 7 14-15"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}