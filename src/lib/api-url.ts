import { Capacitor } from "@capacitor/core";

export const DEFAULT_API_BASE_URL = "https://kebabschoice.vercel.app";

/**
 * Detects whether the app is running inside a bundled Capacitor native WebView
 * (e.g. Android APK served from `https://localhost` or `capacitor://localhost`).
 */
export function isNativeApiRuntime(): boolean {
  try {
    if (typeof Capacitor?.isNativePlatform === "function" && Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // ignore in non-browser / test runtimes
  }

  if (typeof window !== "undefined") {
    try {
      const winCap = (window as any).Capacitor;
      if (typeof winCap?.isNativePlatform === "function" && winCap.isNativePlatform()) {
        return true;
      }
    } catch {}

    const origin = String(window.location?.origin || "")
      .trim()
      .toLowerCase();
    const protocol = String(window.location?.protocol || "")
      .trim()
      .toLowerCase();
    if (
      origin === "https://localhost" ||
      origin === "capacitor://localhost" ||
      protocol === "capacitor:" ||
      protocol === "file:"
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Returns the configured remote API base URL (defaults to `https://kebabschoice.vercel.app`,
 * overridable via `VITE_API_BASE_URL`).
 */
export function getApiBaseUrl(): string {
  let rawBase = "";
  try {
    rawBase = String((import.meta as any)?.env?.VITE_API_BASE_URL || "").trim();
  } catch {}

  if (!rawBase && typeof process !== "undefined") {
    rawBase = String(process.env?.VITE_API_BASE_URL || "").trim();
  }

  const chosen = rawBase || DEFAULT_API_BASE_URL;
  return chosen.replace(/\/+$/, "");
}

/**
 * Resolves an `/api/...` path:
 * - Web normal (`!isNativeApiRuntime()`): keeps relative path `/api/...`
 * - Native APK (`Capacitor.isNativePlatform()` or `https://localhost`): prefixes `https://kebabschoice.vercel.app` (or `VITE_API_BASE_URL`)
 */
export function resolveApiUrl(path: string): string {
  const raw = String(path || "").trim();
  if (!raw) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;

  const normalizedPath = raw.startsWith("/") ? raw : `/${raw}`;
  if (!isNativeApiRuntime()) {
    return normalizedPath;
  }

  return `${getApiBaseUrl()}${normalizedPath}`;
}

/**
 * Checks whether a `fetch` Response carries a JSON `Content-Type` header.
 */
export function isJsonResponse(res: Response | null | undefined): boolean {
  if (!res) return false;
  const contentType = String(res.headers?.get?.("content-type") || "").toLowerCase();
  return contentType.includes("application/json");
}

/**
 * Safely parses JSON from an `/api/*` Response, validating `content-type` and guarding
 * against HTML fallback payloads (`<!DOCTYPE html>...`) so users never see raw SyntaxError.
 */
export async function parseApiJson<T = any>(
  res: Response,
  fallbackErrorMessage?: string,
): Promise<T> {
  const hasJsonHeader = isJsonResponse(res);
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!hasJsonHeader || trimmed.startsWith("<")) {
    throw new Error(
      fallbackErrorMessage ||
        `Layanan server tidak mengembalikan respons JSON valid (HTTP ${res.status}). Periksa koneksi internet perangkat.`,
    );
  }

  if (!trimmed) {
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      fallbackErrorMessage ||
        `Respons server tidak dapat dibaca sebagai JSON (HTTP ${res.status}).`,
    );
  }
}

/**
 * Non-throwing JSON reader for API calls that gracefully fall back to direct Supabase queries.
 * Returns `null` if the response is HTML, non-JSON, or malformed.
 */
export async function tryParseApiJson<T = any>(res: Response): Promise<T | null> {
  try {
    if (!isJsonResponse(res)) return null;
    const rawText = await res.text();
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.startsWith("<")) return null;
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

/**
 * Convenience wrapper around `fetch(resolveApiUrl(path), init)`.
 */
export function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(resolveApiUrl(path), init);
}
