import { createFileRoute, redirect } from "@tanstack/react-router";
import { toOrderTabLinks, toOrderTabsFor } from "@/components/purchasing/to-order-links";

/** Opens on the first of the "To order" tabs the user may open (Trello card 117). */
export const Route = createFileRoute("/_staff/to-order/")({
  beforeLoad: ({ context }) => {
    const [first = "rolls"] = toOrderTabsFor(context.user.permissions);
    throw redirect({ ...toOrderTabLinks[first].link, replace: true });
  },
});
