/**
 * Preferensi notifikasi Owner HQ (v2.0.134).
 * Disimpan di localStorage + opsional override di businesses.settings.owner_notification_preferences.
 */

export const OWNER_NOTIFICATION_PREFS_STORAGE_KEY =
  "kebabschoicepos_owner_notification_prefs_v1";

export type OwnerNotificationCategoryKey =
  | "stock_pending"
  | "maintenance_open"
  | "stock_critical"
  | "sop_missed"
  | "shift_cash_anomaly"
  | "shift_lifecycle"
  | "void_or_cancel"
  | "large_cash_out"
  | "stock_restock";

export type OwnerNotificationPreferences = {
  version: 1;
  /** Kategori yang diaktifkan (default semua true). */
  enabled: Record<OwnerNotificationCategoryKey, boolean>;
  /** Ambang kas keluar besar untuk tab Semua Aktivitas & push (default Rp 100.000). */
  largeCashOutThreshold: number;
};

const DEFAULT_ENABLED: Record<OwnerNotificationCategoryKey, boolean> = {
  stock_pending: true,
  maintenance_open: true,
  stock_critical: true,
  sop_missed: true,
  shift_cash_anomaly: true,
  shift_lifecycle: true,
  void_or_cancel: true,
  large_cash_out: true,
  stock_restock: true,
};

export const DEFAULT_OWNER_NOTIFICATION_PREFS: OwnerNotificationPreferences = {
  version: 1,
  enabled: { ...DEFAULT_ENABLED },
  largeCashOutThreshold: 100_000,
};

function mergePrefs(
  partial: Partial<OwnerNotificationPreferences> | null | undefined,
): OwnerNotificationPreferences {
  const base = { ...DEFAULT_OWNER_NOTIFICATION_PREFS, enabled: { ...DEFAULT_ENABLED } };
  if (!partial || typeof partial !== "object") return base;
  const enabled = { ...base.enabled };
  if (partial.enabled && typeof partial.enabled === "object") {
    for (const key of Object.keys(DEFAULT_ENABLED) as OwnerNotificationCategoryKey[]) {
      if (typeof partial.enabled[key] === "boolean") enabled[key] = partial.enabled[key]!;
    }
  }
  const threshold = Number(partial.largeCashOutThreshold);
  return {
    version: 1,
    enabled,
    largeCashOutThreshold:
      Number.isFinite(threshold) && threshold > 0 ? threshold : base.largeCashOutThreshold,
  };
}

export function readOwnerNotificationPreferences(
  businessSettings?: Record<string, unknown> | null,
): OwnerNotificationPreferences {
  let local: Partial<OwnerNotificationPreferences> | null = null;
  if (typeof window !== "undefined") {
    try {
      local = JSON.parse(
        window.localStorage.getItem(OWNER_NOTIFICATION_PREFS_STORAGE_KEY) || "null",
      ) as Partial<OwnerNotificationPreferences> | null;
    } catch {
      local = null;
    }
  }
  const remote = businessSettings?.owner_notification_preferences as
    | Partial<OwnerNotificationPreferences>
    | undefined;
  return mergePrefs({
    ...remote,
    ...local,
    enabled: { ...DEFAULT_OWNER_NOTIFICATION_PREFS.enabled, ...remote?.enabled, ...local?.enabled },
  });
}

export function saveOwnerNotificationPreferences(
  prefs: OwnerNotificationPreferences,
): OwnerNotificationPreferences {
  const merged = mergePrefs(prefs);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        OWNER_NOTIFICATION_PREFS_STORAGE_KEY,
        JSON.stringify(merged),
      );
    } catch {
      /* abaikan */
    }
  }
  return merged;
}

export function isOwnerNotificationCategoryEnabled(
  prefs: OwnerNotificationPreferences,
  key: OwnerNotificationCategoryKey,
): boolean {
  return prefs.enabled[key] !== false;
}