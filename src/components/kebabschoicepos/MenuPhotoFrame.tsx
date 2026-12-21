import type { HTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";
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

/**
 * MenuPhotoFrame — SATU komponen gambar bersama untuk:
 *  1) Preview Editor Foto Menu & Framing POS (/menu)
 *  2) Kartu daftar / tabel menu di HQ /menu
 *  3) Kartu produk / modal di kasir /pos
 *
 * Bingkai selalu 1:1 (`aspect-square`), gambar selalu `object-contain` dengan
 * rumus transform yang sama persis (lihat `menuPhoto.ts`). Framing yang diatur
 * di editor jadi 100% WYSIWYG di /menu dan /pos.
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
  const hasImage = Boolean(src && src.trim());

  return (
    <div
      ref={ref}
      className={cn(
        "relative block overflow-hidden",
        MENU_PHOTO_ASPECT_CLASS,
        hasImage ? "bg-zinc-950" : "bg-muted/60",
        className,
      )}
      {...rest}
    >
      {hasImage ? (
        <img
          src={src ?? undefined}
          alt={alt}
          draggable={false}
          style={imageStyle}
          className={cn(
            "pointer-events-none absolute inset-0 h-full w-full select-none",
            imageClassName,
          )}
        />
      ) : placeholder ? (
        <div className="absolute inset-0 flex h-full w-full items-center justify-center">
          {placeholder}
        </div>
      ) : null}
      {children}
    </div>
  );
}
