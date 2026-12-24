import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { KebabsChoicePOSApp } from "@/components/kebabschoicepos/KebabsChoicePOSApp";

export const Route = createFileRoute("/_authenticated/pos/profile")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Profil Kasir | KebabsChoicePOS" },
      {
        name: "description",
        content: "Informasi penugasan kasir, printer, bahasa, dan log aktivitas pada perangkat POS.",
      },
    ],
  }),
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const effective = await resolveEffectiveSession();
    if (!effective?.user?.id) throw redirect({ to: "/login/pos" });
  },
  component: () => <KebabsChoicePOSApp page="pos-profile" />,
});
