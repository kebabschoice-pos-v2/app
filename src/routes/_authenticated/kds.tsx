import { createFileRoute } from "@tanstack/react-router";
import { KdsDisplayPage } from "@/pages/KdsDisplayPage";

export const Route = createFileRoute("/_authenticated/kds")({
  ssr: false,
  head: () => ({
    meta: [{ title: "KDS | KebabsChoicePOS" }],
  }),
  component: () => <KdsDisplayPage />,
});
