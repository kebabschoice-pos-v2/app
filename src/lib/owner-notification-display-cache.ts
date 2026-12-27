import type {
  BuildOwnerNotificationsInput,
  OwnerNotificationCenterSnapshot,
} from "@/lib/owner-notifications";

export type OwnerNotificationFeedCache = Omit<
  BuildOwnerNotificationsInput,
  "prefs" | "readActivityKeys" | "nowMs"
>;

export const EMPTY_OWNER_NOTIFICATION_CENTER: OwnerNotificationCenterSnapshot = {
  actionItems: [],
  activityItems: [],
  actionBadgeCount: 0,
  unreadActivityCount: 0,
};

type CachedDisplay = {
  center: OwnerNotificationCenterSnapshot;
  feed: OwnerNotificationFeedCache | null;
  ready: boolean;
};

/** Survives route changes — badge lonceng tidak reset saat komponen un-mount. */
const displayByBusiness = new Map<string, CachedDisplay>();

export function getOwnerNotificationDisplayCache(
  businessId: string,
): CachedDisplay | undefined {
  if (!businessId) return undefined;
  return displayByBusiness.get(businessId);
}

export function getCachedOwnerNotificationCenter(
  businessId: string,
): OwnerNotificationCenterSnapshot {
  return (
    displayByBusiness.get(businessId)?.center ?? EMPTY_OWNER_NOTIFICATION_CENTER
  );
}

export function setOwnerNotificationDisplayCache(
  businessId: string,
  partial: Partial<CachedDisplay>,
): void {
  if (!businessId) return;
  const prev = displayByBusiness.get(businessId) ?? {
    center: EMPTY_OWNER_NOTIFICATION_CENTER,
    feed: null,
    ready: false,
  };
  displayByBusiness.set(businessId, { ...prev, ...partial });
}

/** Logout atau ganti bisnis — bersihkan entri lama. */
export function clearOwnerNotificationDisplayCache(businessId?: string): void {
  if (businessId) {
    displayByBusiness.delete(businessId);
    return;
  }
  displayByBusiness.clear();
}