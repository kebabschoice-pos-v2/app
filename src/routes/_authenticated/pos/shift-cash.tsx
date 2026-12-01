import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { KebabsChoicePOSApp } from "@/components/kebabschoicepos/KebabsChoicePOSApp";

export const Route = createFileRoute("/_authenticated/pos/shift-cash")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Shift & Cash | KebabsChoicePOS" },
      {
        name: "description",
        content: "Opening shift kasir, mutasi kas, dan rekonsiliasi kasir POS.",
      },
    ],
  }),
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const effective = await resolveEffectiveSession();
    if (!effective?.user?.id) throw redirect({ to: "/login/pos" });
  },
  component: () => <KebabsChoicePOSApp page="pos-shift-cash" />,
});
