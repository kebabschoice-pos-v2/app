/**
 * Shared CORS helpers for all `/api/*` server endpoints so bundled Capacitor APKs
 * (`https://localhost`, `capacitor://localhost`) and web origins can call
 * `https://kebabschoice.vercel.app/api/*` with `Authorization: Bearer ...` headers.
 */

export const ALLOWED_API_ORIGINS = [
  "https://localhost",
  "capacitor://localhost",
  "http://localhost",
  "https://kebabschoice.vercel.app",
] as const;

export const ALLOWED_API_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
export const ALLOWED_API_HEADERS = "Content-Type, Authorization, X-Client-Info, apikey";

/**
 * Validates the incoming `Origin` header against our allowed origins whitelist
 * (plus local dev `http://localhost:<port>` / `http://127.0.0.1:<port>`).
 */
export function resolveAllowedCorsOrigin(originHeader: string | null | undefined): string | null {
  const origin = String(originHeader || "").trim();
  if (!origin) return null;

  if ((ALLOWED_API_ORIGINS as readonly string[]).includes(origin)) {
    return origin;
  }

  if (
    /^https?:\/\/localhost:\d+$/i.test(origin) ||
    /^https?:\/\/127\.0\.0\.1(:\d+)?$/i.test(origin)
  ) {
    return origin;
  }

  return null;
}

/**
 * Builds standard CORS response headers for a given `Request`.
 */
export function getApiCorsHeaders(request: Request): Record<string, string> {
  const matchedOrigin = resolveAllowedCorsOrigin(request.headers.get("origin"));
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": ALLOWED_API_METHODS,
    "Access-Control-Allow-Headers": ALLOWED_API_HEADERS,
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  if (matchedOrigin) {
    headers["Access-Control-Allow-Origin"] = matchedOrigin;
  }

  return headers;
}

/**
 * Handles `OPTIONS` CORS preflight requests with `204 No Content`.
 */
export function handleApiOptions(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: getApiCorsHeaders(request),
  });
}

/**
 * Attaches CORS headers onto an existing `Response` (including 4xx/5xx JSON responses).
 */
export function withApiCors(request: Request, response: Response): Response {
  const corsHeaders = getApiCorsHeaders(request);
  const merged = new Headers(response.headers);

  for (const [key, val] of Object.entries(corsHeaders)) {
    if (key === "Vary") {
      const existing = merged.get("Vary");
      if (!existing) {
        merged.set("Vary", val);
      } else if (!existing.toLowerCase().includes("origin")) {
        merged.set("Vary", `${existing}, Origin`);
      }
    } else {
      merged.set(key, val);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}

/**
 * Wraps a TanStack Start route handler so every returned `Response` automatically
 * includes CORS headers for APK/web origins.
 */
export function wrapApiHandler<TCtx extends { request: Request }>(
  handler: (ctx: TCtx) => Promise<Response> | Response,
): (ctx: TCtx) => Promise<Response> {
  return async (ctx: TCtx) => {
    if (ctx.request.method.toUpperCase() === "OPTIONS") {
      return handleApiOptions(ctx.request);
    }
    const res = await handler(ctx);
    return withApiCors(ctx.request, res);
  };
}
