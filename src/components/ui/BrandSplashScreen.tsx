import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getReduceMotionPreference } from "@/lib/pos-motion";
import {
  BRAND_SPLASH_DURATION_MS,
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
 * Animasi pembuka — tepat SATU kali per cold-launch.
 *
 * Sumber double-splash sebelumnya: splash native Android (theme
 * `AppTheme.NoActionBarLaunch` + `androidx.core-splashscreen`) tampil lebih dulu,
 * lalu komponen web ini tampil lagi. Sekarang splash native ditahan sekadar
 * sebagai latar warna brand (tanpa logo animasi), dan komponen ini memegang
 * animasi sebenarnya dengan guard `claimBrandSplash` (sessionStorage + in-memory)
 * sehingga tidak pernah muncul dua kali saat pindah rute atau re-render.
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
      <div className="brand-splash-content">
        <div className="brand-splash-badge">
          <img src="/logo-brand.png?v=2" alt="Kebab's Choice" />
        </div>
        <p className="brand-splash-wordmark">Kebab&apos;s Choice</p>
        <p className="brand-splash-tagline">Harga Bersahabat, Rasa Juara</p>
        <span className="brand-splash-progress" aria-hidden="true">
          <span className="brand-splash-progress-fill" />
        </span>
      </div>
    </div>
  );
}
