import { useEffect, useState, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import {
  getCachedMenuPhotoObjectUrl,
  menuPhotoPlaceholderLabel,
  normalizeMenuPhotoUrl,
} from "@/lib/menu-photo-cache";
import {
  MENU_PHOTO_ASPECT_CLASS,
  buildMenuPhotoImageStyle,
  type ResolvedMenuPhotoFraming,
} from "./menuPhoto";

export type MenuPhotoFrameProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  /** URL foto. Kosong/null menampilkan `placeholder`. */
  src?: string | null;
  /** Teks alternatif gambar. */
  alt: string;
  /** Hasil `resolveMenuPhotoFraming(item)` atau state editor ({ x, y, zoom, rotation }). */
  framing?: Partial<ResolvedMenuPhotoFraming> | null;
  /**
   * Kelas tambahan untuk bingkai (lebar/ukuran, radius, border, shadow).
   * Bingkai selalu `aspect-square`; cukup beri `w-full`, `size-*`, atau `w-* aspect-square`
   * (jangan `h-*` tetap, agar rasio 1:1 tidak rusak).
   */
  className?: string;
  /** Kelas tambahan untuk elemen <img> (mis. transition / hover scale). */
  imageClassName?: string;
  /** Konten saat foto kosong. */
  placeholder?: ReactNode;
  /** Overlay di atas foto (badge, garis grid editor, dsb.). */
  children?: ReactNode;
  ref?: Ref<HTMLDivElement>;
};

function DefaultLightPlaceholder({ alt }: { alt: string }) {
  const label = menuPhotoPlaceholderLabel(alt);
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-zinc-100 px-2 text-center dark:bg-zinc-200/90">
      <span className="text-lg font-bold uppercase tracking-wide text-zinc-500">{label}</span>
      <span className="line-clamp-2 text-[10px] font-medium text-zinc-400">{alt}</span>
    </div>
  );
}

/**
 * MenuPhotoFrame — SATU komponen gambar bersama untuk:
 *  1) Preview Editor Foto Menu & Framing POS (/menu)
 *  2) Kartu daftar / tabel menu di HQ /menu
 *  3) Kartu produk / modal di kasir /pos
 */
export function MenuPhotoFrame({
  src,
  alt,
  framing,
  className,
  imageClassName,
  placeholder,
  children,
  ref,
  ...rest
}: MenuPhotoFrameProps) {
  const imageStyle = buildMenuPhotoImageStyle(framing);
  const normalizedSrc = normalizeMenuPhotoUrl(src);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(normalizedSrc);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
    const remote = normalizedSrc;
    if (!remote) {
      setResolvedSrc(null);
      return;
    }
    if (remote.startsWith("data:") || remote.startsWith("blob:")) {
      setResolvedSrc(remote);
      return;
    }
    let cancelled = false;
    setResolvedSrc(remote);
    void getCachedMenuPhotoObjectUrl(remote).then((cached) => {
      if (cancelled) return;
      if (cached) setResolvedSrc(cached);
    });
    return () => {
      cancelled = true;
    };
  }, [normalizedSrc]);

  const showImage = Boolean(resolvedSrc && !loadFailed);

  return (
    <div
      ref={ref}
      className={cn(
        "relative block overflow-hidden",
        MENU_PHOTO_ASPECT_CLASS,
        showImage ? "bg-zinc-100" : "bg-zinc-100",
        className,
      )}
      {...rest}
    >
      {showImage ? (
        <img
          src={resolvedSrc ?? undefined}
          alt={alt}
          draggable={false}
          style={imageStyle}
          onError={() => setLoadFailed(true)}
          className={cn(
            "pointer-events-none absolute inset-0 h-full w-full select-none",
            imageClassName,
          )}
        />
      ) : placeholder ? (
        <div className="absolute inset-0 flex h-full w-full items-center justify-center">
          {placeholder}
        </div>
      ) : (
        <div className="absolute inset-0">
          <DefaultLightPlaceholder alt={alt} />
        </div>
      )}
      {children}
    </div>
  );
}