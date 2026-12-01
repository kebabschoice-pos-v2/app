import { createFileRoute, redirect } from "@tanstack/react-router";
import { AuthExperience } from "@/components/kebabschoicepos/AuthExperience";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";

export const Route = createFileRoute("/login/pos")({
  ssr: false,
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const effective = await resolveEffectiveSession();
    if (effective?.user?.id) {
      throw redirect({ to: "/pos" });
    }
  },
  component: () => <AuthExperience loginType="pos" />,
});
