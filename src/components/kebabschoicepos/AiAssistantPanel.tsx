import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Sparkles, X } from "lucide-react";

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { resolveApiUrl, tryParseApiJson } from "@/lib/api-url";
import { cn } from "@/lib/utils";
import {
  generateInternalAiInsight,
  type AiContextData,
  type AiShiftSummary,
} from "@/services/ai-assistant.service";
import { isDateWithinFilter } from "@/services/reports.service";
import { calculateSnapshotMetrics, type Snapshot } from "./data";

interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  text: string;
}

function getWibGreeting(now: Date = new Date()): string {
  let hour = now.getHours();
  try {
    const parts = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hVal = parts.find((p) => p.type === "hour")?.value;
    if (hVal !== undefined) {
      const parsed = Number.parseInt(hVal, 10);
      if (!Number.isNaN(parsed)) hour = parsed % 24;
    }
  } catch {}
  if (hour >= 4 && hour < 11) return "Selamat pagi";
  if (hour >= 11 && hour < 15) return "Selamat siang";
  if (hour >= 15 && hour < 18) return "Selamat sore";
  return "Selamat malam";
}

function buildWelcomeText(name?: string | null): string {
  const cleanName = (name || "").trim() || "Owner";
  return `${getWibGreeting()}, ${cleanName}. Saya terhubung langsung dengan data penjualan hari ini, stok bahan baku, menu terlaris, dan status shift cabang. Apa yang ingin Anda periksa?`;
}

function readLocalShiftSummaries(snapshot: Snapshot): AiShiftSummary[] {
  const outlets = snapshot.outlets || [];
  if (typeof window === "undefined") {
    return outlets.map((o) => ({
      outletId: o.id,
      outletName: o.name,
      status: "closed",
    }));
  }

  return outlets.map((o) => {
    try {
      const raw =
        localStorage.getItem(`kebabschoicepos_active_shift_${o.id}`) ||
        localStorage.getItem("kebabschoicepos_active_shift");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed?.status === "open" &&
          (!parsed.outletId || parsed.outletId === o.id)
        ) {
          return {
            outletId: o.id,
            outletName: o.name,
            status: "open" as const,
            cashierName: parsed.cashierName || "Kasir POS",
            startTime: parsed.startTime || null,
            openingCash: Number(parsed.startingCash) || 0,
          };
        }
      }
    } catch {}
    return {
      outletId: o.id,
      outletName: o.name,
      status: "closed" as const,
    };
  });
}

export function AiAssistantPanel({
  snapshot,
  userName,
  onClose,
  className,
}: {
  snapshot: Snapshot;
  userName?: string;
  onClose?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const [resolvedName, setResolvedName] = useState<string>(() => (userName || "").trim());
  const [shiftSummaries, setShiftSummaries] = useState<AiShiftSummary[]>(() =>
    readLocalShiftSummaries(snapshot),
  );
  const [messages, setMessages] = useState<ChatMessageItem[]>(() => [
    {
      id: "kitapos-ai-welcome",
      role: "assistant",
      text: buildWelcomeText(userName),
    },
  ]);
  const [isLoading, setIsLoading] = useState(false);

  const todaySnapshot = useMemo<Snapshot>(() => {
    const todayOrders = (snapshot.orders || []).filter((ord: any) =>
      isDateWithinFilter(ord.paid_at || ord.created_at, { dateRange: "today" }),
    );
    const allowedIds = new Set(todayOrders.map((o) => o.id));
    const todayOrderItems = (snapshot.orderItems || []).filter((oi: any) =>
      allowedIds.has(oi.order_id),
    );
    return {
      ...snapshot,
      orders: todayOrders,
      orderItems: todayOrderItems,
    };
  }, [snapshot]);

  const todayMetrics = useMemo(
    () => calculateSnapshotMetrics(todaySnapshot),
    [todaySnapshot],
  );
  const allTimeMetrics = useMemo(() => calculateSnapshotMetrics(snapshot), [snapshot]);

  useEffect(() => {
    let active = true;
    setShiftSummaries(readLocalShiftSummaries(snapshot));

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return () => {
        active = false;
      };
    }

    (async () => {
      try {
        const outlets = snapshot.outlets || [];
        if (outlets.length === 0) return;

        let query = supabase
          .from("pos_shifts" as any)
          .select("id, outlet_id, cashier_name, status, start_time, opening_cash")
          .eq("status", "open");
        if (snapshot.businessId) {
          query = query.eq("business_id", snapshot.businessId);
        }
        const { data: openRows } = await query.limit(50);
        if (!active) return;

        const openByOutlet = new Map<string, any>();
        for (const row of (openRows || []) as any[]) {
          if (row?.outlet_id && !openByOutlet.has(row.outlet_id)) {
            openByOutlet.set(row.outlet_id, row);
          }
        }

        const localFallback = readLocalShiftSummaries(snapshot);
        const merged: AiShiftSummary[] = outlets.map((o) => {
          const dbOpen = openByOutlet.get(o.id);
          if (dbOpen) {
            return {
              outletId: o.id,
              outletName: o.name,
              status: "open" as const,
              cashierName: dbOpen.cashier_name || "Kasir POS",
              startTime: dbOpen.start_time || null,
              openingCash: Number(dbOpen.opening_cash) || 0,
            };
          }
          return (
            localFallback.find((lf) => lf.outletId === o.id) || {
              outletId: o.id,
              outletName: o.name,
              status: "closed" as const,
            }
          );
        });
        setShiftSummaries(merged);
      } catch {}
    })();

    return () => {
      active = false;
    };
  }, [snapshot]);

  useEffect(() => {
    let active = true;
    const incoming = (userName || "").trim();
    if (incoming && incoming.toLowerCase() !== "user" && incoming.toLowerCase() !== "admin") {
      setResolvedName(incoming);
    }
    (async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const user = sessionData?.session?.user;
        if (!user) return;
        const { data: prof } = await supabase
          .from("profiles")
          .select("display_name")
          .eq("user_id", user.id)
          .maybeSingle();
        const dbName = (prof?.display_name || "").trim();
        const metaName =
          typeof user.user_metadata?.display_name === "string"
            ? user.user_metadata.display_name.trim()
            : typeof user.user_metadata?.full_name === "string"
              ? user.user_metadata.full_name.trim()
              : "";
        const bestName =
          dbName ||
          metaName ||
          incoming ||
          (user.email ? user.email.split("@")[0] || "Owner" : "Owner");
        if (active && bestName) {
          setResolvedName(bestName);
        }
      } catch {}
    })();
    return () => {
      active = false;
    };
  }, [userName]);

  useEffect(() => {
    const effectiveName = resolvedName || (userName || "").trim() || "Owner";
    setMessages((prev) =>
      prev.map((m) =>
        m.id === "kitapos-ai-welcome" ? { ...m, text: buildWelcomeText(effectiveName) } : m,
      ),
    );
  }, [resolvedName, userName]);

  const buildLocalContext = (): AiContextData => ({
    businessName: snapshot.businessName,
    metrics: {
      todayRevenue: todayMetrics.todayRevenue,
      todayOrders: todayMetrics.orders,
      orders: allTimeMetrics.orders,
      totalRevenue: allTimeMetrics.todayRevenue,
      avgHealth: allTimeMetrics.avgHealth,
      lowStock: allTimeMetrics.lowStock,
      totalCost: todayMetrics.orders > 0 ? todayMetrics.totalCost : allTimeMetrics.totalCost,
      grossProfit:
        todayMetrics.orders > 0 ? todayMetrics.grossProfit : allTimeMetrics.grossProfit,
      marginPercentage:
        todayMetrics.orders > 0
          ? todayMetrics.marginPercentage
          : allTimeMetrics.marginPercentage,
      topProducts:
        todayMetrics.topProducts.length > 0
          ? todayMetrics.topProducts
          : allTimeMetrics.topProducts,
      outletPerformances:
        todayMetrics.orders > 0
          ? todayMetrics.outletPerformances
          : allTimeMetrics.outletPerformances,
    },
    products: (snapshot.products || []).slice(0, 50),
    inventory: (snapshot.inventory || []).slice(0, 80),
    customers: (snapshot.customers || []).slice(0, 30),
    orders: (snapshot.orders || []).slice(0, 80),
    outlets: snapshot.outlets || [],
    shifts: shiftSummaries,
  });

  const handleSendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || isLoading) return;

    const userMsg: ChatMessageItem = {
      id: `user-${Date.now()}`,
      role: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    const localContext = buildLocalContext();

    try {
      const isBrowserOffline =
        typeof navigator !== "undefined" && navigator.onLine === false;

      if (isBrowserOffline) {
        const offlineReply = generateInternalAiInsight(trimmed, localContext);
        setMessages((prev) => [
          ...prev,
          {
            id: `ai-${Date.now()}`,
            role: "assistant",
            text: offlineReply,
          },
        ]);
        return;
      }

      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 7000);

      let json: { message?: string; success?: boolean } | null = null;
      try {
        const res = await fetch(resolveApiUrl("/api/kitapos-ai"), {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            prompt: trimmed,
            businessId: snapshot.businessId || undefined,
            businessName: localContext.businessName,
            metrics: localContext.metrics,
            products: localContext.products,
            inventory: localContext.inventory,
            customers: localContext.customers,
            orders: localContext.orders,
            outlets: localContext.outlets,
            shifts: localContext.shifts,
          }),
        });

        if (res.ok) {
          json = await tryParseApiJson(res);
        }
      } finally {
        window.clearTimeout(timeoutId);
      }

      const serverMsg =
        json && typeof json.message === "string" ? json.message.trim() : "";
      const isGenericDeadFallback =
        !serverMsg || serverMsg.includes("AI sedang tidak tersedia");

      const finalReply = isGenericDeadFallback
        ? generateInternalAiInsight(trimmed, localContext)
        : serverMsg;

      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "assistant",
          text: finalReply,
        },
      ]);
    } catch (err) {
      console.warn("[AiAssistantPanel] Falling back to local business assistant:", err);
      const localReply = generateInternalAiInsight(trimmed, localContext);
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "assistant",
          text: localReply,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section
      className={cn(
        "flex h-full flex-1 min-h-0 flex-col bg-card text-foreground",
        !onClose && "rounded-2xl border border-border shadow-float",
        className,
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Sparkles className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-black tracking-normal truncate">
                {t("dashboard.ai_assistant_title", "Asisten Bisnis AI")}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                Aktif
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate">
              {t("dashboard.ai_assistant_desc", "Omzet · menu terlaris · stok · shift cabang")}
            </p>
          </div>
        </div>
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Tutup Chat AI"
            title="Tutup Panel Chat AI"
            className="size-8 shrink-0 rounded-xl text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="size-4" />
          </Button>
        )}
      </div>

      <Conversation className="min-h-0 flex-1 overflow-y-auto">
        <ConversationContent className="gap-3.5 p-3.5">
          {messages.length === 0 && (
            <ConversationEmptyState
              icon={<Sparkles className="size-6" />}
              title="Tanya Asisten Bisnis AI"
              description="Cek omzet hari ini, stok menipis, menu terlaris, atau status shift cabang."
            />
          )}
          {messages.map((message) => (
            <Message key={message.id} from={message.role}>
              <MessageContent
                className={cn(
                  message.role === "user" &&
                    "bg-primary text-primary-foreground group-[.is-user]:bg-primary group-[.is-user]:text-primary-foreground group-[.is-user]:px-3.5 group-[.is-user]:py-2.5 group-[.is-user]:rounded-2xl",
                  message.role === "assistant" &&
                    "rounded-2xl border border-border/60 bg-secondary/45 px-3.5 py-2.5",
                )}
              >
                <MessageResponse>{message.text}</MessageResponse>
              </MessageContent>
            </Message>
          ))}
          {isLoading && (
            <Message from="assistant">
              <MessageContent className="rounded-2xl border border-border/60 bg-secondary/45 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  {t("dashboard.ai_reading_pattern", "Membaca data bisnis aktif...")}
                </div>
              </MessageContent>
            </Message>
          )}
        </ConversationContent>
        <ConversationScrollButton className="bottom-3" />
      </Conversation>

      <div className="shrink-0 border-t border-border p-3 bg-card">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {[
            "Berapa omzet hari ini?",
            "Menu paling laku?",
            "Stok apa yang menipis?",
            "Status shift cabang?",
          ].map((prompt) => (
            <Button
              key={prompt}
              type="button"
              variant="secondary"
              size="sm"
              disabled={isLoading}
              className="h-7 rounded-full px-2.5 text-[11px] font-semibold cursor-pointer"
              onClick={() => handleSendPrompt(prompt)}
            >
              {prompt}
            </Button>
          ))}
        </div>
        <PromptInput
          onSubmit={({ text }) => {
            void handleSendPrompt(text);
          }}
        >
          <PromptInputTextarea
            className="min-h-11 max-h-28 text-xs"
            placeholder={t(
              "dashboard.ask_ai_placeholder",
              "Tanya omzet, stok menipis, menu terlaris, atau shift cabang...",
            )}
          />
          <PromptInputFooter className="justify-end px-2 pb-2">
            <PromptInputSubmit
              status={isLoading ? "submitted" : "ready"}
              disabled={isLoading}
              className="rounded-lg"
            />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </section>
  );
}

export default AiAssistantPanel;
