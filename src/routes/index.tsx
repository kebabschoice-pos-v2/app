import { createFileRoute, redirect } from "@tanstack/react-router";
import { LandingPage } from "@/components/kebabschoicepos/LandingPage";
import { Capacitor } from "@capacitor/core";
import { hasSavedCashierSession } from "@/integrations/supabase/auth-guard";

export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const isNative =
      Capacitor.isNativePlatform() ||
      Boolean((window as any).Capacitor?.isNativePlatform?.());

    if (isNative) {
      if (hasSavedCashierSession()) {
        throw redirect({ to: "/pos" });
      } else {
        throw redirect({ to: "/login/pos" });
      }
    }
  },
  component: LandingPage,
});
