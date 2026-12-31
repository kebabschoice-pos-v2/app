/**
 * Satu sumber kebenaran untuk framing & style gambar menu bersama:
 *   1) Preview 1:1 modal Edit Foto di HQ (/menu)
 *   2) Kartu / tabel menu di HQ (/menu)
 *   3) Kartu produk / daftar / modal varian di POS (/pos)
 *
 * Kontrak framing:
 * - Bingkai selalu persegi 1:1 (`aspect-square`) dengan `overflow: hidden`.
 * - Gambar selalu `object-fit: contain` dengan `object-position: center center`.
 * - Transformasi selalu `translate((x-50)%, (y-50)%) scale(zoom) rotate(rotation deg)`
 *   dengan `transform-origin: center center`.
 */

export type MenuImageCrop = {
  x?: number | null;
  y?: number | null;
  image_position_x?: number | null;
  image_position_y?: number | null;
  crop_x?: number | null;
  crop_y?: number | null;
};

export type MenuImageSource = {
  image_url?: string | null;
  image_crop_position?: MenuImageCrop | null;
  image_position_x?: number | null;
  image_position_y?: number | null;
  crop_x?: number | null;
  crop_y?: number | null;
  image_zoom?: number | null;
  zoom?: number | null;
  image_rotation?: number | null;
  rotation?: number | null;
  image_aspect_ratio?: string | null;
  aspect_ratio?: string | null;
  updated_at?: string | null;
};

export type ResolvedMenuImageFraming = {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
};

export type MenuImageStyle = {
  objectFit: "contain";
  objectPosition: "center center";
  transform: string;
  transformOrigin: "center center";
};

export type MenuImageFramingFields = {
  image_crop_position: {
    x: number;
    y: number;
    crop_x: number;
    crop_y: number;
    image_position_x: number;
    image_position_y: number;
  };
  crop_x: number;
  crop_y: number;
  image_position_x: number;
  image_position_y: number;
  image_zoom: number;
  zoom: number;
  image_rotation: number;
  rotation: number;
  image_aspect_ratio: "1:1";
  aspect_ratio: "1:1";
};

/** Kolom framing wajib di SELECT `products` & `menu_items` agar POS identik dengan HQ. */
export const MENU_IMAGE_FRAMING_COLUMNS =
  "image_crop_position, crop_x, crop_y, image_position_x, image_position_y, image_zoom, zoom, image_rotation, rotation, image_aspect_ratio, updated_at";

export const MENU_IMAGE_ASPECT_CLASS = "aspect-square";
export const MENU_IMAGE_FIT = "contain" as const;
export const MENU_IMAGE_ORIGIN = "center center" as const;
export const MENU_IMAGE_ASPECT_RATIO = "1:1" as const;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Parsing angka ketat: `null`, `undefined`, string kosong, dan `NaN` mengembalikan `null`. */
function parseOptionalFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return round2(n);
}

/** Angka aman: `null/undefined/""/NaN` → fallback; dibulatkan 2 desimal agar string stabil. */
function finiteNumber(value: unknown, fallback: number): number {
  const parsed = parseOptionalFiniteNumber(value);
  return parsed === null ? fallback : parsed;
}

function readAxisX(source?: MenuImageSource | null): number | null {
  if (!source) return null;
  const crop = source.image_crop_position ?? null;
  return parseOptionalFiniteNumber(
    source.image_position_x ?? source.crop_x ?? crop?.image_position_x ?? crop?.crop_x ?? crop?.x,
  );
}

function readAxisY(source?: MenuImageSource | null): number | null {
  if (!source) return null;
  const crop = source.image_crop_position ?? null;
  return parseOptionalFiniteNumber(
    source.image_position_y ?? source.crop_y ?? crop?.image_position_y ?? crop?.crop_y ?? crop?.y,
  );
}

function readZoom(source?: MenuImageSource | null): number | null {
  if (!source) return null;
  const parsed = parseOptionalFiniteNumber(source.image_zoom ?? source.zoom);
  if (parsed === null || parsed <= 0) return null;
  return parsed;
}

function readRotation(source?: MenuImageSource | null): number | null {
  if (!source) return null;
  return parseOptionalFiniteNumber(source.image_rotation ?? source.rotation);
}

/**
 * Resolusi framing dari satu objek menu/produk. Urutan prioritas sama dengan yang disimpan API:
 * image_position_x/y → crop_x/y → image_crop_position.image_position_x/y → x/y → 50.
 * Zoom: image_zoom → zoom → 1. Rotasi: image_rotation → rotation → 0.
 */
export function resolveMenuImageFraming(
  source?: MenuImageSource | null,
): ResolvedMenuImageFraming {
  return {
    x: readAxisX(source) ?? 50,
    y: readAxisY(source) ?? 50,
    zoom: readZoom(source) ?? 1,
    rotation: readRotation(source) ?? 0,
  };
}

/**
 * Resolusi framing berurutan lintas sumber (mis. `products` → `menu_items` →
 * `menu_customizations` terbaru) per field agar kolom DB yang bernilai `null`/hilang
 * tidak menimpa data valid dari sumber berikutnya.
 */
export function resolveMenuImageFramingFromSources(
  ...sources: Array<MenuImageSource | null | undefined>
): ResolvedMenuImageFraming {
  let x: number | null = null;
  let y: number | null = null;
  let zoom: number | null = null;
  let rotation: number | null = null;

  for (const src of sources) {
    if (!src) continue;
    if (x === null) x = readAxisX(src);
    if (y === null) y = readAxisY(src);
    if (zoom === null) zoom = readZoom(src);
    if (rotation === null) rotation = readRotation(src);
  }

  return {
    x: x ?? 50,
    y: y ?? 50,
    zoom: zoom ?? 1,
    rotation: rotation ?? 0,
  };
}

/**
 * Memilih entry `menu_customizations` paling baru berdasarkan `updated_at` sehingga
 * salinan lama berkunci `products.id` tidak pernah mengalahkan data baru berkunci `menu_items.id`.
 */
export function pickFreshestMenuCustomization<
  T extends { updated_at?: string | null },
>(entries: Array<T | null | undefined>): T | null {
  let best: T | null = null;
  let bestTs = -Infinity;

  for (const entry of entries) {
    if (!entry) continue;
    const rawTs = entry.updated_at ? Date.parse(String(entry.updated_at)) : NaN;
    const ts = Number.isFinite(rawTs) ? rawTs : -1;
    if (!best || ts > bestTs) {
      best = entry;
      bestTs = ts;
    }
  }

  return best;
}

/** Mengubah framing teresolusi menjadi set field kanonik yang dipakai API, HQ, dan POS. */
export function buildMenuImageFramingFields(
  framing: Partial<ResolvedMenuImageFraming> | null | undefined,
): MenuImageFramingFields {
  const x = finiteNumber(framing?.x, 50);
  const y = finiteNumber(framing?.y, 50);
  const zoomRaw = finiteNumber(framing?.zoom, 1);
  const zoom = zoomRaw > 0 ? zoomRaw : 1;
  const rotation = finiteNumber(framing?.rotation, 0);

  return {
    image_crop_position: {
      x,
      y,
      crop_x: x,
      crop_y: y,
      image_position_x: x,
      image_position_y: y,
    },
    crop_x: x,
    crop_y: y,
    image_position_x: x,
    image_position_y: y,
    image_zoom: zoom,
    zoom,
    image_rotation: rotation,
    rotation,
    image_aspect_ratio: MENU_IMAGE_ASPECT_RATIO,
    aspect_ratio: MENU_IMAGE_ASPECT_RATIO,
  };
}

/**
 * Style inline gambar yang 100% identik di Editor Foto, /menu, dan /pos.
 */
export function buildMenuImageStyle(
  framing:
    | Partial<Pick<ResolvedMenuImageFraming, "x" | "y" | "zoom" | "rotation">>
    | null
    | undefined,
): MenuImageStyle {
  const x = finiteNumber(framing?.x, 50);
  const y = finiteNumber(framing?.y, 50);
  const zoomRaw = finiteNumber(framing?.zoom, 1);
  const zoom = zoomRaw > 0 ? zoomRaw : 1;
  const rotation = finiteNumber(framing?.rotation, 0);

  return {
    objectFit: MENU_IMAGE_FIT,
    objectPosition: MENU_IMAGE_ORIGIN,
    transform: `translate(${round2(x - 50)}%, ${round2(y - 50)}%) scale(${zoom}) rotate(${rotation}deg)`,
    transformOrigin: MENU_IMAGE_ORIGIN,
  };
}

/** Helper praktis yang menerima hasil framing ({ x, y, zoom, rotation }) maupun objek menu/produk mentah. */
export function getMenuImageStyle(
  source?: Partial<ResolvedMenuImageFraming> | MenuImageSource | null,
): MenuImageStyle {
  if (!source) return buildMenuImageStyle(null);
  const hasDirectFraming =
    "x" in source || "y" in source;
  if (hasDirectFraming) {
    return buildMenuImageStyle(source as Partial<ResolvedMenuImageFraming>);
  }
  return buildMenuImageStyle(resolveMenuImageFraming(source as MenuImageSource));
}
