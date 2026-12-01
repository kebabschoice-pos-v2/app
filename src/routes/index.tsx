import { createFileRoute, redirect, isRedirect } from "@tanstack/react-router";
import { LandingPage } from "@/components/kebabschoicepos/LandingPage";
import { Capacitor } from "@capacitor/core";
import {
  resolveEffectiveSession,
  hasSavedCashierSession,
} from "@/integrations/supabase/auth-guard";

export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    try {
      const isNative =
        Capacitor.isNativePlatform() ||
        Boolean((window as any).Capacitor?.isNativePlatform?.());

      if (isNative) {
        const effectiveSession = await resolveEffectiveSession();
        const isValidSession = Boolean(effectiveSession?.user?.id);

        if (isValidSession) {
          throw redirect({ to: "/pos" });
        } else {
          // Pastikan sinkronisasi: hasSavedCashierSession() juga false bila sesi efektif null
          void hasSavedCashierSession();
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
