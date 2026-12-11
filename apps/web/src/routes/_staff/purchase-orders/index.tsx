import { createFileRoute, redirect } from "@tanstack/react-router";

/** Purchase orders moved to /purchasing; this keeps old links working. */
export const Route = createFileRoute("/_staff/purchase-orders/")({
  beforeLoad: () => {
    throw redirect({ to: "/purchasing", replace: true });
  },
});
