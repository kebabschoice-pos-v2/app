import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { KebabsChoicePOSApp } from "@/components/kebabschoicepos/KebabsChoicePOSApp";

export const Route = createFileRoute("/_authenticated/pos/inventory")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Inventaris Outlet | KebabsChoicePOS" },
      { name: "description", content: "Monitoring stok bahan dan permintaan pasokan ke HQ." },
    ],
  }),
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const effective = await resolveEffectiveSession();
    if (!effective?.user?.id) throw redirect({ to: "/login/pos" });
  },
  component: () => <KebabsChoicePOSApp page="pos-inventory" />,
});
