import { createFileRoute, redirect } from "@tanstack/react-router";

/** A works order's page is /production/$woNo; this keeps old links working. */
export const Route = createFileRoute("/_staff/jobs/$woNo")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/production/$woNo", params: { woNo: params.woNo }, replace: true });
  },
});
