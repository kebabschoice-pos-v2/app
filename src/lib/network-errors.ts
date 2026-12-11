/** Connectivity failures safe to queue for offline sync (not RLS/schema rejects). */
export function isLikelyNetworkError(
  err: { message?: string; code?: string } | null | undefined,
): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("fetch failed") ||
    msg.includes("timeout")
  );
}

export function isShiftClientId(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("shift-");
}
