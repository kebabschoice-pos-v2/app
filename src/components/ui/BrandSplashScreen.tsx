import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getReduceMotionPreference } from "@/lib/pos-motion";
import {
  BRAND_SPLASH_DURATION_MS,
  BRAND_SPLASH_LOGO_SRC,
  BRAND_SPLASH_PREVIEW_EVENT,
  claimBrandSplash,
  markBrandSplashComplete,
} from "@/lib/brand-splash";

function getReducedMotionQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia("(prefers-reduced-motion: reduce)");
}

function prefersReducedMotion(): boolean {
  return getReducedMotionQuery()?.matches ?? false;
}

/**
 * Pembuka murni motion logo — tepat SATU kali per cold-launch.
 *
 * Tampilan sengaja 100% bersih: latar hijau brand penuh (#15803D) dan HANYA
 * logo di tengah. Tidak ada nama brand, tagline, maupun garis loading, sehingga
 * yang terlihat semata animasi logo (spring pop-in → pulse → fade keluar).
 *
 * Latar native Android (`windowBackground` di styles.xml) memakai hijau yang
 * sama, jadi transisi native → web tidak pernah berkedip.
 *
 * Sumber double-splash sebelumnya adalah splash native yang tampil lebih dulu
 * lalu komponen ini tampil lagi. Komponen ini memegang animasi sebenarnya
 * dengan guard `claimBrandSplash` (sessionStorage + in-memory) sehingga tidak
 * pernah muncul dua kali saat pindah rute atau re-render.
 */
export function BrandSplashScreen() {
  const [visible, setVisible] = useState(false);
  const [animationKey, setAnimationKey] = useState(0);
  const timeoutRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  const finishSplash = useCallback(() => {
    clearTimer();
    markBrandSplashComplete();
    setVisible(false);
  }, []);

  const startSplash = useCallback(
    (force = false) => {
      if (getReduceMotionPreference() || prefersReducedMotion()) return;
      // Guard tunggal: hanya pemanggil pertama yang boleh memulai animasi.
      if (!force && !claimBrandSplash()) return;
      clearTimer();
      setAnimationKey((key) => key + 1);
      setVisible(true);
      timeoutRef.current = window.setTimeout(finishSplash, BRAND_SPLASH_DURATION_MS);
    },
    [finishSplash],
  );

  useLayoutEffect(() => {
    const reduceMotion = getReduceMotionPreference();
    const osPrefersReducedMotion = prefersReducedMotion();
    if (reduceMotion || osPrefersReducedMotion) {
      markBrandSplashComplete();
      return;
    }
    startSplash();
    return clearTimer;
    // Sengaja tanpa dependency: guard sesi memastikan splash tidak diulang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const mediaQuery = getReducedMotionQuery();
    // Preview manual dari halaman pengaturan boleh diputar ulang (bypass guard).
    const handlePreview = () => startSplash(true);
    const handleMotionChange = (event: MediaQueryListEvent) => {
      if (event.matches) finishSplash();
    };

    window.addEventListener(BRAND_SPLASH_PREVIEW_EVENT, handlePreview);
    mediaQuery?.addEventListener("change", handleMotionChange);
    return () => {
      window.removeEventListener(BRAND_SPLASH_PREVIEW_EVENT, handlePreview);
      mediaQuery?.removeEventListener("change", handleMotionChange);
    };
  }, [finishSplash, startSplash]);

  if (!visible) return null;

  return (
    <div
      key={animationKey}
      className="brand-splash-screen"
      role="button"
      tabIndex={0}
      aria-label="Ketuk untuk melewati animasi pembuka"
      onClick={finishSplash}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") finishSplash();
      }}
    >
      <img className="brand-splash-logo" src={BRAND_SPLASH_LOGO_SRC} alt="Kebab's Choice" />
    </div>
  );
}
