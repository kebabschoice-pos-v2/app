/**
 * v2.0.134: Notifikasi lokal Android untuk jadwal SOP (offline, WIB).
 */
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import {
  parseSopRemindersConfig,
  type SopRemindersConfig,
  type SopReminderSlot,
} from "@/lib/sop-reminders";

const CHANNEL_ID = "kebabschoice_sop_local";
const CHANNEL_NAME = "Pengingat SOP Harian";

function sopNotificationId(outletId: string, slotId: string): number {
  let hash = 0;
  const key = `${outletId}:${slotId}`;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return 20_000 + (hash % 40_000);
}

function parseWibClock(time: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || "").trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function isSopLocalNotificationSupported(): boolean {
  try {
    return Boolean(Capacitor.isNativePlatform?.());
  } catch {
    return false;
  }
}

async function ensureSopChannel(): Promise<void> {
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: CHANNEL_NAME,
      description: "Jadwal SOP harian outlet (09:00, 12:00, 14:00, 21:50 WIB)",
      importance: 5,
      visibility: 1,
      vibration: true,
    });
  } catch {
    /* channel opsional di OS lama */
  }
}

function buildSchedules(
  outletId: string,
  config: SopRemindersConfig,
): Array<{
  id: number;
  title: string;
  body: string;
  schedule: { on: { hour: number; minute: number }; allowWhileIdle?: boolean };
}> {
  if (config.enabled === false) return [];
  const out: Array<{
    id: number;
    title: string;
    body: string;
    schedule: { on: { hour: number; minute: number }; allowWhileIdle?: boolean };
  }> = [];
  for (const slot of config.slots) {
    if (!slot.enabled) continue;
    const clock = parseWibClock(slot.time);
    if (!clock) continue;
    out.push({
      id: sopNotificationId(outletId, slot.id),
      title: slot.title || "Pengingat SOP",
      body: slot.message || "Saatnya menjalankan checklist SOP outlet.",
      schedule: { on: { hour: clock.hour, minute: clock.minute }, allowWhileIdle: true },
    });
  }
  return out;
}

/**
 * Jadwalkan ulang notifikasi lokal untuk satu outlet POS.
 * Membatalkan ID slot sebelumnya lalu menjadwalkan slot aktif dari config.
 */
export async function rescheduleSopLocalNotifications(input: {
  outletId: string;
  rawConfig: unknown;
}): Promise<void> {
  if (!isSopLocalNotificationSupported()) return;
  const config = parseSopRemindersConfig(input.rawConfig);
  const outletId = String(input.outletId || "").trim();
  if (!outletId) return;

  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== "granted") {
      const req = await LocalNotifications.requestPermissions();
      if (req.display !== "granted") return;
    }
  } catch {
    return;
  }

  await ensureSopChannel();

  const schedules = buildSchedules(outletId, config);
  const allIds = config.slots.map((s: SopReminderSlot) => sopNotificationId(outletId, s.id));

  try {
    if (allIds.length > 0) {
      await LocalNotifications.cancel({ notifications: allIds.map((id) => ({ id })) });
    }
  } catch {
    /* abaikan */
  }

  if (schedules.length === 0) return;

  try {
    await LocalNotifications.schedule({
      notifications: schedules.map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        channelId: CHANNEL_ID,
        schedule: { ...row.schedule, repeats: true },
        smallIcon: "ic_stat_icon_config_sample",
        largeIcon: "ic_launcher",
      })),
    });
  } catch (err) {
    console.warn("[sop-local] gagal menjadwalkan notifikasi:", err);
  }
}

export async function cancelSopLocalNotificationsForOutlet(outletId: string, slotIds: string[]): Promise<void> {
  if (!isSopLocalNotificationSupported()) return;
  const ids = slotIds.map((slotId) => sopNotificationId(outletId, slotId));
  if (ids.length === 0) return;
  try {
    await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
  } catch {
    /* abaikan */
  }
}