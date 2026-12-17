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
  const timestamp =
    value instanceof Date
      ? value.getTime()
      : typeof value === "number"
        ? value
        : typeof value === "string"
          ? Date.parse(value)
          : 0;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function createNotificationScopeId(
  businessId: string,
  outletId: string | null | undefined,
  userId: string | null | undefined,
): string {
  const outletScope = outletId?.trim() || "all";
  const userScope = userId?.trim().toLowerCase() || "unknown";
  return `${businessId}:${outletScope}:${userScope}`;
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
  let changed = false;
  for (const entry of entries) {
    const latestServerTimestampMs = notificationTimestampMs(entry.latestServerTimestampMs);
    const previous = state.last_seen_at[entry.id] || 0;
    if (latestServerTimestampMs <= previous) continue;
    const next = Math.max(previous, now, latestServerTimestampMs);
    if (next > previous) {
      state.last_seen_at[entry.id] = next;
      changed = true;
    }
  }
  if (!changed) return state;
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