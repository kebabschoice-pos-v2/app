import { createFileRoute, redirect } from "@tanstack/react-router";
import { AuthExperience } from "@/components/kebabschoicepos/AuthExperience";
import { checkActiveLoginRedirect } from "@/integrations/supabase/role-resolver";

export const Route = createFileRoute("/login/pos")({
  ssr: false,
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const target = await checkActiveLoginRedirect("pos");
    if (target) throw redirect({ to: target as any });
  },
  component: () => <AuthExperience loginType="pos" />,
});
