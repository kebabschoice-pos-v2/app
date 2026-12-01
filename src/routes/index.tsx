import { createFileRoute, redirect, isRedirect } from "@tanstack/react-router";
import { LandingPage } from "@/components/kebabschoicepos/LandingPage";
import { Capacitor } from "@capacitor/core";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { checkActiveLoginRedirect } from "@/integrations/supabase/role-resolver";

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
        if (effectiveSession?.user?.id) {
          const targetRoute = await checkActiveLoginRedirect();
          throw redirect({ to: (targetRoute || "/pos") as any });
        }
        // Belum login di tablet native: JANGAN paksa redirect ke /login/pos!
        // Biarkan menampilkan halaman pilihan portal (Masuk POS Kasir & Masuk HQ Owner)
        // agar tombol "Kembali" dari /login/pos maupun /login/hq berfungsi mulus tanpa mental.
        return;
      }
    } catch (err: any) {
      if (isRedirect(err)) {
        throw err;
      }
      console.warn("[routes/index] Native beforeLoad check warning:", err);
    }
  },
  component: LandingPage,
});
