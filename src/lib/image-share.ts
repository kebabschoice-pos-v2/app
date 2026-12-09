/** Share a PNG `File` via native Android (APK) or Web Share API; fallback to download. */

import {
  fileToBase64,
  isCapacitorAndroid,
  sharePngNativeAndroid,
  type NativeImageShareTarget,
} from "./native-image-share.ts";

export type SharePngResult = "shared" | "downloaded" | "cancelled" | "failed";

export type SharePngOptions = {
  /**
   * On APK: "chooser" opens Android share sheet; set "whatsapp" to target WA directly.
   * Default is "chooser" — tombol generik ("Bagikan") harus tetap netral.
   */
  androidTarget?: NativeImageShareTarget;
};

function downloadBlob(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name || "share.png";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function sharePngFile(
  file: File,
  title = "KebabsChoice",
  options?: SharePngOptions,
): Promise<SharePngResult> {
  if (typeof window === "undefined") return "failed";

  if (isCapacitorAndroid()) {
    try {
      const base64 = await fileToBase64(file);
      await sharePngNativeAndroid({
        base64,
        fileName: file.name || "share.png",
        title,
        target: options?.androidTarget ?? "chooser",
      });
      return "shared";
    } catch (err) {
      console.warn("[image-share] native Android share failed:", err);
    }
  }

  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (typeof nav.share === "function") {
    const shareData: ShareData = { files: [file], title };
    let canShareFiles = true;
    if (typeof nav.canShare === "function") {
      try {
        canShareFiles = nav.canShare(shareData) || nav.canShare({ files: [file] });
      } catch {
        canShareFiles = false;
      }
    }
    if (canShareFiles) {
      try {
        await nav.share(shareData);
        return "shared";
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return "cancelled";
        console.warn("[image-share] navigator.share failed:", err);
      }
    }
  }

  try {
    downloadBlob(file);
    return "downloaded";
  } catch {
    return "failed";
  }
}
