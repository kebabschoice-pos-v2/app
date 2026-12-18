/** Tambah cache-buster agar foto menu di Storage/CDN tidak tertahan URL lama di browser. */
export function withMenuImageCacheBust(
  url: string | null | undefined,
  version: string | number = Date.now(),
): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return trimmed;
  const base = trimmed.split("?")[0]!;
  return `${base}?v=${encodeURIComponent(String(version))}`;
}