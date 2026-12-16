import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImagePlus, Loader2, Send, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { compressPhotoToDataUrl } from "@/lib/photo-compress";
import { toWibClockLabel, toWibDateLabel } from "@/lib/owner-agenda";
import {
  MAINTENANCE_CHAT_UNAVAILABLE_TEXT,
  MaintenanceMessagesUnavailableError,
  listMessages,
  sendMessage,
  type MaintenanceMessageInput,
  type MaintenanceMessageRow,
  type MaintenanceMessageSenderRole,
} from "@/services/outlet-maintenance-messages.service";
import { mergeOptimisticMessages } from "@/lib/maintenance-chat";
import { resolveTicketOutletId } from "@/services/outlet-maintenance.service";
import { pushEvents } from "@/services/push-notifications.service";
import { listenForPushDataUpdated } from "@/lib/push-data-updated";

type ChatMessage = MaintenanceMessageRow | MaintenanceMessageInput;

/**
 * Sesi chat 2 arah Outlet <-> HQ/Owner untuk satu tiket kerusakan.
 *
 * - Bubble kiriman sendiri rata kanan (hijau #15803D), lawan bicara rata kiri
 *   dengan latar slate lembut.
 * - Optimistic UI: pesan langsung tampil dengan tanda "mengirim…" lalu diganti
 *   baris server setelah tersimpan.
 * - Foto dilampirkan terkompresi (maks 800px JPEG 0.7) agar tetap ramah kuota
 *   Supabase Free Tier.
 */
export function MaintenanceTicketChat({
  businessId,
  ticketId,
  senderRole,
  senderName,
  className,
  onActivity,
  expanded = false,
}: {
  businessId: string;
  ticketId: string;
  senderRole: MaintenanceMessageSenderRole;
  senderName: string;
  className?: string;
  onActivity?: () => void;
  expanded?: boolean;
}) {
  const [serverRows, setServerRows] = useState<MaintenanceMessageRow[]>([]);
  const [pending, setPending] = useState<MaintenanceMessageInput[]>([]);
  const [draft, setDraft] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [available, setAvailable] = useState(true);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const pendingCounter = useRef(0);

  const reload = useCallback(async () => {
    if (!businessId || !ticketId) return;
    setLoading(true);
    try {
      const { rows, available: isAvailable } = await listMessages({ businessId, ticketId });
      setServerRows(rows);
      setAvailable(isAvailable);
      setPending((prev) =>
        prev.filter((row) => row.id && !rows.some((existing) => existing.id === row.id)),
      );
    } catch {
      setServerRows([]);
    } finally {
      setLoading(false);
    }
  }, [businessId, ticketId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    return listenForPushDataUpdated(() => void reload());
  }, [reload]);

  const messages = mergeOptimisticMessages(serverRows, pending);
  const messageCount = messages.length;

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ block: "end" });
  }, [messageCount]);

  const onFile = async (file: File | null) => {
    if (!file) {
      setPhoto(null);
      return;
    }
    try {
      setPhoto(await compressPhotoToDataUrl(file));
    } catch {
      toast.error("Gagal mengompres foto");
    }
  };

  const quickReplies = senderRole === "hq"
    ? ["Tiket sedang kami tindak lanjuti.", "Teknisi sedang dijadwalkan.", "Mohon kirim foto tambahan."]
    : ["Baik, kami tunggu kabar dari HQ.", "Mohon info estimasi penanganan.", "Terima kasih, tiket sudah kami terima."];

  const submit = async (messageOverride?: string) => {
    const text = (messageOverride ?? draft).trim();
    if (!text && !photo) {
      toast.error("Tulis pesan atau lampirkan foto");
      return;
    }
    if (!available) {
      toast.error(MAINTENANCE_CHAT_UNAVAILABLE_TEXT);
      return;
    }
    pendingCounter.current += 1;
    const optimisticId = `pending-${Date.now()}-${pendingCounter.current}`;
    const optimistic: MaintenanceMessageInput = {
      id: optimisticId,
      ticket_id: ticketId,
      sender_role: senderRole,
      sender_name: senderName,
      message: text,
      photo_data_url: photo,
      created_at: new Date().toISOString(),
      pending: true,
    };
    setPending((prev) => [...prev, optimistic]);
    setDraft("");
    setPhoto(null);
    setSending(true);
    try {
      const saved = await sendMessage({
        businessId,
        ticketId,
        senderRole,
        senderName,
        message: text,
        photoDataUrl: optimistic.photo_data_url,
      });
      setServerRows((prev) => (prev.some((row) => row.id === saved.id) ? prev : [...prev, saved]));
      setPending((prev) => prev.filter((row) => row.id !== optimisticId));
      onActivity?.();
      // Push Notification Native: outlet -> HQ, atau HQ -> cabang pemilik tiket.
      void resolveTicketOutletId({ businessId, outletId: null })
        .then((resolvedOutletId) =>
          pushEvents.maintenanceChatMessage({
            businessId,
            outletId: resolvedOutletId || null,
            entityId: ticketId,
            senderRole,
            senderName,
            title: text.trim().slice(0, 60) || "Chat tiket perbaikan",
          }),
        )
        .catch(() => {});
    } catch (err) {
      setPending((prev) => prev.filter((row) => row.id !== optimisticId));
      setDraft(text);
      setPhoto(optimistic.photo_data_url ?? null);
      if (err instanceof MaintenanceMessagesUnavailableError) {
        setAvailable(false);
        toast.error(MAINTENANCE_CHAT_UNAVAILABLE_TEXT);
      } else {
        toast.error("Pesan gagal terkirim — coba lagi");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className={cn("flex min-h-0 flex-col bg-white text-[#0F172A]", !expanded && "gap-2", className)}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
        <h4 className="inline-flex items-center gap-1.5 text-xs font-black">
          <Wrench className="size-3.5 text-[var(--brand-text)] dark:text-[var(--brand-text-on-dark)]" />
          Chat Outlet &amp; HQ
        </h4>
        <span className="shrink-0 whitespace-nowrap text-[0.625rem] font-bold tabular-nums text-muted-foreground">
          {messageCount} pesan
        </span>
      </div>

      {!available && (
        <p className="mx-5 mt-4 rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[0.6875rem] font-bold text-muted-foreground">
          {MAINTENANCE_CHAT_UNAVAILABLE_TEXT}
        </p>
      )}

      <div className={cn("mx-5 my-4 min-h-[72px] space-y-3 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-4", expanded ? "min-h-0 flex-1" : "max-h-64")}>
        {loading && messages.length === 0 ? (
          <p className="py-3 text-center text-[0.6875rem] text-muted-foreground">Memuat chat…</p>
        ) : messages.length === 0 ? (
          <p className="py-3 text-center text-[0.6875rem] text-muted-foreground">
            Belum ada pesan. Mulai percakapan di bawah.
          </p>
        ) : (
          messages.map((row) => {
            const mine = row.sender_role === senderRole;
            const isPending = Boolean((row as MaintenanceMessageInput).pending);
            const roleLabel = row.sender_role === "hq" ? "HQ / Owner" : "Kasir Outlet";
            const senderNameLabel = row.sender_name?.trim();
            const senderLabel = senderNameLabel && senderNameLabel.toLocaleLowerCase() !== roleLabel.toLocaleLowerCase()
              ? `${roleLabel} · ${senderNameLabel}`
              : roleLabel;
            return (
              <div
                key={row.id || `${row.created_at}-${row.sender_name}`}
                className={cn("flex flex-col gap-0.5", mine ? "items-end" : "items-start")}
              >
                <span className="px-1 text-[0.5625rem] font-black tracking-wide text-muted-foreground">
                  {senderLabel}
                </span>
                <div
                  className={cn(
                    "max-w-[85%] space-y-1 rounded-2xl border px-3.5 py-2.5",
                    mine
                      ? "rounded-br-sm border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                      : "rounded-bl-sm border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A]",
                  )}
                >
                  {row.message && (
                    <p className="whitespace-pre-wrap break-words text-[0.75rem] leading-snug">
                      {row.message}
                    </p>
                  )}
                  {row.photo_data_url && (
                    <button
                      type="button"
                      onClick={() => setZoomPhoto(row.photo_data_url ?? null)}
                      className="block overflow-hidden rounded-lg border border-white/30"
                      title="Klik untuk memperbesar foto"
                    >
                      <img
                        src={row.photo_data_url}
                        alt="Foto lampiran chat"
                        className="max-h-32 w-full object-cover"
                      />
                    </button>
                  )}
                  <p
                    className={cn(
                      "text-right text-[0.5625rem] font-bold tabular-nums",
                      mine ? "text-white/75" : "text-muted-foreground",
                    )}
                  >
                    {isPending
                      ? "mengirim…"
                      : `${toWibDateLabel(row.created_at)} ${toWibClockLabel(row.created_at)}`}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {photo && (
        <div className="relative mx-5 mb-3 inline-block">
          <img
            src={photo}
            alt="Pratinjau lampiran"
            className="h-16 w-16 rounded-lg border border-border object-cover"
          />
          <button
            type="button"
            onClick={() => setPhoto(null)}
            aria-label="Hapus lampiran"
            className="absolute -right-1.5 -top-1.5 rounded-full bg-destructive p-0.5 text-white"
          >
            <X className="size-3" />
          </button>
        </div>
      )}

      <div className="shrink-0 space-y-2 border-t border-[#E2E8F0] px-5 py-4">
        <p className="text-[0.6875rem] font-black text-[#0F172A]">Balas Cepat</p>
        <div className="flex flex-wrap gap-2">
          {quickReplies.map((reply) => (
            <button
              key={reply}
              type="button"
              disabled={sending || loading || !available}
              onClick={() => void submit(reply)}
              className="rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-[0.625rem] font-bold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
            >
              {reply}
            </button>
          ))}
        </div>
      </div>

      <div className="flex shrink-0 items-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4">
        <label aria-label="Lampirkan foto" title="Lampirkan foto" className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#E2E8F0] bg-white px-3 text-muted-foreground hover:text-foreground">
          <ImagePlus className="size-4" />
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => void onFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={1}
          placeholder="Tulis pesan…"
          className="max-h-24 min-h-10 min-w-0 flex-1 resize-none rounded-lg border border-[#E2E8F0] bg-white px-3 py-2.5 text-xs text-[#0F172A]"
        />
        <button
          type="button"
          disabled={sending || loading}
          onClick={() => void submit()}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--brand-primary)] px-3 text-xs font-black text-white hover:bg-[var(--brand-primary-hover)] disabled:opacity-60"
        >
          {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
          Kirim
        </button>
      </div>

      {zoomPhoto &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[10030] flex items-center justify-center bg-black/85 p-3"
            onClick={() => setZoomPhoto(null)}
            role="presentation"
          >
            <button
              type="button"
              aria-label="Tutup foto"
              onClick={() => setZoomPhoto(null)}
              className="absolute right-4 top-4 rounded-lg bg-white/10 p-2 text-white hover:bg-white/20"
            >
              <X className="size-5" />
            </button>
            <img
              src={zoomPhoto}
              alt="Foto lampiran diperbesar"
              className="max-h-[92dvh] max-w-full rounded-lg object-contain"
            />
          </div>,
          document.body,
        )}
    </section>
  );
}
