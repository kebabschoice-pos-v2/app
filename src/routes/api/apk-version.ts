import { createFileRoute } from "@tanstack/react-router";
import { handleApiOptions, wrapApiHandler } from "@/lib/api-cors";

const GITHUB_APK_VERSION_ASSET =
  "https://github.com/kebabschoice-pos-v2/app/releases/latest/download/apk-version.json";
const GITHUB_RELEASES_API =
  "https://api.github.com/repos/kebabschoice-pos-v2/app/releases/latest";
export const DEFAULT_LATEST_APK_DOWNLOAD_URL =
  "https://github.com/kebabschoice-pos-v2/app/releases/latest/download/KebabsChoicePOS.apk";

export interface ApkVersionPayload {
  versionName: string;
  versionCode: number;
  tagName: string;
  apkUrl: string;
  publishedAt: string;
  releaseNotes?: string;
  source?: string;
}

const CACHE_CONTROL = "public, s-maxage=120, stale-while-revalidate=300";

/**
 * `releaseNotes` di `apk-version.json` ditulis workflow sebagai array poin
 * (`["Fix A", "Fix B"]`), sedangkan body rilis GitHub berupa teks markdown.
 * Normalisasi ke satu string berbutir agar klien bisa mem-parse menjadi daftar.
 */
function normalizeReleaseNotes(raw: unknown): string {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item ?? "").trim())
      .filter(Boolean)
      .map((item) => `- ${item}`)
      .join("\n")
      .trim();
  }
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    return normalizeReleaseNotes(obj.releaseNotes ?? obj.release_notes ?? obj.changelog ?? obj.notes);
  }
  return String(raw ?? "").trim();
}

function normalizeApkVersionPayload(
  raw: Record<string, unknown> | null | undefined,
  source: string,
): ApkVersionPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const versionName = String(raw.versionName || "").trim();
  const tagName = String(raw.tagName || raw.tag_name || "").trim();
  const versionCode = Math.max(0, Math.round(Number(raw.versionCode ?? raw.version_code) || 0));
  const apkUrl = String(raw.apkUrl || raw.apk_url || "").trim() || DEFAULT_LATEST_APK_DOWNLOAD_URL;
  const publishedAt = String(raw.publishedAt || raw.published_at || "").trim();
  const releaseNotes = normalizeReleaseNotes(
    raw.releaseNotes || raw.release_notes || raw.changelog || raw.notes,
  );
  const resolvedVersion = versionName || tagName.replace(/^apk-v/i, "") || "";
  if (!resolvedVersion && !tagName) return null;

  return {
    versionName: resolvedVersion || tagName,
    versionCode: versionCode > 0 ? versionCode : 1,
    tagName: tagName || (resolvedVersion ? `apk-v${resolvedVersion}` : ""),
    apkUrl,
    publishedAt,
    ...(releaseNotes ? { releaseNotes } : {}),
    source,
  };
}

async function loadFromGithubAsset(): Promise<ApkVersionPayload | null> {
  try {
    const res = await fetch(GITHUB_APK_VERSION_ASSET, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    return normalizeApkVersionPayload(json, "github_release_asset");
  } catch {
    return null;
  }
}

async function loadFromGithubApi(): Promise<ApkVersionPayload | null> {
  try {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "KebabsChoicePOS-apk-version-proxy",
    };
    const token = String(process.env.GITHUB_TOKEN || "").trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(GITHUB_RELEASES_API, {
      method: "GET",
      headers,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    if (json.draft) return null;

    const tagName = String(json.tag_name || "").trim();
    const publishedAt = String(json.published_at || "").trim();
    const assets = Array.isArray(json.assets) ? json.assets : [];
    const apkAsset =
      assets.find(
        (a) =>
          String((a as any)?.name || "").toLowerCase() === "kebabschoicepos.apk" &&
          typeof (a as any)?.browser_download_url === "string",
      ) ||
      assets.find(
        (a) =>
          String((a as any)?.name || "")
            .toLowerCase()
            .endsWith(".apk") && typeof (a as any)?.browser_download_url === "string",
      );

    const apkUrl = String((apkAsset as any)?.browser_download_url || DEFAULT_LATEST_APK_DOWNLOAD_URL);
    const versionName = tagName.replace(/^apk-v/i, "").trim() || String(json.name || "").trim();

    return normalizeApkVersionPayload(
      {
        versionName,
        versionCode: 0,
        tagName,
        apkUrl,
        publishedAt,
        releaseNotes: String(json.body || "").trim(),
      },
      "github_api",
    );
  } catch {
    return null;
  }
}

async function loadFromWebVersionFallback(): Promise<ApkVersionPayload | null> {
  try {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const webVersionPath = path.join(process.cwd(), "public", "web-version.json");
    if (!fs.existsSync(webVersionPath)) return null;
    const raw = JSON.parse(fs.readFileSync(webVersionPath, "utf8")) as Record<string, unknown>;
    const builtAt = String(raw.builtAt || "").trim();
    if (!builtAt) return null;
    return normalizeApkVersionPayload(
      {
        versionName: "0.0.0",
        versionCode: 1,
        tagName: "web-fallback",
        apkUrl: DEFAULT_LATEST_APK_DOWNLOAD_URL,
        publishedAt: builtAt,
      },
      "web_version_fallback",
    );
  } catch {
    return null;
  }
}

async function resolveApkVersionPayload(): Promise<ApkVersionPayload | null> {
  const fromAsset = await loadFromGithubAsset();
  if (fromAsset) return fromAsset;
  const fromApi = await loadFromGithubApi();
  if (fromApi) return fromApi;
  return loadFromWebVersionFallback();
}

export const Route = createFileRoute("/api/apk-version")({
  server: {
    handlers: {
      GET: wrapApiHandler(async ({ request }) => {
        const payload = await resolveApkVersionPayload();
        if (!payload) {
          return Response.json(
            { error: "Informasi versi APK belum tersedia" },
            {
              status: 503,
              headers: { "Cache-Control": "public, s-maxage=30" },
            },
          );
        }

        return Response.json(payload, {
          headers: {
            "Cache-Control": CACHE_CONTROL,
          },
        });
      }),
      OPTIONS: ({ request }) => handleApiOptions(request),
    },
  },
});
