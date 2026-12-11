import { createFileRoute, redirect } from "@tanstack/react-router";

/** The machine schedule is a tab of /production; this keeps old links working. */
export const Route = createFileRoute("/_staff/schedule")({
  beforeLoad: () => {
    throw redirect({ to: "/production", search: { view: "schedule" }, replace: true });
  },
});
