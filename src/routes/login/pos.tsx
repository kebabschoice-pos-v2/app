import { createFileRoute, redirect } from "@tanstack/react-router";
import { AuthExperience } from "@/components/kebabschoicepos/AuthExperience";
import {
  resolveEffectiveSession,
  isLoginVerificationInProgress,
} from "@/integrations/supabase/auth-guard";
import { checkActiveLoginRedirect } from "@/integrations/supabase/role-resolver";

export const Route = createFileRoute("/login/pos")({
  ssr: false,
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    if (isLoginVerificationInProgress()) return;

    const effective = await resolveEffectiveSession();
    if (effective?.user?.id) {
      const target = await checkActiveLoginRedirect("pos");
      throw redirect({ to: (target || "/pos") as any });
    }
  },
  component: () => <AuthExperience loginType="pos" />,
});
