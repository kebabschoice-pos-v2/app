import { supabase } from "@/integrations/supabase/client";
import { isLikelyNetworkError } from "@/lib/network-errors";
import { queueOfflineLoginActivity } from "@/services/offline-sync-operations";

const BUFFER_KEY = "kebabschoicepos_login_activity_buffer";

export type LoginActivityRecord = {
  id: string;
  business_id: string;
  outlet_id: string | null;
  user_id: string | null;
  email: string | null;
  role_label: string | null;
  device_label: string | null;
  location_label: string | null;
  event_type: "login" | "logout";
  created_at: string;
  client_event_id?: string | null;
};

export function parseUserAgentDevice(): string {
  if (typeof window === "undefined") return "Browser Web";
  const ua = navigator.userAgent;
  let os = "Windows";
  if (ua.includes("Android")) os = "Android";
  else if (ua.includes("iPhone")) os = "iPhone (iOS)";
  else if (ua.includes("iPad")) os = "iPad (iPadOS)";
  else if (ua.includes("Mac OS X")) os = "macOS";
  else if (ua.includes("Linux")) os = "Linux";

  let browser = "Web Browser";
  if (ua.includes("Edg/")) browser = "Microsoft Edge";
  else if (ua.includes("Chrome/") && !ua.includes("Edg/")) browser = "Google Chrome";
  else if (ua.includes("Safari/") && !ua.includes("Chrome/")) browser = "Safari";
  else if (ua.includes("Firefox/")) browser = "Mozilla Firefox";

  const isTablet = /iPad|tablet|(android(?!.*mobile))/i.test(ua);
  const isMobile = /mobile|iphone|ipod|android/i.test(ua) && !isTablet;
  const category = isTablet ? "Tablet" : isMobile ? "Mobile" : "Desktop";
  return `${browser} on ${os} (${category})`;
}

function readBuffer(): LoginActivityRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(BUFFER_KEY);
    return raw ? (JSON.parse(raw) as LoginActivityRecord[]) : [];
  } catch {
    return [];
  }
}

function writeBuffer(rows: LoginActivityRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(BUFFER_KEY, JSON.stringify(rows.slice(0, 40)));
  } catch {}
}

export async function recordLoginActivity(input: {
  businessId: string;
  outletId?: string | null;
  userId?: string | null;
  email?: string | null;
  roleLabel?: string | null;
  locationLabel?: string | null;
  eventType?: "login" | "logout";
}): Promise<void> {
  const clientEventId = `login_${input.userId || "anon"}_${Date.now()}`;
  const payload = {
    business_id: input.businessId,
    outlet_id: input.outletId || null,
    user_id: input.userId || null,
    email: input.email || null,
    role_label: input.roleLabel || null,
    device_label: parseUserAgentDevice(),
    location_label: input.locationLabel || null,
    event_type: input.eventType || "login",
    client_event_id: clientEventId,
    created_at: new Date().toISOString(),
  };

  const bufferRow: LoginActivityRecord = {
    id: clientEventId,
    ...payload,
  };
  writeBuffer([bufferRow, ...readBuffer()]);

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    await queueOfflineLoginActivity({
      idempotency_key: clientEventId,
      business_id: input.businessId,
      payload,
    });
    return;
  }

  try {
    const { error } = await (supabase.from("pos_login_activity" as any) as any).insert(payload);
    if (error) {
      if (isLikelyNetworkError(error)) {
        await queueOfflineLoginActivity({
          idempotency_key: clientEventId,
          business_id: input.businessId,
          payload,
        });
        return;
      }
      console.warn("[login-activity] insert gagal:", error.message);
    }
  } catch (err: any) {
    if (isLikelyNetworkError(err)) {
      await queueOfflineLoginActivity({
        idempotency_key: clientEventId,
        business_id: input.businessId,
        payload,
      });
    }
  }
}

export async function listLoginActivityForBusiness(input: {
  businessId: string;
  outletId?: string | null;
  limit?: number;
}): Promise<LoginActivityRecord[]> {
  const limit = input.limit ?? 60;
  try {
    let query = (supabase.from("pos_login_activity" as any) as any)
      .select("*")
      .eq("business_id", input.businessId);
    if (input.outletId) query = query.eq("outlet_id", input.outletId);
    const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
    if (!error && data?.length) {
      return (data as LoginActivityRecord[]).map((row) => ({
        ...row,
        id: String(row.id || row.client_event_id || ""),
      }));
    }
  } catch {
    /* table missing / offline */
  }
  return readBuffer().filter((r) => r.business_id === input.businessId);
}
