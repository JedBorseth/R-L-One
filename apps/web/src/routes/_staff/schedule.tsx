import { createFileRoute, redirect } from "@tanstack/react-router";

/** The machine schedule is the planning board now; this keeps old links working. */
export const Route = createFileRoute("/_staff/schedule")({
  beforeLoad: () => {
    throw redirect({ to: "/planning", replace: true });
  },
});
