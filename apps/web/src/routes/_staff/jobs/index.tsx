import { createFileRoute, redirect } from "@tanstack/react-router";

/** Works orders moved to /production; this keeps old links working. */
export const Route = createFileRoute("/_staff/jobs/")({
  beforeLoad: () => {
    throw redirect({ to: "/production", replace: true });
  },
});
