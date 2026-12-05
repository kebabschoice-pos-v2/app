import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { Capacitor } from "@capacitor/core";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { WhatsNewModal } from "@/components/ui/WhatsNewModal";

function AuthenticatedLayout() {
  return (
    <>
      <Outlet />
      <WhatsNewModal autoOpen />
    </>
  );
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    if (typeof window === "undefined") return;
    const effective = await resolveEffectiveSession();
    if (!effective?.user?.id) {
      const isNative =
        Capacitor.isNativePlatform() ||
        Boolean((window as any).Capacitor?.isNativePlatform?.());
      const pathname = location?.pathname || window.location.pathname || "";
      const isPosRoute = pathname === "/pos" || pathname.startsWith("/pos/");
      throw redirect({ to: isNative || isPosRoute ? "/login/pos" : "/auth" });
    }
    return { user: effective.user };
  },
  component: AuthenticatedLayout,
});
