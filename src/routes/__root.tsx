import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  isLoginVerificationInProgress,
  registerSupabaseAuthConnectivityGuards,
  shouldIgnoreAuthRouterInvalidation,
} from "@/integrations/supabase/auth-guard";
import { I18nextProvider } from "react-i18next";
import i18n from "@/i18n/config";
import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { applyUiScale, hasExplicitUiScale } from "@/lib/theme";
import { initializeReduceMotionPreference } from "@/lib/pos-motion";
import { preloadCustomPosSounds } from "@/lib/pos-sound-engine";
import { UI_SCALE_BOOTSTRAP_INLINE } from "@/lib/ui-scale-bootstrap-inline";
import { LuxurySplashScreen } from "@/components/ui/LuxurySplashScreen";
import { toast } from "sonner";
import {
  ANDROID_BACK_EXIT_CONFIRMATION_MS,
  dispatchEscapeToOverlay,
  getTopmostOpenOverlay,
  resolveAndroidBackAction,
} from "@/lib/android-back-handler";
import { getUserRole, isHQRole as isHQRoleCheck } from "@/integrations/supabase/role-resolver";
import { resolveTenantScope } from "@/lib/tenant-scope";
import {
  attachPushNotificationRouter,
  isPushNotificationSupported,
  registerPushNotifications,
} from "@/services/push-notifications.service";

function NotFoundComponent() {
  return (
    <div className="flex min-h-app-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Halaman tidak ditemukan</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Halaman yang dicari tidak tersedia atau sudah dipindahkan.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Kembali
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: any; reset?: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  const errorSummary = error
    ? `${error?.name || "Error"}: ${error?.message || String(error)}`
    : "";

  return (
    <div className="flex min-h-app-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Halaman belum bisa dimuat
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Ada kendala sementara. Coba muat ulang atau kembali ke halaman masuk.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset?.();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Coba lagi
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Kembali
          </a>
        </div>
        {errorSummary && (
          <p className="mt-4 text-[11px] text-neutral-400 font-mono break-all line-clamp-2 select-all">
            {errorSummary}
          </p>
        )}
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "googlebot", content: "noindex, nofollow" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { title: "KebabsChoicePOS 2026" },
      {
        name: "description",
        content: "AI-powered POS dan business operating system untuk bisnis modern multi-cabang.",
      },
      { name: "author", content: "KebabsChoicePOS" },
      { name: "theme-color", content: "#1b4324" },
      { name: "color-scheme", content: "dark light" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "KebabsChoice" },
      { name: "application-name", content: "KebabsChoice POS" },
      { property: "og:title", content: "KebabsChoicePOS 2026" },
      {
        property: "og:description",
        content:
          "POS SaaS premium dengan AI assistant, transaksi pintar, inventori, CRM, dan analitik multi-cabang.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "preconnect",
        href: "https://fonts.googleapis.com",
      },
      {
        rel: "preconnect",
        href: "https://fonts.gstatic.com",
        crossOrigin: "anonymous",
      },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;600;700&family=Noto+Sans+Thai:wght@400;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico?v=2", type: "image/x-icon" },
      { rel: "icon", href: "/favicon-64.png?v=2", sizes: "64x64", type: "image/png" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png?v=2" },
      { rel: "manifest", href: "/manifest.json" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="id" dir="ltr" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{
if(typeof window!=="undefined"){if(window.Capacitor&&typeof window.Capacitor==="object"){window.Capacitor.Plugins=window.Capacitor.Plugins||{};}}
if(typeof window!=="undefined"&&window.crypto){if(typeof window.crypto.randomUUID!=="function"){window.crypto.randomUUID=function(){return"10000000-1000-4000-8000-100000000000".replace(/[018]/g,function(c){var r=(window.crypto.getRandomValues(new Uint8Array(1))[0]&15)>>(Number(c)/4);return(Number(c)^r).toString(16);});};}}else if(typeof window!=="undefined"&&!window.crypto){window.crypto={getRandomValues:function(arr){for(var i=0;i<arr.length;i++)arr[i]=Math.floor(Math.random()*256);return arr;},randomUUID:function(){return"xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,function(c){var r=Math.random()*16|0;var v=c==="x"?r:(r&0x3|0x8);return v.toString(16);});}};}
if(typeof Object.hasOwn!=="function"){Object.hasOwn=function(obj,prop){if(obj==null)throw new TypeError("Cannot convert undefined or null to object");return Object.prototype.hasOwnProperty.call(Object(obj),prop);};}
if(!Array.prototype.at){Array.prototype.at=function(n){n=Math.trunc(n)||0;if(n<0)n+=this.length;if(n<0||n>=this.length)return undefined;return this[n];};}
if(!String.prototype.replaceAll){String.prototype.replaceAll=function(search,replacement){if(search instanceof RegExp)return this.replace(search,replacement);return this.split(search).join(replacement);};}
if(typeof window!=="undefined"&&typeof window.structuredClone!=="function"){window.structuredClone=function(val){if(val===undefined)return undefined;return JSON.parse(JSON.stringify(val));};}
if(typeof window!=="undefined"&&typeof window.reportError==="function"){var origReportError=window.reportError;window.reportError=function(err){var msg=String((err&&(err.message||err.description))||err||"");if(msg.includes("418")||msg.toLowerCase().includes("hydration")){console.warn("[React 19 Hydration Recovered]",msg);return;}return origReportError.call(window,err);};}
${UI_SCALE_BOOTSTRAP_INLINE}
}catch(e){}})();`,
          }}
        />
      </head>
      <body suppressHydrationWarning>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  // Push Notification Native: router disuntikkan agar notifikasi yang diketuk
  // langsung membuka rute terkait (data.route) di POS maupun HQ.
  useEffect(() => {
    attachPushNotificationRouter(router);
  }, [router]);

  // Portal HQ memakai aplikasi ini dari browser/tablet: daftarkan perangkat
  // begitu sesi bisnis HQ aktif (POS mendaftar di KebabsChoicePOSApp).
  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      if (!isPushNotificationSupported()) return;
      try {
        const { data } = await supabase.auth.getSession();
        const user = data?.session?.user;
        if (!user?.id || cancelled) return;
        const role = await getUserRole(user.id);
        if (!isHQRoleCheck(role)) return;
        const scope = await resolveTenantScope({});
        if (!scope.businessId || cancelled) return;
        await registerPushNotifications({
          businessId: scope.businessId,
          outletId: scope.outletId || null,
          userId: user.id,
          portal: "hq",
          deviceLabel: "HQ",
        });
      } catch (err) {
        console.info("[push] registrasi portal HQ dilewati:", err);
      }
    };
    void sync();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "USER_UPDATED") void sync();
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let active = true;
    let removeBackButtonListener: (() => void) | null = null;
    let lastBackAt: number | null = null;

    void App.addListener("backButton", () => {
      const overlay = getTopmostOpenOverlay();
      const now = Date.now();
      const isHqSubPage = router.state.matches.some((match) =>
        match.routeId.startsWith("/_authenticated/"),
      );
      const action = resolveAndroidBackAction({
        pathname: router.state.location.pathname,
        hasOpenOverlay: overlay !== null,
        isHqSubPage,
        canGoBack: router.history.canGoBack(),
        lastBackAt,
        now,
      });

      if (action.type === "close-overlay") {
        if (overlay) dispatchEscapeToOverlay(overlay);
        lastBackAt = null;
      } else if (action.type === "navigate") {
        lastBackAt = null;
        void router.navigate({ to: action.to });
      } else if (action.type === "history-back") {
        lastBackAt = null;
        router.history.back();
      } else if (action.type === "warn_exit") {
        lastBackAt = now;
        toast.info("Tekan kembali sekali lagi untuk keluar aplikasi", {
          duration: ANDROID_BACK_EXIT_CONFIRMATION_MS,
        });
      } else {
        lastBackAt = null;
        void App.exitApp();
      }
    })
      .then((listener) => {
        if (!active) {
          void listener.remove();
          return;
        }
        removeBackButtonListener = () => {
          void listener.remove();
        };
      })
      .catch((error) => {
        console.warn("[android-back] Failed to register back button listener:", error);
      });

    return () => {
      active = false;
      removeBackButtonListener?.();
    };
  }, [router]);

  useEffect(() => {
    registerSupabaseAuthConnectivityGuards();
  }, []);

  useEffect(() => {
    applyUiScale();
    initializeReduceMotionPreference();
    void preloadCustomPosSounds();
    const handleResize = () => {
      if (!hasExplicitUiScale()) {
        applyUiScale();
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") {
        return;
      }
      if (isLoginVerificationInProgress()) {
        return;
      }
      if (shouldIgnoreAuthRouterInvalidation(event)) {
        return;
      }
      router.invalidate();
      if (event !== "SIGNED_OUT") {
        queryClient.invalidateQueries();
      }
    });

    return () => data.subscription.unsubscribe();
  }, [queryClient, router]);

  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <>
          <div id="app-scale-shell" className="min-h-app-screen w-full">
            <Outlet />
            <Toaster richColors position="top-center" offset={16} style={{ zIndex: 100 }} />
          </div>
          <LuxurySplashScreen />
        </>
      </I18nextProvider>
    </QueryClientProvider>
  );
}
