import { createFileRoute, redirect, isRedirect } from "@tanstack/react-router";
import { LandingPage } from "@/components/kebabschoicepos/LandingPage";
import { Capacitor } from "@capacitor/core";
import { hasSavedCashierSession } from "@/integrations/supabase/auth-guard";

export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    try {
      const isNative =
        Capacitor.isNativePlatform() ||
        Boolean((window as any).Capacitor?.isNativePlatform?.());

      if (isNative) {
        let hasSession = false;
        try {
          hasSession = hasSavedCashierSession();
        } catch {
          hasSession = false;
        }

        if (hasSession) {
          throw redirect({ to: "/pos" });
        } else {
          throw redirect({ to: "/login/pos" });
        }
      }
    } catch (err: any) {
      if (isRedirect(err)) {
        throw err;
      }
      console.warn("[routes/index] Native beforeLoad redirection error:", err);
      throw redirect({ to: "/login/pos" });
    }
  },
  component: LandingPage,
});
