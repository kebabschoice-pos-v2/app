import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getReduceMotionPreference } from "@/lib/pos-motion";
import {
  BRAND_SPLASH_PREVIEW_EVENT,
  markBrandSplashComplete,
  shouldShowBrandSplash,
} from "@/lib/brand-splash";

const SPLASH_DURATION_MS = 1500;

function getReducedMotionQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia("(prefers-reduced-motion: reduce)");
}

function prefersReducedMotion(): boolean {
  return getReducedMotionQuery()?.matches ?? false;
}

export function BrandSplashScreen() {
  const [visible, setVisible] = useState(false);
  const [animationKey, setAnimationKey] = useState(0);
  const timeoutRef = useRef<number | null>(null);

  const finishSplash = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    markBrandSplashComplete();
    setVisible(false);
  }, []);

  const startSplash = useCallback(() => {
    if (getReduceMotionPreference() || prefersReducedMotion()) return;
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    setAnimationKey((key) => key + 1);
    setVisible(true);
    timeoutRef.current = window.setTimeout(finishSplash, SPLASH_DURATION_MS);
  }, [finishSplash]);

  useLayoutEffect(() => {
    const reduceMotion = getReduceMotionPreference();
    const osPrefersReducedMotion = prefersReducedMotion();
    if (shouldShowBrandSplash({ reduceMotion, prefersReducedMotion: osPrefersReducedMotion })) {
      startSplash();
    } else if (reduceMotion || osPrefersReducedMotion) {
      markBrandSplashComplete();
    }

    return () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    };
  }, [startSplash]);

  useEffect(() => {
    const mediaQuery = getReducedMotionQuery();
    const handlePreview = () => startSplash();
    const handleMotionChange = (event: MediaQueryListEvent) => {
      if (event.matches && timeoutRef.current !== null) finishSplash();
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
        <div className="brand-splash-wordmark" aria-label="Kebab's Choice">
          {Array.from("Kebab's Choice").map((character, index) => (
            <span key={`${character}-${index}`} aria-hidden="true" style={{ animationDelay: `${250 + index * 16}ms` }}>
              {character === " " ? "\u00a0" : character}
            </span>
          ))}
        </div>
        <div className="brand-splash-label">POS SYSTEM</div>
        <span className="brand-splash-dot" aria-hidden="true" />
      </div>
    </div>
  );
}