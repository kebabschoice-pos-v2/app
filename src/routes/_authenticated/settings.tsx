import { createFileRoute } from "@tanstack/react-router";
import { KebabsChoicePOSApp } from "@/components/kebabschoicepos/KebabsChoicePOSApp";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Pengaturan HQ | KebabsChoicePOS" },
      {
        name: "description",
        content: "Kelola pengaturan aplikasi HQ, notifikasi, suara, dan perangkat.",
      },
    ],
  }),
  component: () => <KebabsChoicePOSApp page="profile" />,
});
