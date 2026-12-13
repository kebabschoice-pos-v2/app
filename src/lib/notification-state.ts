export const NOTIFICATION_SEEN_STORAGE_KEY = "kebabschoicepos_notifications_seen_v1";
export const NOTIFICATIONS_SEEN_UPDATED_EVENT = "notifications:seen-updated";

export type NotificationSeenState = {
  version: 1;
  last_seen_at: Record<string, number>;
};

export type NotificationSeenEntry = {
  id: string;
  latestServerTimestampMs: number | string | Date;
};

type NotificationStorage = Pick<Storage, "getItem" | "setItem">;

const EMPTY_STATE = (): NotificationSeenState => ({ version: 1, last_seen_at: {} });

function getStorage(storage?: NotificationStorage): NotificationStorage | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function notificationTimestampMs(value: number | string | Date | null | undefined): number {
  const timestamp = value instanceof Date ? value.getTime() : typeof value === "number" ? value : new Date(value || 0).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function createNotificationSeenId(feature: string, businessId: string, itemId: string): string {
  return `${feature}:${businessId}:${itemId}`;
}

export function readNotificationSeenState(storage?: NotificationStorage): NotificationSeenState {
  const target = getStorage(storage);
  if (!target) return EMPTY_STATE();
  try {
    const parsed = JSON.parse(target.getItem(NOTIFICATION_SEEN_STORAGE_KEY) || "null") as Partial<NotificationSeenState> | null;
    if (!parsed || typeof parsed !== "object" || !parsed.last_seen_at || typeof parsed.last_seen_at !== "object") {
      return EMPTY_STATE();
    }
    const lastSeenAt: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed.last_seen_at)) {
      const timestamp = notificationTimestampMs(value as number | string);
      if (timestamp > 0) lastSeenAt[id] = timestamp;
    }
    return { version: 1, last_seen_at: lastSeenAt };
  } catch {
    return EMPTY_STATE();
  }
}

export function getNotificationLastSeenAt(
  id: string,
  state: NotificationSeenState = readNotificationSeenState(),
): number {
  return notificationTimestampMs(state.last_seen_at[id]);
}

export function isNotificationUnread(
  id: string,
  latestServerTimestampMs: number | string | Date,
  state: NotificationSeenState = readNotificationSeenState(),
): boolean {
  const latest = notificationTimestampMs(latestServerTimestampMs);
  return latest > getNotificationLastSeenAt(id, state);
}

export function hasUnreadNotificationInGroup<T extends { feature: string }>(
  notices: readonly T[],
  features: readonly string[],
): boolean {
  const groupedFeatures = new Set(features);
  return notices.some((notice) => groupedFeatures.has(notice.feature));
}

export function markNotificationsSeen(
  entries: NotificationSeenEntry[],
  options: {
    storage?: NotificationStorage;
    now?: number;
    dispatch?: () => void;
  } = {},
): NotificationSeenState {
  const state = readNotificationSeenState(options.storage);
  const now = options.now ?? Date.now();
  for (const entry of entries) {
    const latestServerTimestampMs = notificationTimestampMs(entry.latestServerTimestampMs);
    state.last_seen_at[entry.id] = Math.max(
      state.last_seen_at[entry.id] || 0,
      now,
      latestServerTimestampMs,
    );
  }
  const target = getStorage(options.storage);
  try {
    target?.setItem(NOTIFICATION_SEEN_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Notifikasi tetap dapat dibaca untuk sesi saat ini meski penyimpanan diblokir.
  }
  if (options.dispatch) {
    options.dispatch();
  } else if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_SEEN_UPDATED_EVENT));
  }
  return state;
}

/** Initial polling establishes a baseline; only a later, newer server timestamp is a delta. */
export function hasNewNotificationDelta(
  previous: Record<string, number> | null,
  current: Record<string, number>,
): boolean {
  if (!previous) return false;
  return Object.entries(current).some(([id, timestamp]) => timestamp > (previous[id] || 0));
}

export function createNotificationSnapshot<T>(
  rows: T[],
  getId: (row: T) => string,
  getTimestamp: (row: T) => number | string | Date,
): Record<string, number> {
  return Object.fromEntries(rows.map((row) => [getId(row), notificationTimestampMs(getTimestamp(row))]));
}