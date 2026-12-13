import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getReduceMotionPreference } from "@/lib/pos-motion";
import {
  BRAND_SPLASH_DURATION_MS,
  BRAND_SPLASH_LOGO_SRC,
  BRAND_SPLASH_PREVIEW_EVENT,
  claimBrandSplash,
  markBrandSplashComplete,
} from "@/lib/brand-splash";

function playBrandSplashSound(): AudioContext | null {
  if (typeof window === "undefined") return null;

  const AudioContextConstructor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextConstructor) return null;

  try {
    const context = new AudioContextConstructor();
    const playTone = (
      frequency: number,
      startAt: number,
      duration: number,
      volume: number,
      type: OscillatorType,
      endFrequency = frequency,
    ) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, startAt);
      if (endFrequency !== frequency) {
        oscillator.frequency.exponentialRampToValueAtTime(endFrequency, startAt + duration);
      }
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + duration + 0.01);
    };
    const scheduleSounds = () => {
      if (context.state !== "running") return;
      const start = context.currentTime + 0.04;
      playTone(420, start + 0.17, 0.13, 0.055, "sine", 115);
      playTone(330, start + 0.48, 0.12, 0.045, "sine", 105);
      playTone(523.25, start + 1.52, 0.3, 0.045, "triangle");
      playTone(659.25, start + 1.71, 0.34, 0.04, "triangle");
    };

    if (context.state === "running") {
      scheduleSounds();
    } else {
      void context
        .resume()
        .then(scheduleSounds)
        .catch(() => {});
    }
    return context;
  } catch {
    return null;
  }
}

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
 * Tampilan sengaja 100% bersih: latar hijau brand penuh (#15803D), logo,
 * dan wordmark di tengah. Animasi terdiri dari spring, kilau, lalu hold.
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
  const audioContextRef = useRef<AudioContext | null>(null);

  const clearTimer = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      void audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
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
      audioContextRef.current = playBrandSplashSound();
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
      <div className="brand-splash-lockup" aria-label="Kebab's Choice">
        <img className="brand-splash-logo" src={BRAND_SPLASH_LOGO_SRC} alt="" />
        <span className="brand-splash-wordmark">Kebab's Choice</span>
      </div>
    </div>
  );
}
