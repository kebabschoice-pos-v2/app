export const ANDROID_BACK_EXIT_CONFIRMATION_MS = 2000;

export type AndroidBackAction =
  | { type: "close-overlay" }
  | { type: "history-back" }
  | { type: "navigate"; to: "/" | "/pos" | "/dashboard" }
  | { type: "warn_exit" }
  | { type: "exit" };

export interface AndroidBackContext {
  pathname: string;
  hasOpenOverlay: boolean;
  isHqSubPage: boolean;
  canGoBack: boolean;
  lastBackAt: number | null;
  now: number;
}

export function resolveAndroidBackAction({
  pathname,
  hasOpenOverlay,
  isHqSubPage,
  canGoBack,
  lastBackAt,
  now,
}: AndroidBackContext): AndroidBackAction {
  const pathWithoutQuery = pathname.split(/[?#]/, 1)[0] ?? "";
  const normalizedPath = pathWithoutQuery.replace(/\/+$/, "") || "/";

  if (hasOpenOverlay) {
    return { type: "close-overlay" };
  }

  if (normalizedPath === "/login/pos" || normalizedPath === "/login/hq") {
    return { type: "navigate", to: "/" };
  }

  if (normalizedPath.startsWith("/pos/")) {
    return { type: "navigate", to: "/pos" };
  }

  if (normalizedPath === "/" || normalizedPath === "/pos" || normalizedPath === "/dashboard") {
    const isSecondBackWithinWindow =
      lastBackAt !== null &&
      now >= lastBackAt &&
      now - lastBackAt <= ANDROID_BACK_EXIT_CONFIRMATION_MS;

    return isSecondBackWithinWindow ? { type: "exit" } : { type: "warn_exit" };
  }

  if (isHqSubPage) {
    return canGoBack ? { type: "history-back" } : { type: "navigate", to: "/dashboard" };
  }

  return canGoBack ? { type: "history-back" } : { type: "navigate", to: "/" };
}

const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-vaul-drawer]';

export function getTopmostOpenOverlay(): HTMLElement | null {
  if (typeof document === "undefined") return null;

  const overlays = Array.from(document.querySelectorAll<HTMLElement>(OPEN_OVERLAY_SELECTOR))
    .map((element, index) => {
      const style = window.getComputedStyle(element);
      const zIndex = Number.parseInt(style.zIndex, 10);
      return {
        element,
        index,
        zIndex: Number.isNaN(zIndex) ? 0 : zIndex,
        visible:
          element.getClientRects().length > 0 &&
          style.display !== "none" &&
          style.visibility !== "hidden",
      };
    })
    .filter((overlay) => overlay.visible)
    .sort((left, right) => left.zIndex - right.zIndex || left.index - right.index);

  return overlays.at(-1)?.element ?? null;
}

export function dispatchEscapeToOverlay(overlay: HTMLElement): void {
  overlay.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}