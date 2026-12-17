import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Capacitor } from "@capacitor/core";
import { getReduceMotionPreference } from "@/lib/pos-motion";
import {
  BRAND_SPLASH_DURATION_MS,
  BRAND_SPLASH_LOGO_SRC,
  BRAND_SPLASH_SKIP_AFTER_MS,
  claimBrandSplash,
  markBrandSplashComplete,
} from "@/lib/brand-splash";

const EXIT_MS = 350;
const GOOEY_CUTOFF_MS = 1200;
const PARTICLE_COUNT = 18;
const POS_LETTERS = "POS SYSTEM".split("");

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function remap(timeMs: number, start: number, end: number): number {
  if (end <= start) return timeMs >= start ? 1 : 0;
  return clamp01((timeMs - start) / (end - start));
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function easeOutBack(t: number, overshoot = 1.4): number {
  const c = overshoot + 1;
  return 1 + c * (t - 1) ** 3 + overshoot * (t - 1) ** 2;
}

function easeOutElastic(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const p = 0.35;
  return 2 ** (-10 * t) * Math.sin(((t - p / 4) * (2 * Math.PI)) / p) + 1;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getDevicePixelRatio(): number {
  if (typeof window === "undefined") return 1;
  return Math.min(2, window.devicePixelRatio || 1);
}

interface Particle {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  vx: number;
  vy: number;
  phase: number;
}

function createParticles(width: number, height: number): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    particles.push({
      x: Math.random() * width,
      y: Math.random() * height,
      radius: 4 + Math.random() * 14,
      alpha: 0.08 + Math.random() * 0.22,
      vx: (Math.random() - 0.5) * 0.12,
      vy: -0.04 - Math.random() * 0.08,
      phase: Math.random() * Math.PI * 2,
    });
  }
  return particles;
}

interface PearlOrb {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

function computePearls(timeMs: number): { pearls: PearlOrb[]; sonar: number; sonarOpacity: number } {
  const appear = easeOutBack(remap(timeMs, 0, 420));
  const split = remap(timeMs, 480, 820);
  const merge = remap(timeMs, 780, 1120);
  const splitEase = easeOutCubic(split);
  const mergeEase = easeOutCubic(merge);

  const baseScale = 0.15 + appear * 0.85;
  const spread = splitEase * (1 - mergeEase) * 42;
  const arcY = Math.sin(splitEase * Math.PI) * (1 - mergeEase) * -28;

  const single: PearlOrb = { x: 0, y: 0, scale: baseScale, opacity: appear };
  if (splitEase <= 0.02) {
    return {
      pearls: [single],
      sonar: 0.4 + appear * 0.9,
      sonarOpacity: appear * 0.45 * (1 - splitEase),
    };
  }

  const midScale = baseScale * (0.82 + mergeEase * 0.18);
  const leftX = -spread * (1 - mergeEase * 0.5);
  const rightX = spread * (1 - mergeEase * 0.5);
  const y = arcY * (1 - mergeEase);

  return {
    pearls: [
      { x: leftX, y, scale: midScale, opacity: appear },
      { x: rightX, y, scale: midScale, opacity: appear },
    ],
    sonar: 1 + splitEase * 0.6,
    sonarOpacity: 0.25 * (1 - mergeEase),
  };
}

function computeLogoScale(timeMs: number): number {
  if (timeMs < 1100) return 0.74;
  const p = easeOutElastic(remap(timeMs, 1100, 1650));
  return 0.74 + p * 0.26;
}

function computeLogoShift(timeMs: number, stackVertical: boolean): { x: number; y: number } {
  if (timeMs < 1650) return { x: 0, y: 0 };
  const p = easeOutCubic(remap(timeMs, 1650, 2150));
  if (stackVertical) return { x: 0, y: -p * 28 };
  return { x: -p * 52, y: 0 };
}

function computeDividerHeight(timeMs: number, stackVertical: boolean): number {
  if (timeMs < 1720) return 0;
  const p = easeOutCubic(remap(timeMs, 1720, 2100));
  return stackVertical ? p * 48 : p * 72;
}

function letterProgress(timeMs: number, index: number): number {
  const start = 1780 + index * 35;
  return easeOutCubic(remap(timeMs, start, start + 280));
}

function computePhaseOpacity(timeMs: number, start: number, end: number): number {
  const inP = easeOutCubic(remap(timeMs, start, start + 180));
  const outP = 1 - easeOutCubic(remap(timeMs, end - 220, end));
  return clamp01(inP * outP);
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  particles: Particle[],
  width: number,
  height: number,
  timeMs: number,
) {
  ctx.clearRect(0, 0, width, height);
  for (const particle of particles) {
    particle.x += particle.vx;
    particle.y += particle.vy;
    if (particle.x < -20) particle.x = width + 20;
    if (particle.x > width + 20) particle.x = -20;
    if (particle.y < -20) particle.y = height + 20;
    if (particle.y > height + 20) particle.y = -20;

    const pulse = 0.65 + 0.35 * Math.sin(timeMs * 0.0012 + particle.phase);
    const gradient = ctx.createRadialGradient(
      particle.x,
      particle.y,
      0,
      particle.x,
      particle.y,
      particle.radius,
    );
    gradient.addColorStop(0, `rgba(255,255,255,${particle.alpha * pulse})`);
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Forest Noir Luxury Opening — sekali per cold-launch, non-blocking di atas App root.
 */
export function LuxurySplashScreen() {
  const [visible, setVisible] = useState(false);
  const [frame, setFrame] = useState(0);
  const [exiting, setExiting] = useState(false);
  const [stackVertical, setStackVertical] = useState(false);
  const [showGooey, setShowGooey] = useState(true);

  const rafRef = useRef<number | null>(null);
  const startRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<Particle[] | null>(null);
  const skipEnabledRef = useRef(false);
  const finishingRef = useRef(false);
  const exitStartedRef = useRef(false);

  const finishSplash = useCallback(() => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    particlesRef.current = null;
    markBrandSplashComplete();
    setVisible(false);
    setExiting(false);
    setShowGooey(false);
  }, []);

  const beginExit = useCallback(() => {
    exitStartedRef.current = true;
    setExiting(true);
    window.setTimeout(() => finishSplash(), EXIT_MS);
  }, [finishSplash]);

  const handleSkip = useCallback(() => {
    if (!skipEnabledRef.current || finishingRef.current) return;
    beginExit();
  }, [beginExit]);

  useLayoutEffect(() => {
    if (getReduceMotionPreference() || prefersReducedMotion()) {
      markBrandSplashComplete();
      return;
    }
    if (!claimBrandSplash()) return;

    setStackVertical(window.matchMedia("(max-width: 640px)").matches);
    setVisible(true);
    setFrame(0);
    setExiting(false);
    setShowGooey(true);
    finishingRef.current = false;
    exitStartedRef.current = false;
    skipEnabledRef.current = false;
    startRef.current = null;

    const canvas = canvasRef.current;
    if (canvas) {
      const dpr = getDevicePixelRatio();
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      particlesRef.current = createParticles(w, h);
    }

    const tick = (now: number) => {
      if (startRef.current === null) startRef.current = now;
      const elapsed = now - startRef.current;

      if (elapsed >= BRAND_SPLASH_SKIP_AFTER_MS) skipEnabledRef.current = true;
      if (elapsed >= GOOEY_CUTOFF_MS) setShowGooey((prev) => (prev ? false : prev));

      const canvasEl = canvasRef.current;
      const particles = particlesRef.current;
      if (canvasEl && particles) {
        const ctx = canvasEl.getContext("2d");
        if (ctx) {
          drawParticles(ctx, particles, window.innerWidth, window.innerHeight, elapsed);
        }
      }

      setFrame(Math.floor(elapsed));

      if (elapsed >= BRAND_SPLASH_DURATION_MS - EXIT_MS && !exitStartedRef.current) {
        exitStartedRef.current = true;
        beginExit();
      }

      if (elapsed < BRAND_SPLASH_DURATION_MS + 80) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        finishSplash();
      }
    };

    rafRef.current = requestAnimationFrame(tick);

    if (Capacitor.isNativePlatform()) {
      const splash = (Capacitor as unknown as { Plugins?: { SplashScreen?: { hide?: () => Promise<void> } } })
        .Plugins?.SplashScreen;
      void splash?.hide?.().catch(() => {});
    }

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!visible) return null;

  const t = frame;
  const logoScale = computeLogoScale(t);
  const logoShift = computeLogoShift(t, stackVertical);
  const dividerSize = computeDividerHeight(t, stackVertical);
  const flareOpacity = computePhaseOpacity(t, 1080, 1640);
  const ringScale = 0.55 + easeOutCubic(remap(t, 1120, 1580)) * 0.85;
  const metaStart = 1780 + POS_LETTERS.length * 35 + 120;
  const metaProgress = easeOutCubic(remap(t, metaStart, metaStart + 420));
  const shimmer = 0.35 + 0.25 * Math.sin(t * 0.006);
  const exitProgress = exiting ? 1 : 0;

  const { pearls, sonar, sonarOpacity } = computePearls(t);
  const showPearlPhase = t < 1180;
  const showLogo = t >= 1080;
  const showMeta = t >= 1650;

  const titleTracking = 0.34 - easeOutCubic(remap(t, 1780, 2400)) * 0.12;

  const overlayStyle: CSSProperties = {
    opacity: exiting ? 0 : 1,
    transform: exiting ? "scale(1.03) translateZ(0)" : "scale(1) translateZ(0)",
    transition: exiting ? `opacity ${EXIT_MS}ms cubic-bezier(0.4,0,1,1), transform ${EXIT_MS}ms cubic-bezier(0.4,0,1,1)` : undefined,
  };

  return (
    <div
      className="luxury-splash-screen"
      style={overlayStyle}
      role="presentation"
      aria-hidden={exiting}
      onPointerDown={handleSkip}
    >
      <div className="luxury-splash-vignette" aria-hidden />
      <div className="luxury-splash-grid" aria-hidden />
      <hr className="luxury-splash-aurora luxury-splash-aurora--a" aria-hidden />
      <hr className="luxury-splash-aurora luxury-splash-aurora--b" aria-hidden />
      <hr className="luxury-splash-aurora luxury-splash-aurora--c" aria-hidden />

      <canvas ref={canvasRef} className="luxury-splash-canvas" aria-hidden />

      {showGooey ? (
        <svg className="luxury-splash-filters" aria-hidden>
          <defs>
            <filter id="luxury-splash-gooey">
              <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="blur" />
              <feColorMatrix
                in="blur"
                mode="matrix"
                values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -14"
                result="goo"
              />
              <feComposite in="SourceGraphic" in2="goo" operator="atop" />
            </filter>
          </defs>
        </svg>
      ) : null}

      {showPearlPhase ? (
        <div
          className="luxury-splash-pearl-stage"
          style={{ filter: showGooey ? "url(#luxury-splash-gooey)" : undefined }}
        >
          <span
            className="luxury-splash-sonar"
            style={{
              transform: `scale(${sonar}) translateZ(0)`,
              opacity: sonarOpacity,
            }}
          />
          {pearls.map((pearl, index) => (
            <span
              key={index}
              className="luxury-splash-pearl"
              style={{
                transform: `translate(${pearl.x}px, ${pearl.y}px) scale(${pearl.scale}) translateZ(0)`,
                opacity: pearl.opacity,
              }}
            />
          ))}
        </div>
      ) : null}

      {showLogo ? (
        <div
          className={`luxury-splash-brand ${stackVertical ? "luxury-splash-brand--stack" : ""}`}
          style={{
            opacity: exitProgress ? 1 - exitProgress * 0.2 : 1,
          }}
        >
          <div
            className="luxury-splash-logo-wrap"
            style={{
              transform: `translate(${logoShift.x}px, ${logoShift.y}px) scale(${logoScale}) translateZ(0)`,
              filter: `drop-shadow(0 12px 28px rgba(0,0,0,${0.35 + shimmer * 0.15}))`,
            }}
          >
            <span
              className="luxury-splash-flare"
              style={{ opacity: flareOpacity, transform: `scale(${ringScale}) translateZ(0)` }}
            />
            <span
              className="luxury-splash-impact-ring"
              style={{ opacity: flareOpacity * 0.85, transform: `scale(${ringScale}) translateZ(0)` }}
            />
            <img
              className="luxury-splash-logo"
              src={BRAND_SPLASH_LOGO_SRC}
              alt="Kebab's Choice"
              draggable={false}
            />
          </div>

          {showMeta ? (
            <div
              className={`luxury-splash-meta ${stackVertical ? "luxury-splash-meta--stack" : ""}`}
            >
              <span
                className={`luxury-splash-divider ${stackVertical ? "luxury-splash-divider--horizontal" : ""}`}
                style={
                  stackVertical
                    ? { width: `${dividerSize}%`, opacity: dividerSize > 0 ? 1 : 0 }
                    : { height: `${dividerSize}%`, opacity: dividerSize > 0 ? 1 : 0 }
                }
              />
              <div className="luxury-splash-copy">
                <div
                  className="luxury-splash-title"
                  aria-label="POS SYSTEM"
                  style={{ letterSpacing: `${titleTracking}em` }}
                >
                  {POS_LETTERS.map((letter, index) => {
                    const progress = letterProgress(t, index);
                    return (
                      <span
                        key={`${letter}-${index}`}
                        className="luxury-splash-letter"
                        style={{
                          transform: `translateY(${(1 - progress) * 110}%) translateZ(0)`,
                          opacity: progress,
                        }}
                      >
                        {letter === " " ? " " : letter}
                      </span>
                    );
                  })}
                </div>
                <div
                  className="luxury-splash-subline"
                  style={{
                    opacity: metaProgress,
                    transform: `translateY(${(1 - metaProgress) * 12}px) translateZ(0)`,
                  }}
                >
                  <span className="luxury-splash-dot" />
                  <span className="luxury-splash-sublabel">SMART OUTLET EDITION</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}