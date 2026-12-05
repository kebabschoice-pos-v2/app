import { useEffect, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { ArrowUpRight, History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  APP_CHANGELOG_ENTRIES,
  APP_RELEASE_VERSION,
  getUnseenChangelog,
  markChangelogSeen,
  type AppChangelogEntry,
} from "@/lib/app-changelog";

const OPEN_WHATS_NEW_EVENT = "kebabschoicepos:open-whats-new";

export function openWhatsNewModal(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_WHATS_NEW_EVENT));
  }
}

export function WhatsNewButton({
  label = "Apa yang Baru",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={className}
      onClick={openWhatsNewModal}
    >
      <History className="size-3.5" />
      <span>{label}</span>
    </Button>
  );
}

export function WhatsNewModal({ autoOpen = false }: { autoOpen?: boolean }) {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<AppChangelogEntry[]>([]);
  const isPosPortal = pathname === "/pos" || pathname.startsWith("/pos/");

  useEffect(() => {
    if (autoOpen) {
      const unseenEntries = getUnseenChangelog();
      if (unseenEntries.length > 0) {
        setEntries(unseenEntries);
        setOpen(true);
      }
    }

    const handleOpen = (event: Event) => {
      const mode = (event as CustomEvent<{ mode?: "unseen" }>).detail?.mode;
      setEntries(mode === "unseen" ? getUnseenChangelog() : APP_CHANGELOG_ENTRIES);
      setOpen(true);
    };

    window.addEventListener(OPEN_WHATS_NEW_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_WHATS_NEW_EVENT, handleOpen);
  }, [autoOpen]);

  const closeAndMarkSeen = () => {
    markChangelogSeen(APP_RELEASE_VERSION);
    setOpen(false);
  };

  const handleOpenRoute = (targetRoute: string) => {
    closeAndMarkSeen();
    void navigate({ to: targetRoute as never });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setOpen(true);
        } else if (open) {
          closeAndMarkSeen();
        }
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-h-[90dvh] w-[calc(100vw-1.5rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-5 py-5 pr-12 text-left sm:px-6">
          <div className="flex items-center gap-2">
            <DialogTitle className="text-lg font-black">Apa yang Baru</DialogTitle>
            <Badge variant="secondary" className="text-[10px] font-bold">
              v{APP_RELEASE_VERSION}
            </Badge>
          </div>
          <DialogDescription className="text-xs leading-relaxed">
            Ringkasan pembaruan dan lokasi menu untuk membantu Anda menemukan fitur.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-6">
          {entries.map((entry, index) => {
            const canOpenRoute =
              Boolean(entry.targetRoute) && entry.targetRoute!.startsWith("/pos") === isPosPortal;
            const badgeVariant =
              entry.badge === "Fitur Baru"
                ? "default"
                : entry.badge === "Perbaikan"
                  ? "secondary"
                  : "outline";

            return (
              <article
                key={`${entry.version}-${entry.title}-${index}`}
                className="rounded-xl border border-border bg-card p-3.5 sm:p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={badgeVariant} className="text-[10px] font-bold">
                    {entry.badge}
                  </Badge>
                  <span className="text-[10px] font-semibold text-muted-foreground">
                    v{entry.version}
                  </span>
                </div>
                <h3 className="mt-2 text-sm font-bold leading-snug text-foreground">
                  {entry.title}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {entry.summary}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2">
                  <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-foreground">
                    <span className="font-bold">Lokasi: </span>
                    {entry.location}
                  </p>
                  {canOpenRoute && entry.targetRoute && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 shrink-0 gap-1 px-2 text-xs font-bold"
                      onClick={() => handleOpenRoute(entry.targetRoute!)}
                    >
                      Buka
                      <ArrowUpRight className="size-3.5" />
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        <DialogFooter className="shrink-0 border-t border-border px-4 py-3 sm:px-6">
          <Button type="button" className="w-full sm:w-auto" onClick={closeAndMarkSeen}>
            Mengerti
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}