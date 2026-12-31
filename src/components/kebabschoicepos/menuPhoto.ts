/**
 * Satu sumber kebenaran untuk framing foto menu (WYSIWYG Editor ↔ /menu ↔ /pos).
 * Implementasi kanonik berada di `src/lib/menu-image-style.ts` agar HQ, modal Edit Foto,
 * API menu, dan POS selalu memakai kontrak rasio 1:1, object-fit contain, posisi, zoom,
 * dan rotasi yang 100% identik.
 */

export {
  MENU_IMAGE_ASPECT_CLASS as MENU_PHOTO_ASPECT_CLASS,
  MENU_IMAGE_FIT as MENU_PHOTO_FIT,
  MENU_IMAGE_ORIGIN as MENU_PHOTO_ORIGIN,
  buildMenuImageFramingFields as buildMenuPhotoFramingFields,
  buildMenuImageStyle as buildMenuPhotoImageStyle,
  getMenuImageStyle as getMenuPhotoImageStyle,
  resolveMenuImageFraming as resolveMenuPhotoFraming,
  resolveMenuImageFramingFromSources as resolveMenuPhotoFramingFromSources,
  type MenuImageCrop as MenuPhotoCrop,
  type MenuImageSource as MenuPhotoSource,
  type MenuImageStyle as MenuPhotoImageStyle,
  type ResolvedMenuImageFraming as ResolvedMenuPhotoFraming,
} from "../../lib/menu-image-style";
