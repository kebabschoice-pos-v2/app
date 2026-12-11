import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { KebabsChoicePOSApp } from "@/components/kebabschoicepos/KebabsChoicePOSApp";

export const Route = createFileRoute("/_authenticated/pos/maintenance")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Perbaikan & Pengajuan | KebabsChoicePOS" },
      { name: "description", content: "Laporan kerusakan dan pengajuan pembelian outlet." },
    ],
  }),
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const effective = await resolveEffectiveSession();
    if (!effective?.user?.id) throw redirect({ to: "/login/pos" });
  },
  component: () => <KebabsChoicePOSApp page="pos-maintenance" />,
});
