import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveEffectiveSession } from "@/integrations/supabase/auth-guard";
import { KebabsChoicePOSApp } from "@/components/kebabschoicepos/KebabsChoicePOSApp";

export const Route = createFileRoute("/_authenticated/pos/attendance-history")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Riwayat Absensi | KebabsChoicePOS" },
      { name: "description", content: "Riwayat kehadiran karyawan POS." },
    ],
  }),
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const effective = await resolveEffectiveSession();
    if (!effective?.user?.id) throw redirect({ to: "/login/pos" });
  },
  component: () => <KebabsChoicePOSApp page="pos-attendance-history" />,
});
