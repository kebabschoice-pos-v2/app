// ============================================================================
// Supabase Edge Function: send-push-notification
//
// Mengirim Push Notification Native Android (alay WhatsApp: status bar, nada
// sistem, getar, tetap muncul walau APK ditutup / layar terkunci) memakai
// FCM HTTP v1. Autentikasi service account memakai JWT RS256 yang ditandatangani
// Web Crypto — tanpa library berat (tanpa google-auth-library / firebase-admin).
//
// Secret yang dibutuhkan:
//   FIREBASE_SERVICE_ACCOUNT_JSON  (isi mentah service-account.json Firebase)
//   SUPABASE_SERVICE_ROLE_KEY      (otomatis tersedia di Edge Function)
//
// Deploy: supabase functions deploy send-push-notification
// Rollback aman: tanpa FIREBASE_SERVICE_ACCOUNT_JSON function mengembalikan 503
// sehingga frontend (fire-and-forget) tidak pernah gagal.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const FCM_OAUTH_URL = "https://oauth2.googleapis.com/token";
const CHANNEL_ID = "kebabschoice_alerts";
const TABLE = "device_push_tokens";

const ALLOWED_EVENTS = [
  "stock_request_created",
  "stock_request_updated",
  "waste_report_created",
  "waste_report_updated",
  "maintenance_ticket_created",
  "maintenance_ticket_updated",
  "maintenance_chat_message",
  "wa_order_created",
] as const;

type PushEvent = (typeof ALLOWED_EVENTS)[number];
type Portal = "pos" | "hq";

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

interface PushRequestBody {
  event: PushEvent;
  title?: string;
  body?: string;
  route?: string;
  portal?: Portal;
  business_id?: string | null;
  outlet_id?: string | null;
  entity_id?: string | null;
}

interface DeviceTokenRow {
  token: string;
  portal: Portal;
  outlet_id: string | null;
  business_id: string;
}

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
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
  const raw = atob(normalized);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function readServiceAccount(): ServiceAccount | null {
  const raw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON");
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as ServiceAccount;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** JWT RS256 untuk OAuth2 Google (access token FCM HTTP v1), berlaku 1 jam. */
async function createSignedJwt(account: ServiceAccount): Promise<string> {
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

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(account.private_key),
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

async function exchangeAccessToken(account: ServiceAccount): Promise<string> {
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

function normalizeRoute(route: unknown, portal: Portal): string {
  const raw = typeof route === "string" ? route.trim() : "";
  const fallback = portal === "hq" ? "/dashboard" : "/pos";
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  return raw.split("?")[0].split("#")[0] || fallback;
}

function isStaleTokenError(error: unknown): boolean {
  const code = JSON.stringify(error ?? {}).toUpperCase();
  return (
    code.includes("UNREGISTERED") ||
    code.includes("INVALID_ARGUMENT") ||
    code.includes("SENDER_ID_MISMATCH")
  );
}

/** Kirim satu token; kembalikan true bila token harus dibuang (usang). */
async function sendOne(
  projectId: string,
  accessToken: string,
  token: string,
  body: PushRequestBody,
  portal: Portal,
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
  console.warn(
    `[send-push-notification] FCM ${response.status} token=${token.slice(0, 6)}... stale=${stale}`,
  );
  return { stale, ok: false };
}

/**
 * Aturan tujuan per event (sama dengan `describePushTarget` di
 * src/lib/push-notification-payload.ts).
 *
 * Akun HQ tidak terikat satu cabang, jadi event menuju HQ menyasar SEMUA token
 * portal hq pada bisnis tersebut (outlet_id NULL). Event menuju POS menyasar
 * token portal pos dengan outlet_id cabang terkait saja.
 */
function resolveTargets(
  event: PushEvent,
  portal: Portal,
  outletId: string | null,
): { portal: Portal; outletId: string | null } {
  if (
    event === "stock_request_created" ||
    event === "waste_report_created" ||
    event === "maintenance_ticket_created"
  ) {
    return { portal: "hq", outletId: null };
  }
  if (event === "maintenance_chat_message") {
    return { portal, outletId: portal === "hq" ? null : outletId };
  }
  return { portal: "pos", outletId };
}

/**
 * Pastikan pemanggil memang anggota tenant tersebut.
 *
 * Akun tablet POS cabang tidak selalu punya baris `business_members`; mereka
 * hanya tercatat di public.outlets.settings (akun/email login cabang) atau di
 * staff_profiles.user_id — cermin dari public.user_has_tenant_access().
 */
async function callerBelongsToBusiness(
  admin: ReturnType<typeof createClient>,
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
    const candidates = [
      settings["outlet_login_email"],
      settings["outlet_login_account"],
    ]
      .map((value) => String(value ?? "").trim().toLowerCase())
      .filter(Boolean);
    return candidates.includes(wantedEmail);
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const account = readServiceAccount();
  if (!account) {
    // Edge Function belum dikonfigurasi — jangan gagalkan operasi utama POS/HQ.
    return jsonResponse({ skipped: true, reason: "FIREBASE_SERVICE_ACCOUNT_JSON belum diisi" }, 503);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse({ error: "Konfigurasi Supabase tidak lengkap" }, 500);
  }

  // 1) Verifikasi JWT pemanggil (user authenticated di Supabase).
  const authHeader = req.headers.get("Authorization") || "";
  const callerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!callerToken) return jsonResponse({ error: "Unauthorized" }, 401);

  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${callerToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: callerData, error: callerError } = await authClient.auth.getUser();
  if (callerError || !callerData?.user?.id) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body: PushRequestBody;
  try {
    body = (await req.json()) as PushRequestBody;
  } catch {
    return jsonResponse({ error: "Body JSON tidak valid" }, 400);
  }
  if (!body || !ALLOWED_EVENTS.includes(body.event)) {
    return jsonResponse({ error: "event tidak dikenal" }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 2) Tentukan tenant (business_id) pemanggil lalu saring target token.
  //    Frontend mengirim business_id sesi aktif; nilainya diverifikasi lewat
  //    keanggotaan tenant agar satu bisnis tidak bisa menyasar bisnis lain.
  const requestedBusinessId =
    typeof body.business_id === "string" && body.business_id.trim().length >= 32
      ? body.business_id.trim()
      : null;

  let businessId: string | undefined = requestedBusinessId || undefined;
  if (businessId) {
    const allowed = await callerBelongsToBusiness(
      admin,
      callerData.user.id,
      callerData.user.email,
      businessId,
    );
    if (!allowed) return jsonResponse({ error: "Tidak punya akses ke bisnis ini" }, 403);
  } else {
    const { data: membership } = await admin
      .from("business_members")
      .select("business_id")
      .eq("user_id", callerData.user.id)
      .limit(1)
      .maybeSingle();
    businessId = (membership?.business_id as string | undefined) || undefined;
    if (!businessId) {
      const { data: owned } = await admin
        .from("businesses")
        .select("id")
        .eq("owner_id", callerData.user.id)
        .limit(1)
        .maybeSingle();
      businessId = (owned?.id as string | undefined) || undefined;
    }
  }
  if (!businessId) {
    return jsonResponse({ error: "Tenant tidak ditemukan untuk pemanggil" }, 403);
  }

  const portal: Portal = body.portal === "hq" ? "hq" : "pos";
  const target = resolveTargets(body.event, portal, body.outlet_id || null);

  let query = admin
    .from(TABLE)
    .select("token, portal, outlet_id, business_id")
    .eq("business_id", businessId)
    .eq("portal", target.portal);

  // Akun HQ tidak terikat satu cabang: sasaran HQ cukup difilter business+portal.
  if (target.outletId && target.portal === "pos") {
    query = query.eq("outlet_id", target.outletId);
  }

  const { data: rows, error: rowsError } = await query;
  if (rowsError) {
    return jsonResponse({ error: rowsError.message }, 500);
  }

  const devices = ((rows || []) as DeviceTokenRow[]).filter((row) =>
    Boolean((row.token || "").trim()),
  );
  if (devices.length === 0) {
    return jsonResponse({ sent: 0, stale: 0, reason: "Tidak ada perangkat terdaftar" });
  }

  // 3) Kirim ke FCM HTTP v1.
  let accessToken: string;
  try {
    accessToken = await exchangeAccessToken(account);
  } catch (err) {
    console.error("[send-push-notification] OAuth FCM:", err);
    return jsonResponse({ error: "Gagal mengambil access token FCM" }, 502);
  }

  const staleTokens: string[] = [];
  let sent = 0;
  let failed = 0;

  await Promise.all(
    devices.map(async (device) => {
      try {
        const result = await sendOne(
          account.project_id,
          accessToken,
          device.token.trim(),
          body,
          device.portal,
        );
        if (result.ok) sent += 1;
        else {
          failed += 1;
          if (result.stale) staleTokens.push(device.token.trim());
        }
      } catch (err) {
        failed += 1;
        console.warn("[send-push-notification] kirim gagal:", err);
      }
    }),
  );

  // 4) Bersihkan token usang (UNREGISTERED / INVALID_ARGUMENT).
  if (staleTokens.length > 0) {
    const { error: cleanupError } = await admin
      .from(TABLE)
      .delete()
      .eq("business_id", businessId)
      .in("token", staleTokens);
    if (cleanupError) {
      console.warn("[send-push-notification] gagal menghapus token usang:", cleanupError.message);
    }
  }

  return jsonResponse({
    sent,
    failed,
    stale: staleTokens.length,
    portal: target.portal,
    outlet_id: target.outletId,
  });
});
