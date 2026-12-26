import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { authenticateRequest } from "@/lib/server-auth";
import {
  PUSH_NOTIFICATION_EVENTS,
  type PushNotificationEvent,
  type PushNotificationInvokeBody,
} from "@/lib/push-notification-payload";
import { callerBelongsToBusiness, sendPushNotificationForTenant } from "@/lib/server/fcm-push.server";

const ALLOWED = new Set<string>(PUSH_NOTIFICATION_EVENTS);

function parseBody(raw: unknown): PushNotificationInvokeBody | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  const event = String(body.event || "");
  if (!ALLOWED.has(event)) return null;
  return {
    event: event as PushNotificationEvent,
    title: typeof body.title === "string" ? body.title : "",
    body: typeof body.body === "string" ? body.body : "",
    route: typeof body.route === "string" ? body.route : "/dashboard",
    portal: body.portal === "hq" ? "hq" : "pos",
    business_id:
      typeof body.business_id === "string" && body.business_id.trim().length >= 32
        ? body.business_id.trim()
        : null,
    outlet_id: typeof body.outlet_id === "string" ? body.outlet_id : null,
    entity_id: typeof body.entity_id === "string" ? body.entity_id : null,
  };
}

export const Route = createFileRoute("/api/push-send")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          return Response.json({ error: auth.error }, { status: auth.status });
        }

        let json: unknown;
        try {
          json = await request.json();
        } catch {
          return Response.json({ error: "JSON tidak valid" }, { status: 400 });
        }

        const body = parseBody(json);
        if (!body) {
          return Response.json({ error: "Payload push tidak valid" }, { status: 400 });
        }

        if (!body.business_id) {
          return Response.json({ error: "business_id wajib" }, { status: 400 });
        }

        const allowed = await callerBelongsToBusiness(
          supabaseAdmin,
          auth.user.id,
          auth.user.email,
          body.business_id,
        );
        if (!allowed) {
          return Response.json({ error: "Tidak punya akses ke bisnis ini" }, { status: 403 });
        }

        const result = await sendPushNotificationForTenant({
          admin: supabaseAdmin,
          businessId: body.business_id,
          body,
        });

        if (!result.ok) {
          return Response.json({ error: result.error }, { status: result.status });
        }
        if ("skipped" in result && result.skipped) {
          return Response.json({ ok: true, skipped: result.reason });
        }
        return Response.json({
          ok: true,
          sent: result.sent,
          failed: result.failed,
          stale: result.stale,
        });
      },
    },
  },
});