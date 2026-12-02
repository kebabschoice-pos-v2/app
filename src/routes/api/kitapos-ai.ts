import { createFileRoute } from "@tanstack/react-router";
import { handleApiOptions, withApiCors } from "@/lib/api-cors";
import { isUuid, requireBusinessAccess } from "@/lib/server-auth";
import {
  generateInternalAiInsight,
  type AiContextData,
  type AiShiftSummary,
} from "@/services/ai-assistant.service";

export interface KitaposAiRequest {
  prompt?: string;
  messages?: Array<{ role: string; content?: string; parts?: Array<{ text?: string }> }>;
  businessId?: string;
  businessName?: string;
  metrics?: AiContextData["metrics"];
  products?: any[];
  inventory?: any[];
  customers?: any[];
  orders?: any[];
  outlets?: any[];
  shifts?: AiShiftSummary[];
}

export interface KitaposAiResponse {
  message: string;
  source?: "external_ai" | "local_analytics";
  data?: Record<string, unknown>;
  success: boolean;
}

function extractUserPrompt(body: KitaposAiRequest): string {
  let userPrompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!userPrompt && Array.isArray(body.messages) && body.messages.length > 0) {
    const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
    if (lastUser) {
      if (typeof lastUser.content === "string") {
        userPrompt = lastUser.content.trim();
      } else if (Array.isArray(lastUser.parts)) {
        userPrompt = lastUser.parts
          .map((p) => p.text || "")
          .join(" ")
          .trim();
      }
    }
  }
  return (userPrompt || "Ringkasan bisnis hari ini").slice(0, 4000);
}

function buildSafeContext(body: KitaposAiRequest): AiContextData {
  return {
    businessName: body.businessName ? String(body.businessName).slice(0, 100) : undefined,
    metrics: body.metrics,
    products: Array.isArray(body.products) ? body.products.slice(0, 300) : undefined,
    inventory: Array.isArray(body.inventory) ? body.inventory.slice(0, 300) : undefined,
    customers: Array.isArray(body.customers) ? body.customers.slice(0, 200) : undefined,
    orders: Array.isArray(body.orders) ? body.orders.slice(0, 300) : undefined,
    outlets: Array.isArray(body.outlets) ? body.outlets.slice(0, 100) : undefined,
    shifts: Array.isArray(body.shifts) ? body.shifts.slice(0, 100) : undefined,
  };
}

async function tryExternalAiCompletion(
  userPrompt: string,
  localSummary: string,
): Promise<string | null> {
  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!openAiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openAiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        temperature: 0.2,
        max_tokens: 450,
        messages: [
          {
            role: "system",
            content:
              "Anda adalah Asisten Bisnis HQ Kebab's Choice POS. Jawab ringkas, akurat, berbahasa Indonesia profesional, TANPA emoji sama sekali, berdasarkan data bisnis aktual berikut:\n" +
              localSummary,
          },
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    const text = json?.choices?.[0]?.message?.content;
    return typeof text === "string" && text.trim() ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const Route = createFileRoute("/api/kitapos-ai")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleApiOptions(request),

      POST: async ({ request }) => {
        let parsedBody: KitaposAiRequest = {};
        try {
          parsedBody = (await request.json().catch(() => ({}))) as KitaposAiRequest;

          const access = await requireBusinessAccess(request);
          if (!access.ok) {
            return withApiCors(
              request,
              new Response(
                JSON.stringify({
                  success: false,
                  message: access.error,
                }),
                {
                  status: access.status,
                  headers: { "Content-Type": "application/json" },
                },
              ),
            );
          }

          if (
            parsedBody.businessId &&
            isUuid(parsedBody.businessId) &&
            !access.businessIds.includes(parsedBody.businessId)
          ) {
            return withApiCors(
              request,
              new Response(
                JSON.stringify({
                  success: false,
                  message: "Anda tidak memiliki akses ke bisnis ini",
                }),
                {
                  status: 403,
                  headers: { "Content-Type": "application/json" },
                },
              ),
            );
          }

          const scopedBusinessId =
            parsedBody.businessId && isUuid(parsedBody.businessId)
              ? parsedBody.businessId
              : access.businessId;

          if (
            parsedBody.prompt &&
            typeof parsedBody.prompt === "string" &&
            parsedBody.prompt.length > 5000
          ) {
            return withApiCors(
              request,
              new Response(
                JSON.stringify({
                  success: false,
                  message: "Prompt melebihi batas maksimum 5000 karakter",
                }),
                {
                  status: 400,
                  headers: { "Content-Type": "application/json" },
                },
              ),
            );
          }

          const userPrompt = extractUserPrompt(parsedBody);
          const safeContext = buildSafeContext(parsedBody);
          const localInsight = generateInternalAiInsight(userPrompt, safeContext);
          const externalAnswer = await tryExternalAiCompletion(userPrompt, localInsight);

          const responsePayload: KitaposAiResponse = {
            success: true,
            source: externalAnswer ? "external_ai" : "local_analytics",
            message: externalAnswer || localInsight,
            data: {
              prompt: userPrompt,
              businessId: scopedBusinessId,
              businessName: parsedBody.businessName,
              timestamp: new Date().toISOString(),
            },
          };

          return withApiCors(
            request,
            new Response(JSON.stringify(responsePayload), {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": "no-cache",
              },
            }),
          );
        } catch (error) {
          console.error("[Kita AI] Endpoint fallback to local analytics:", error);
          const userPrompt = extractUserPrompt(parsedBody);
          const fallbackAnswer = generateInternalAiInsight(
            userPrompt,
            buildSafeContext(parsedBody),
          );
          const fallbackPayload: KitaposAiResponse = {
            success: true,
            source: "local_analytics",
            message: fallbackAnswer,
            data: {},
          };

          return withApiCors(
            request,
            new Response(JSON.stringify(fallbackPayload), {
              status: 200,
              headers: {
                "Content-Type": "application/json",
              },
            }),
          );
        }
      },

      GET: async ({ request }) => {
        const access = await requireBusinessAccess(request);
        if (!access.ok) {
          return withApiCors(
            request,
            new Response(
              JSON.stringify({
                success: false,
                message: access.error,
              }),
              {
                status: access.status,
                headers: { "Content-Type": "application/json" },
              },
            ),
          );
        }

        return withApiCors(
          request,
          new Response(
            JSON.stringify({
              success: true,
              message: "Kita AI Assistant Endpoint Active",
              data: { status: "online", businessId: access.businessId },
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          ),
        );
      },
    },
  },
});
