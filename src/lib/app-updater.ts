import { registerPlugin } from "@capacitor/core";
import { resolveApiUrl } from "./api-url.ts";

interface NativeVersionBridge {
  getAppVersion?():
    | Promise<{ versionName?: string; versionCode?: number }>
    | { versionName?: string; versionCode?: number };
  openDownloadUrl?(options: { url: string }): Promise<{ opened?: boolean }> | { opened?: boolean };
}

export interface ApkDownloadProgressEvent {
  percent?: number;
  downloadedBytes?: number;
  totalBytes?: number;
}

interface NativePluginListenerHandle {
  remove: () => Promise<void> | void;
}

interface NativeAppUpdateBridge {
  downloadAndInstallApk?(options: { url: string }):
    | Promise<{
        installedPrompted?: boolean;
        percent?: number;
        downloadedBytes?: number;
        totalBytes?: number;
      }>
    | {
        installedPrompted?: boolean;
        percent?: number;
        downloadedBytes?: number;
        totalBytes?: number;
      };
  addListener?(
    eventName: "apkDownloadProgress",
    listenerFunc: (event: ApkDownloadProgressEvent) => void,
  ): Promise<NativePluginListenerHandle> | NativePluginListenerHandle;
}

function isNativeApkEnvironment(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return Boolean((window as any).Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

let cachedBridgeProxy: NativeVersionBridge | null = null;
let cachedAppUpdateProxy: NativeAppUpdateBridge | null = null;

function getPaymentAutoConfirmPlugin(): NativeVersionBridge | null {
  try {
    if (typeof window === "undefined") return null;
    const cap = (window as any).Capacitor;
    if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) {
      return null;
    }
    const direct = cap.Plugins?.PaymentAutoConfirm as NativeVersionBridge | undefined;
    if (direct) return direct;

    const registered =
      (Array.isArray(cap.PluginHeaders) &&
        cap.PluginHeaders.some((h: any) => h?.name === "PaymentAutoConfirm")) ||
      (typeof cap.isPluginAvailable === "function" &&
        Boolean(cap.isPluginAvailable("PaymentAutoConfirm")));
    if (!registered) return null;

    if (!cachedBridgeProxy) {
      cachedBridgeProxy = registerPlugin<NativeVersionBridge>("PaymentAutoConfirm");
    }
    return cachedBridgeProxy;
  } catch {
    return null;
  }
}

function getAppUpdatePlugin(): NativeAppUpdateBridge | null {
  try {
    if (typeof window === "undefined") return null;
    const cap = (window as any).Capacitor;
    if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) {
      return null;
    }
    const direct = cap.Plugins?.AppUpdate as NativeAppUpdateBridge | undefined;
    if (direct) return direct;

    const registered =
      (Array.isArray(cap.PluginHeaders) &&
        cap.PluginHeaders.some((h: any) => h?.name === "AppUpdate")) ||
      (typeof cap.isPluginAvailable === "function" &&
        Boolean(cap.isPluginAvailable("AppUpdate")));
    if (!registered) return null;

    if (!cachedAppUpdateProxy) {
      cachedAppUpdateProxy = registerPlugin<NativeAppUpdateBridge>("AppUpdate");
    }
    return cachedAppUpdateProxy;
  } catch {
    return null;
  }
}

/**
 * Sistem Notifikasi & Pengunduh Update `.apk` In-App di Tablet Android (GitHub Releases).
 *
 * - Mengecek endpoint publik `https://api.github.com/repos/kebabschoice-pos-v2/app/releases/latest`
 *   satu kali saat aplikasi dibuka di dalam `.apk` Capacitor, atau kapan saja saat tombol
 *   `Cek Update Aplikasi` di halaman `Profil` ditekan.
 * - Membaca `versionName` & `versionCode` native dari `PaymentAutoConfirm.getAppVersion()`
 *   (dengan fallback aman `"1.0.0"` pada `.apk` generasi awal yang belum memiliki method tersebut).
 * - Mengunduh `KebabsChoicePOS.apk` langsung di background melalui plugin native `AppUpdate`
 *   sambil menampilkan progress bar `0%–100%` di dalam aplikasi, lalu membuka installer Android
 *   secara langsung tanpa membuka browser (dan fallback aman ke `openApkDownloadUrl` bila dijalankan
 *   dari `.apk` versi lama sebelum `AppUpdate` terdaftar).
 */

export const GITHUB_LATEST_RELEASE_API =
  "https://api.github.com/repos/kebabschoice-pos-v2/app/releases/latest";

export const GITHUB_APK_VERSION_JSON_URL =
  "https://github.com/kebabschoice-pos-v2/app/releases/latest/download/apk-version.json";

export const GITHUB_LATEST_APK_DOWNLOAD_URL =
  "https://github.com/kebabschoice-pos-v2/app/releases/latest/download/KebabsChoicePOS.apk";

export const FALLBACK_INSTALLED_APK_VERSION = "1.0.0";

export interface ApkVersionManifest {
  versionName?: string;
  versionCode?: number;
  tagName?: string;
  apkUrl?: string;
  publishedAt?: string;
  /** Array poin (workflow APK), string berbutir, atau body markdown rilis GitHub. */
  releaseNotes?: string | string[];
  release_notes?: string | string[];
  changelog?: string | string[];
  notes?: string | string[];
}

export interface AppUpdateState {
  checked: boolean;
  checking: boolean;
  isNative: boolean;
  hasUpdate: boolean;
  installedVersion: string;
  installedVersionCode: number;
  latestVersion: string;
  tagName: string;
  downloadUrl: string;
  releaseName: string;
  publishedAt: string;
  releaseNotes?: string;
  downloading: boolean;
  downloadProgress: number;
  downloadedBytes: number;
  totalBytes: number;
  installTriggered: boolean;
  error: string | null;
  /**
   * Penanda versi (`tagName` / `latestVersion`) yang sudah ditolak kasir lewat tombol
   * "Nanti". Disimpan di `localStorage` agar popup update tidak muncul lagi untuk versi
   * tersebut — termasuk setelah tablet di-restart — sampai ada rilis yang lebih baru.
   */
  dismissedTag: string;
}

/** Jarak minimal antar cek otomatis (boot, resume dari background, tab aktif kembali). */
export const APK_UPDATE_AUTOCHECK_MIN_GAP_MS = 5 * 60 * 1000;

export const APK_UPDATE_DISMISSED_TAG_STORAGE_KEY = "kebabschoicepos_apk_update_dismissed_tag";

function readDismissedUpdateTag(): string {
  try {
    if (typeof window === "undefined") return "";
    return String(window.localStorage?.getItem(APK_UPDATE_DISMISSED_TAG_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

function writeDismissedUpdateTag(tag: string): void {
  try {
    if (typeof window === "undefined") return;
    if (!tag) window.localStorage?.removeItem(APK_UPDATE_DISMISSED_TAG_STORAGE_KEY);
    else window.localStorage?.setItem(APK_UPDATE_DISMISSED_TAG_STORAGE_KEY, tag);
  } catch {
    // localStorage tidak tersedia (mode privat / WebView ketat) — penanda hanya hidup di memori.
  }
}

const initialUpdateState: AppUpdateState = {
  checked: false,
  checking: false,
  isNative: false,
  hasUpdate: false,
  installedVersion: FALLBACK_INSTALLED_APK_VERSION,
  installedVersionCode: 1,
  latestVersion: "",
  tagName: "",
  downloadUrl: "",
  releaseName: "",
  publishedAt: "",
  releaseNotes: "",
  downloading: false,
  downloadProgress: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  installTriggered: false,
  error: null,
  dismissedTag: "",
};

let currentState: AppUpdateState = { ...initialUpdateState, dismissedTag: readDismissedUpdateTag() };
let lastAutoCheckAt = 0;
let inflightPromise: Promise<AppUpdateState> | null = null;
const listeners = new Set<(state: AppUpdateState) => void>();

function emitUpdateState(next: Partial<AppUpdateState>): AppUpdateState {
  currentState = { ...currentState, ...next };
  for (const fn of listeners) {
    try {
      fn(currentState);
    } catch {
      // Jangan biarkan listener error mengganggu komponen lain
    }
  }
  return currentState;
}

export function getAppUpdateState(): AppUpdateState {
  return { ...currentState, isNative: isNativeApkEnvironment() || currentState.isNative };
}

export function subscribeAppUpdateState(
  listener: (state: AppUpdateState) => void,
): () => void {
  listeners.add(listener);
  try {
    listener(getAppUpdateState());
  } catch {}
  return () => {
    listeners.delete(listener);
  };
}

/** Identitas rilis yang dipakai sebagai penanda "Nanti": `tagName` bila ada, `latestVersion` bila tidak. */
export function getAppUpdateTag(state: AppUpdateState): string {
  return String(state.tagName || state.latestVersion || "").trim();
}

/**
 * Tandai rilis terbaru sebagai "Nanti": popup update tidak muncul lagi untuk versi ini
 * (tetap bisa dibuka manual dari Pengaturan) sampai ada rilis yang lebih baru.
 */
export function dismissAppUpdateForCurrentVersion(): AppUpdateState {
  const tag = getAppUpdateTag(currentState);
  writeDismissedUpdateTag(tag);
  return emitUpdateState({ dismissedTag: tag });
}

/** Apakah popup modal update perlu ditampilkan sekarang. */
export function shouldShowAppUpdatePopup(state: AppUpdateState): boolean {
  if (!state.isNative || !state.hasUpdate || !state.downloadUrl) return false;
  // Setelah installer Android terbuka, popup disembunyikan sampai cek versi berikutnya.
  if (state.installTriggered) return false;
  // Cek terakhir gagal (offline/timeout) — jangan menagih kasir dengan popup basi.
  if (state.error) return false;
  const tag = getAppUpdateTag(state);
  if (!tag) return false;
  return String(state.dismissedTag || "").trim() !== tag;
}

export function formatApkBytes(bytes: number | null | undefined): string {
  const safe = Number(bytes) || 0;
  if (safe <= 0) return "";
  if (safe < 1024 * 1024) {
    return `${Math.max(1, Math.round(safe / 1024))} KB`;
  }
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Normalisasi string versi/tag GitHub Release menjadi format numerik bersih.
 * Contoh: `"apk-v2.0.15"` -> `"2.0.15"`, `"v2.0.3"` -> `"2.0.3"`, `"1.0"` -> `"1.0"`.
 */
export function normalizeAppVersion(raw: string | null | undefined): string {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  const strippedPrefix = clean.replace(/^(?:apk[-_]?v?|release[-_]?v?|v)/i, "").trim();
  const semverMatch = strippedPrefix.match(/(\d+(?:\.\d+)*)/);
  return semverMatch?.[1] ?? strippedPrefix;
}

/**
 * Bandingkan dua versi aplikasi (mis. `"2.0.12"` vs `"1.0.0"`).
 * Mengembalikan:
 * - `1` bila `remoteVersion > installedVersion` (ada update lebih baru)
 * - `0` bila setara (`"1.0"` vs `"1.0.0"` dianggap `0`)
 * - `-1` bila `remoteVersion < installedVersion`
 */
export function compareAppVersions(
  remoteVersion: string | null | undefined,
  installedVersion: string | null | undefined,
): number {
  const normRemote = normalizeAppVersion(remoteVersion);
  const normInstalled = normalizeAppVersion(installedVersion);
  if (!normRemote && !normInstalled) return 0;
  if (normRemote && !normInstalled) return 1;
  if (!normRemote && normInstalled) return -1;

  const remoteParts = normRemote.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const installedParts = normInstalled.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const maxLen = Math.max(remoteParts.length, installedParts.length);

  for (let i = 0; i < maxLen; i += 1) {
    const r = remoteParts[i] ?? 0;
    const c = installedParts[i] ?? 0;
    if (r > c) return 1;
    if (r < c) return -1;
  }
  return 0;
}

/**
 * Baca `versionName` & `versionCode` dari plugin native Android `PaymentAutoConfirm.getAppVersion()`.
 * Pada `.apk` lama yang belum memiliki method tersebut, aman kembali ke `1.0.0`.
 */
export async function getInstalledApkVersion(): Promise<{
  versionName: string;
  versionCode: number;
  isNative: boolean;
}> {
  const isNative = isNativeApkEnvironment();
  if (!isNative) {
    return {
      versionName: FALLBACK_INSTALLED_APK_VERSION,
      versionCode: 0,
      isNative: false,
    };
  }

  try {
    const plugin = getPaymentAutoConfirmPlugin();
    if (plugin && typeof plugin.getAppVersion === "function") {
      const res = await Promise.resolve(plugin.getAppVersion());
      const vName = normalizeAppVersion(res?.versionName) || FALLBACK_INSTALLED_APK_VERSION;
      const vCode = Math.max(1, Math.round(Number(res?.versionCode) || 1));
      return {
        versionName: vName,
        versionCode: vCode,
        isNative: true,
      };
    }
  } catch {
    // `.apk` versi awal belum memiliki `getAppVersion` -> gunakan fallback 1.0.0 agar banner update tetap muncul!
  }

  return {
    versionName: FALLBACK_INSTALLED_APK_VERSION,
    versionCode: 1,
    isNative: true,
  };
}

/**
 * Ekstrak informasi rilis & URL download `.apk` (`browser_download_url`) dari payload GitHub Releases API.
 */
export function parseGitHubReleaseUpdate(
  releasePayload: any,
  installedVersion: string,
  installedVersionCode = 1,
): Omit<
  AppUpdateState,
  | "checking"
  | "isNative"
  | "downloading"
  | "downloadProgress"
  | "downloadedBytes"
  | "totalBytes"
  | "installTriggered"
  | "dismissedTag"
> {
  const safeInstalled = normalizeAppVersion(installedVersion) || FALLBACK_INSTALLED_APK_VERSION;
  if (!releasePayload || typeof releasePayload !== "object" || releasePayload.draft) {
    return {
      checked: true,
      hasUpdate: false,
      installedVersion: safeInstalled,
      installedVersionCode,
      latestVersion: "",
      tagName: "",
      downloadUrl: "",
      releaseName: "",
      publishedAt: "",
      releaseNotes: "",
      error: null,
    };
  }

  const tagName = String(releasePayload.tag_name || "").trim();
  const releaseName = String(releasePayload.name || tagName || "").trim();
  const latestVersion = normalizeAppVersion(tagName || releaseName);
  const publishedAt = String(releasePayload.published_at || "").trim();
  const releaseNotes = String(releasePayload.body || "").trim();

  const assets: any[] = Array.isArray(releasePayload.assets) ? releasePayload.assets : [];
  const preferredApkAsset =
    assets.find(
      (a) =>
        String(a?.name || "").toLowerCase() === "kebabschoicepos.apk" &&
        typeof a?.browser_download_url === "string" &&
        a.browser_download_url.trim().length > 0,
    ) ||
    assets.find(
      (a) =>
        String(a?.name || "")
          .toLowerCase()
          .endsWith(".apk") &&
        typeof a?.browser_download_url === "string" &&
        a.browser_download_url.trim().length > 0,
    );

  const downloadUrl = String(
    preferredApkAsset?.browser_download_url || releasePayload.html_url || "",
  ).trim();

  const hasUpdate = Boolean(
    latestVersion &&
      downloadUrl &&
      compareAppVersions(latestVersion, safeInstalled) > 0,
  );

  return {
    checked: true,
    hasUpdate,
    installedVersion: safeInstalled,
    installedVersionCode,
    latestVersion,
    tagName,
    downloadUrl,
    releaseName,
    publishedAt,
    releaseNotes,
    error: null,
  };
}

/**
 * Ekstrak informasi rilis dari payload kecil `apk-version.json` (release asset atau `/api/apk-version`).
 */
export function parseApkVersionManifest(
  manifest: ApkVersionManifest | null | undefined,
  installedVersion: string,
  installedVersionCode = 1,
): Omit<
  AppUpdateState,
  | "checking"
  | "isNative"
  | "downloading"
  | "downloadProgress"
  | "downloadedBytes"
  | "totalBytes"
  | "installTriggered"
  | "dismissedTag"
> {
  const safeInstalled = normalizeAppVersion(installedVersion) || FALLBACK_INSTALLED_APK_VERSION;
  if (!manifest || typeof manifest !== "object") {
    return {
      checked: true,
      hasUpdate: false,
      installedVersion: safeInstalled,
      installedVersionCode,
      latestVersion: "",
      tagName: "",
      downloadUrl: "",
      releaseName: "",
      publishedAt: "",
      releaseNotes: "",
      error: null,
    };
  }

  const tagName = String(manifest.tagName || "").trim();
  const releaseName = String(manifest.versionName || tagName || "").trim();
  const latestVersion = normalizeAppVersion(manifest.versionName || tagName || releaseName);
  const publishedAt = String(manifest.publishedAt || "").trim();
  const downloadUrl = String(manifest.apkUrl || GITHUB_LATEST_APK_DOWNLOAD_URL).trim();
  const rawReleaseNotes =
    manifest.releaseNotes || manifest.release_notes || manifest.changelog || manifest.notes || "";
  const releaseNotes = Array.isArray(rawReleaseNotes)
    ? rawReleaseNotes
        .map((item) => String(item ?? "").trim())
        .filter(Boolean)
        .map((item) => `- ${item}`)
        .join("\n")
    : String(rawReleaseNotes).trim();

  const hasUpdate = Boolean(
    latestVersion && downloadUrl && compareAppVersions(latestVersion, safeInstalled) > 0,
  );

  return {
    checked: true,
    hasUpdate,
    installedVersion: safeInstalled,
    installedVersionCode,
    latestVersion,
    tagName,
    downloadUrl,
    releaseName,
    publishedAt,
    releaseNotes,
    error: null,
  };
}

export type ApkUpdateSourceKind = "api_proxy" | "github_asset" | "github_api";

export function getApkUpdateCheckUrls(): Array<{ url: string; kind: ApkUpdateSourceKind }> {
  return [
    { url: resolveApiUrl("/api/apk-version"), kind: "api_proxy" },
    { url: GITHUB_APK_VERSION_JSON_URL, kind: "github_asset" },
    { url: GITHUB_LATEST_RELEASE_API, kind: "github_api" },
  ];
}

/**
 * Cek ketersediaan update `.apk` ke GitHub Releases (`kebabschoice-pos-v2/app/releases/latest`).
 * - Tanpa `force`: cek otomatis yang di-throttle ringan (5 menit) — dipakai saat aplikasi dibuka,
 *   kembali aktif dari background, dan saat tab WebView kembali terlihat.
 * - `force === true` (tombol `Cek Update Aplikasi` di Profil): selalu melakukan cek ulang.
 */
export async function checkForAppUpdate(options?: {
  force?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<AppUpdateState> {
  const force = Boolean(options?.force);
  const isNative = isNativeApkEnvironment();

  if (!isNative) {
    return emitUpdateState({
      checked: true,
      checking: false,
      isNative: false,
      hasUpdate: false,
      error: null,
    });
  }

  if (!force) {
    if (inflightPromise) return inflightPromise;
    const now = Date.now();
    if (currentState.checking) return getAppUpdateState();
    if (
      currentState.checked &&
      lastAutoCheckAt > 0 &&
      now - lastAutoCheckAt < APK_UPDATE_AUTOCHECK_MIN_GAP_MS
    ) {
      return getAppUpdateState();
    }
  }

  lastAutoCheckAt = Date.now();
  const runCheck = async (): Promise<AppUpdateState> => {
    const installed = await getInstalledApkVersion();
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;

    if (isOffline && !force) {
      return emitUpdateState({
        checked: true,
        checking: false,
        isNative: true,
        installedVersion: installed.versionName,
        installedVersionCode: installed.versionCode,
        hasUpdate: false,
        error: null,
      });
    }

    emitUpdateState({
      checking: true,
      isNative: true,
      installedVersion: installed.versionName,
      installedVersionCode: installed.versionCode,
      error: null,
    });

    if (isOffline && force) {
      return emitUpdateState({
        checked: true,
        checking: false,
        isNative: true,
        installedVersion: installed.versionName,
        installedVersionCode: installed.versionCode,
        hasUpdate: false,
        error: "Perangkat sedang offline. Sambungkan ke internet untuk memeriksa update.",
      });
    }

    const fetcher = options?.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
    if (!fetcher) {
      return emitUpdateState({
        checked: true,
        checking: false,
        error: "Fitur jaringan tidak tersedia di perangkat ini.",
      });
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 8000) : null;
    const sources = getApkUpdateCheckUrls();
    let lastHttpError = "";

    try {
      for (const source of sources) {
        const isGithubApi = source.kind === "github_api";
        let response: Response;
        try {
          response = (await fetcher(source.url, {
            method: "GET",
            headers: isGithubApi
              ? { Accept: "application/vnd.github+json" }
              : { Accept: "application/json" },
            cache: "no-store",
            ...(controller ? { signal: controller.signal } : {}),
          })) as Response;
        } catch (innerErr: any) {
          if (innerErr?.name === "AbortError") throw innerErr;
          continue;
        }

        if (response.status === 404) {
          if (source.kind === "github_api") {
            return emitUpdateState({
              checked: true,
              checking: false,
              isNative: true,
              hasUpdate: false,
              installedVersion: installed.versionName,
              installedVersionCode: installed.versionCode,
              error: null,
            });
          }
          continue;
        }

        if (!response.ok) {
          lastHttpError = `Gagal memeriksa update (HTTP ${response.status})`;
          continue;
        }

        const json = await response.json();
        const parsed =
          source.kind === "github_api"
            ? parseGitHubReleaseUpdate(json, installed.versionName, installed.versionCode)
            : parseApkVersionManifest(json, installed.versionName, installed.versionCode);

        return emitUpdateState({
          ...parsed,
          checking: false,
          isNative: true,
        });
      }

      return emitUpdateState({
        checked: true,
        checking: false,
        isNative: true,
        installedVersion: installed.versionName,
        installedVersionCode: installed.versionCode,
        hasUpdate: false,
        downloadUrl: GITHUB_LATEST_APK_DOWNLOAD_URL,
        error:
          lastHttpError ||
          "Tidak dapat memeriksa update saat ini. Gunakan tombol Unduh Langsung APK.",
      });
    } catch (err: any) {
      return emitUpdateState({
        checked: true,
        checking: false,
        isNative: true,
        installedVersion: installed.versionName,
        installedVersionCode: installed.versionCode,
        downloadUrl: GITHUB_LATEST_APK_DOWNLOAD_URL,
        error:
          err?.name === "AbortError"
            ? "Waktu cek update habis. Gunakan tombol Unduh Langsung APK."
            : "Tidak dapat terhubung ke server update. Gunakan tombol Unduh Langsung APK.",
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      inflightPromise = null;
    }
  };

  inflightPromise = runCheck();
  return inflightPromise;
}

/**
 * Buka URL download `.apk` (`browser_download_url`) di browser sistem tablet Android (fallback untuk `.apk` lama).
 */
export async function openApkDownloadUrl(downloadUrl: string): Promise<boolean> {
  const cleanUrl = String(downloadUrl || "").trim();
  if (!cleanUrl) return false;

  try {
    const plugin = getPaymentAutoConfirmPlugin();
    if (plugin && typeof plugin.openDownloadUrl === "function") {
      const res = await Promise.resolve(plugin.openDownloadUrl({ url: cleanUrl }));
      if (res?.opened) return true;
    }
  } catch {
    // Lanjut ke fallback window.open -> ditangkap PosWebChromeClient.onCreateWindow di MainActivity.java
  }

  try {
    if (typeof window !== "undefined") {
      const opened = window.open(cleanUrl, "_blank", "noopener,noreferrer");
      if (opened) return true;
      window.location.assign(cleanUrl);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Unduh file `.apk` langsung di dalam aplikasi (menampilkan progress bar `0%–100%`) lalu luncurkan
 * dialog Update Android secara otomatis begitu mencapai `100%` tanpa membuka browser.
 * Bila dijalankan dari `.apk` generasi awal yang belum memiliki plugin native `AppUpdate`,
 * otomatis fallback ke `openApkDownloadUrl`.
 */
export async function downloadAndInstallApkUpdate(downloadUrl?: string): Promise<{
  ok: boolean;
  mode: "native_installer" | "browser_fallback" | "already_downloading" | "error";
  error?: string;
}> {
  const cleanUrl = String(downloadUrl || currentState.downloadUrl || "").trim();
  if (!cleanUrl) {
    return {
      ok: false,
      mode: "error",
      error: "URL pembaruan APK tidak tersedia.",
    };
  }

  if (currentState.downloading) {
    return {
      ok: false,
      mode: "already_downloading",
    };
  }

  const plugin = getAppUpdatePlugin();
  if (!plugin || typeof plugin.downloadAndInstallApk !== "function") {
    const opened = await openApkDownloadUrl(cleanUrl);
    return {
      ok: opened,
      mode: opened ? "browser_fallback" : "error",
      ...(opened ? {} : { error: "Gagal membuka pengunduh pembaruan." }),
    };
  }

  let listenerHandle: NativePluginListenerHandle | null = null;
  let unsubscribed = false;

  emitUpdateState({
    downloading: true,
    downloadProgress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    installTriggered: false,
    error: null,
  });

  try {
    if (typeof plugin.addListener === "function") {
      const maybeHandle = plugin.addListener("apkDownloadProgress", (event) => {
        if (unsubscribed) return;
        const pct = Math.max(
          0,
          Math.min(100, Math.round(Number(event?.percent) || 0)),
        );
        const dlBytes = Math.max(0, Math.round(Number(event?.downloadedBytes) || 0));
        const totBytes = Math.max(0, Math.round(Number(event?.totalBytes) || 0));
        emitUpdateState({
          downloading: true,
          downloadProgress: pct,
          downloadedBytes: dlBytes,
          totalBytes: totBytes,
        });
      });

      if (maybeHandle && typeof (maybeHandle as Promise<NativePluginListenerHandle>).then === "function") {
        listenerHandle = await (maybeHandle as Promise<NativePluginListenerHandle>);
      } else {
        listenerHandle = (maybeHandle as NativePluginListenerHandle) || null;
      }
    }

    const res = await Promise.resolve(plugin.downloadAndInstallApk({ url: cleanUrl }));
    const finalDl = Math.max(
      currentState.downloadedBytes,
      Math.round(Number(res?.downloadedBytes) || 0),
    );
    const finalTotal = Math.max(
      currentState.totalBytes,
      Math.round(Number(res?.totalBytes) || finalDl),
    );

    emitUpdateState({
      downloading: false,
      downloadProgress: 100,
      downloadedBytes: finalDl,
      totalBytes: finalTotal,
      installTriggered: true,
      error: null,
    });

    return {
      ok: true,
      mode: "native_installer",
    };
  } catch (err: any) {
    const errMsg =
      typeof err?.message === "string" && err.message.trim().length > 0
        ? err.message.trim()
        : "Gagal mengunduh pembaruan aplikasi.";
    emitUpdateState({
      downloading: false,
      error: errMsg,
    });
    return {
      ok: false,
      mode: "error",
      error: errMsg,
    };
  } finally {
    unsubscribed = true;
    if (listenerHandle && typeof listenerHandle.remove === "function") {
      try {
        await Promise.resolve(listenerHandle.remove());
      } catch {}
    }
  }
}

export function resetAppUpdateStateForTests(): void {
  currentState = { ...initialUpdateState };
  lastAutoCheckAt = 0;
  inflightPromise = null;
  cachedBridgeProxy = null;
  cachedAppUpdateProxy = null;
}