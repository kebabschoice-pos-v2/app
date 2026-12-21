/**
 * Satu sumber kebenaran untuk framing foto menu (WYSIWYG Editor ↔ /menu ↔ /pos).
 *
 * Kontrak framing:
 * - Bingkai (frame) SELALU persegi 1:1 (`aspect-square`) dengan `overflow: hidden`.
 * - Gambar SELALU `object-fit: contain` (bukan `cover`) dengan `object-position: center center`
 *   agar seluruh foto tampil utuh di dalam bingkai, sama seperti kanvas editor.
 * - Transformasi SELALU `translate((x-50)%, (y-50)%) scale(zoom) rotate(rotation deg)` dengan
 *   `transform-origin: center center`, dihitung dari pusat bingkai.
 * Karena bingkai 1:1 dan aturan fit sama, framing di editor 100% WYSIWYG di /menu dan /pos.
 */

export type MenuPhotoCrop = {
  x?: number | null;
  y?: number | null;
  image_position_x?: number | null;
  image_position_y?: number | null;
  crop_x?: number | null;
  crop_y?: number | null;
};

/** Bentuk data produk/menu yang dapat membawa pengaturan framing foto. */
export type MenuPhotoSource = {
  image_url?: string | null;
  image_crop_position?: MenuPhotoCrop | null;
  image_position_x?: number | null;
  image_position_y?: number | null;
  crop_x?: number | null;
  crop_y?: number | null;
  image_zoom?: number | null;
  zoom?: number | null;
  image_rotation?: number | null;
  rotation?: number | null;
};

export type ResolvedMenuPhotoFraming = {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
};

export type MenuPhotoImageStyle = {
  objectFit: "contain";
  objectPosition: "center center";
  transform: string;
  transformOrigin: "center center";
};

/** Bingkai 1:1 — dipakai MenuPhotoFrame untuk editor, /menu, dan /pos. */
export const MENU_PHOTO_ASPECT_CLASS = "aspect-square";
export const MENU_PHOTO_FIT = "contain" as const;
export const MENU_PHOTO_ORIGIN = "center center" as const;

/** Angka aman: `null/undefined/NaN` → fallback; dibulatkan 2 desimal agar string stabil. */
function finiteNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(n * 100) / 100;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Resolusi framing dari objek menu/produk. Urutan prioritas sama dengan yang disimpan API:
 * image_position_x/y → crop_x/y → image_crop_position.x/y → 50.
 * Zoom: image_zoom → zoom → 1. Rotasi: image_rotation → rotation → 0.
 */
export function resolveMenuPhotoFraming(source?: MenuPhotoSource | null): ResolvedMenuPhotoFraming {
  const crop = source?.image_crop_position ?? null;
  const x = finiteNumber(
    source?.image_position_x ?? source?.crop_x ?? crop?.image_position_x ?? crop?.x ?? 50,
    50,
  );
  const y = finiteNumber(
    source?.image_position_y ?? source?.crop_y ?? crop?.image_position_y ?? crop?.y ?? 50,
    50,
  );
  const zoomRaw = finiteNumber(source?.image_zoom ?? source?.zoom ?? 1, 1);
  const zoom = zoomRaw > 0 ? zoomRaw : 1;
  const rotation = finiteNumber(source?.image_rotation ?? source?.rotation ?? 0, 0);
  return { x, y, zoom, rotation };
}

/**
 * Style inline gambar yang 100% identik di Editor, /menu, dan /pos.
 * Rumus sama dengan `computeImageStyle` lama di MenuManagement:
 * `translate(${x - 50}%, ${y - 50}%) scale(${zoom}) rotate(${rotation}deg)`.
 */
export function buildMenuPhotoImageStyle(
  framing:
    | Partial<Pick<ResolvedMenuPhotoFraming, "x" | "y" | "zoom" | "rotation">>
    | null
    | undefined,
): MenuPhotoImageStyle {
  const x = finiteNumber(framing?.x ?? 50, 50);
  const y = finiteNumber(framing?.y ?? 50, 50);
  const zoomRaw = finiteNumber(framing?.zoom ?? 1, 1);
  const zoom = zoomRaw > 0 ? zoomRaw : 1;
  const rotation = finiteNumber(framing?.rotation ?? 0, 0);
  return {
    objectFit: MENU_PHOTO_FIT,
    objectPosition: MENU_PHOTO_ORIGIN,
    transform: `translate(${round2(x - 50)}%, ${round2(y - 50)}%) scale(${zoom}) rotate(${rotation}deg)`,
    transformOrigin: MENU_PHOTO_ORIGIN,
  };
}
