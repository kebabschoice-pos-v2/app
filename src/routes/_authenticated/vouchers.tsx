import { createFileRoute, redirect } from "@tanstack/react-router";
import { checkHQRouteAccess } from "@/integrations/supabase/role-resolver";
import { KebabsChoicePOSApp } from "@/components/kebabschoicepos/KebabsChoicePOSApp";

export const Route = createFileRoute("/_authenticated/vouchers")({
  head: () => ({
    meta: [{ title: "Voucher & Promo | KebabsChoicePOS" }],
  }),
  beforeLoad: async () => {
    const access = await checkHQRouteAccess("vouchers");
    if (!access.allowed) throw redirect({ to: access.redirectTo });
  },
  component: () => <KebabsChoicePOSApp page="vouchers" />,
});
