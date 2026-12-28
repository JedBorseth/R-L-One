import { createFileRoute, redirect } from "@tanstack/react-router";
import { toOrderTabLinks, toOrderTabsFor } from "@/components/purchasing/to-order-links";

/**
 * The "To order" page opens on the first of its tabs the user may open (Trello card 117). Each
 * tab is the screen that already did the job, at its own address.
 */
export const Route = createFileRoute("/_staff/to-order/")({
  beforeLoad: ({ context }) => {
    const [first = "rolls"] = toOrderTabsFor(context.user.permissions);
    throw redirect({ ...toOrderTabLinks[first].link, replace: true });
  },
});
