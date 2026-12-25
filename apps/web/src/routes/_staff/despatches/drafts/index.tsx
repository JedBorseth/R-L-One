import { createFileRoute, redirect } from "@tanstack/react-router";

/** The draft notes are a tab of Shipping: where "Drafts" in a draft's breadcrumb goes. */
export const Route = createFileRoute("/_staff/despatches/drafts/")({
  beforeLoad: () => {
    throw redirect({ to: "/despatch", search: { tab: "drafts" }, replace: true });
  },
});
