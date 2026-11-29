/**
 * Crop whitespace/transparent margin from images
 * Detects pixels with alpha < 10 or (R > 245 && G > 245 && B > 245) as background.
 * Adds 2px safe padding around the cropped bounding box.
 */

const cropCache = new Map<string, string>();

export async function cropImageWhitespace(
  imageSource: HTMLImageElement | string,
  padding = 2,
): Promise<string> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return typeof imageSource === "string" ? imageSource : "";
  }

  try {
    let img: HTMLImageElement;
    let cacheKey = "";

    if (typeof imageSource === "string") {
      const src = imageSource.trim();
      if (!src || src.startsWith("[object")) return "";
      cacheKey = src;
      if (cropCache.has(cacheKey)) {
        return cropCache.get(cacheKey)!;
      }

      img = new Image();
      if (!src.startsWith("data:") && !src.startsWith("blob:")) {
        img.crossOrigin = "anonymous";
      }

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve();
          }
        }, 3000);

        img.onload = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        };
        img.onerror = (e) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(e);
          }
        };
        img.src = src;
      });
    } else {
      img = imageSource;
    }

    if (!img.naturalWidth || !img.naturalHeight) {
      return typeof imageSource === "string" ? imageSource : img.src || "";
    }

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    const canvas = document.createElement("canvas");
    canvas.width = naturalWidth;
    canvas.height = naturalHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return typeof imageSource === "string" ? imageSource : img.src;

    ctx.drawImage(img, 0, 0, naturalWidth, naturalHeight);
    const imgData = ctx.getImageData(0, 0, naturalWidth, naturalHeight);
    const data = imgData.data;

    let minX = naturalWidth;
    let minY = naturalHeight;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < naturalHeight; y++) {
      for (let x = 0; x < naturalWidth; x++) {
        const idx = (y * naturalWidth + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];

        // Background check: transparent (a < 10) or nearly white (r,g,b > 245)
        const isTransparent = a !== undefined && a < 10;
        const isWhite =
          r !== undefined &&
          g !== undefined &&
          b !== undefined &&
          r > 245 &&
          g > 245 &&
          b > 245;

        if (!isTransparent && !isWhite) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    // If completely white/transparent or already tight
    if (maxX < minX || maxY < minY) {
      return typeof imageSource === "string" ? imageSource : img.src;
    }

    // Apply safe padding
    const cropX = Math.max(0, minX - padding);
    const cropY = Math.max(0, minY - padding);
    const cropW = Math.min(naturalWidth - cropX, maxX - minX + 1 + padding * 2);
    const cropH = Math.min(naturalHeight - cropY, maxY - minY + 1 + padding * 2);

    const croppedCanvas = document.createElement("canvas");
    croppedCanvas.width = cropW;
    croppedCanvas.height = cropH;
    const croppedCtx = croppedCanvas.getContext("2d");
    if (!croppedCtx) return typeof imageSource === "string" ? imageSource : img.src;

    croppedCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    const croppedDataUrl = croppedCanvas.toDataURL("image/png");

    if (cacheKey) {
      cropCache.set(cacheKey, croppedDataUrl);
    }
    return croppedDataUrl;
  } catch (err) {
    console.warn("[cropImageWhitespace] Error cropping whitespace:", err);
    return typeof imageSource === "string" ? imageSource : "";
  }
}
