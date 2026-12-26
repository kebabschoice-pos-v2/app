/**
 * FCM HTTP v1 (JWT RS256 via Web Crypto) — dipakai route Vercel `/api/push-send`.
 * Tanpa firebase-admin / google-auth-library.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  describePushTarget,
  type PushNotificationEvent,
  type PushNotificationInvokeBody,
  type PushNotificationPortal,
} from "@/lib/push-notification-payload";

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const FCM_OAUTH_URL = "https://oauth2.googleapis.com/token";
const CHANNEL_ID = "kebabschoice_alerts";
export const DEVICE_PUSH_TOKENS_TABLE = "device_push_tokens";

export type FcmServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

function base64UrlEncode(bytes: Uint8Array): string {
  const binary = Buffer.from(bytes).toString("base64");
  return binary.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeText(text: string): string {
  return base64UrlEncode(new TextEncoder().encode(text));
}

function pemToPkcs8(pem: string): Uint8Array {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s+/g, "");
  return new Uint8Array(Buffer.from(normalized, "base64"));
}

export function readFirebaseServiceAccountFromEnv(): FcmServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !String(raw).trim()) return null;
  try {
    const parsed = JSON.parse(raw) as FcmServiceAccount;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function createSignedJwt(account: FcmServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: account.client_email,
    scope: FCM_SCOPE,
    aud: FCM_OAUTH_URL,
    iat: now,
    exp: now + 3600,
  };
  const unsigned = `${base64UrlEncodeText(JSON.stringify(header))}.${base64UrlEncodeText(
    JSON.stringify(claims),
  )}`;
  const pkcs8Der = pemToPkcs8(account.private_key);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8Der.buffer.slice(pkcs8Der.byteOffset, pkcs8Der.byteOffset + pkcs8Der.byteLength) as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function exchangeFcmAccessToken(account: FcmServiceAccount): Promise<string> {
  const assertion = await createSignedJwt(account);
  const response = await fetch(FCM_OAUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OAuth FCM gagal (${response.status}): ${detail.slice(0, 300)}`);
  }
  const payload = (await response.json()) as { access_token?: string };
  if (!payload.access_token) throw new Error("OAuth FCM tidak mengembalikan access_token");
  return payload.access_token;
}

function normalizeRoute(route: unknown, portal: PushNotificationPortal): string {
  const raw = typeof route === "string" ? route.trim() : "";
  const fallback = portal === "hq" ? "/dashboard" : "/pos";
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  const pathOnly = raw.split("?")[0] ?? raw;
  return (pathOnly.split("#")[0] ?? pathOnly) || fallback;
}

function isStaleTokenError(error: unknown): boolean {
  const code = JSON.stringify(error ?? {}).toUpperCase();
  return (
    code.includes("UNREGISTERED") ||
    code.includes("INVALID_ARGUMENT") ||
    code.includes("SENDER_ID_MISMATCH")
  );
}

async function sendOneFcm(
  projectId: string,
  accessToken: string,
  token: string,
  body: PushNotificationInvokeBody,
  portal: PushNotificationPortal,
): Promise<{ stale: boolean; ok: boolean }> {
  const route = normalizeRoute(body.route, portal);
  const message = {
    message: {
      token,
      notification: {
        title: (body.title || "").trim() || "KebabsChoice",
        body: (body.body || "").trim(),
      },
      android: {
        priority: "HIGH",
        notification: {
          channel_id: CHANNEL_ID,
          sound: "default",
          default_vibrate_timings: true,
          visibility: "PUBLIC",
        },
      },
      data: {
        event: String(body.event),
        route,
        portal,
        outlet_id: body.outlet_id || "",
        entity_id: body.entity_id || "",
      },
    },
  };

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
    },
  );

  if (response.ok) return { stale: false, ok: true };
  const detail = await response.text();
  const stale = response.status === 404 || isStaleTokenError(detail);
  return { stale, ok: false };
}

/** Cermin RPC `user_has_tenant_access` — outlet login email / staff / member. */
export async function callerBelongsToBusiness(
  admin: SupabaseClient,
  userId: string,
  email: string | null | undefined,
  businessId: string,
): Promise<boolean> {
  const { data: owned } = await admin
    .from("businesses")
    .select("id")
    .eq("id", businessId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (owned?.id) return true;

  const { data: member } = await admin
    .from("business_members")
    .select("business_id")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .maybeSingle();
  if (member?.business_id) return true;

  const { data: staff } = await admin
    .from("staff_profiles")
    .select("user_id")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .maybeSingle();
  if (staff?.user_id) return true;

  const wantedEmail = String(email || "").trim().toLowerCase();
  if (!wantedEmail) return false;
  const { data: outlets } = await admin
    .from("outlets")
    .select("id, settings")
    .eq("business_id", businessId)
    .limit(200);
  return (outlets || []).some((outlet) => {
    const settings = (outlet.settings || {}) as Record<string, unknown>;
    const candidates = [settings["outlet_login_email"], settings["outlet_login_account"]]
      .map((value) => String(value ?? "").trim().toLowerCase())
      .filter(Boolean);
    return candidates.includes(wantedEmail);
  });
}

export type SendPushNotificationResult =
  | { ok: true; sent: number; failed: number; stale: number; skipped?: false }
  | { ok: true; skipped: true; reason: string }
  | { ok: false; error: string; status: number };

export async function sendPushNotificationForTenant(input: {
  admin: SupabaseClient;
  businessId: string;
  body: PushNotificationInvokeBody;
  serviceAccount?: FcmServiceAccount | null;
}): Promise<SendPushNotificationResult> {
  const account = input.serviceAccount ?? readFirebaseServiceAccountFromEnv();
  if (!account) {
    return { ok: true, skipped: true, reason: "push_not_configured" };
  }

  const portal: PushNotificationPortal = input.body.portal === "hq" ? "hq" : "pos";
  const target = describePushTarget(
    input.body.event as PushNotificationEvent,
    portal,
    input.body.outlet_id || null,
  );

  let query = input.admin
    .from(DEVICE_PUSH_TOKENS_TABLE)
    .select("token, portal, outlet_id, business_id")
    .eq("business_id", input.businessId)
    .eq("portal", target.portal);

  if (target.outletId && target.portal === "pos") {
    query = query.eq("outlet_id", target.outletId);
  }

  const { data: rows, error: rowsError } = await query;
  if (rowsError) {
    return { ok: false, error: rowsError.message, status: 500 };
  }

  const devices = (rows || []).filter((row) => Boolean(String(row.token || "").trim()));
  if (devices.length === 0) {
    return { ok: true, sent: 0, failed: 0, stale: 0 };
  }

  let accessToken: string;
  try {
    accessToken = await exchangeFcmAccessToken(account);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Gagal OAuth FCM",
      status: 502,
    };
  }

  const staleTokens: string[] = [];
  let sent = 0;
  let failed = 0;

  await Promise.all(
    devices.map(async (device) => {
      try {
        const result = await sendOneFcm(
          account.project_id,
          accessToken,
          String(device.token).trim(),
          input.body,
          device.portal === "hq" ? "hq" : "pos",
        );
        if (result.ok) sent += 1;
        else {
          failed += 1;
          if (result.stale) staleTokens.push(String(device.token).trim());
        }
      } catch {
        failed += 1;
      }
    }),
  );

  if (staleTokens.length > 0) {
    await input.admin
      .from(DEVICE_PUSH_TOKENS_TABLE)
      .delete()
      .eq("business_id", input.businessId)
      .in("token", staleTokens);
  }

  return { ok: true, sent, failed, stale: staleTokens.length };
}