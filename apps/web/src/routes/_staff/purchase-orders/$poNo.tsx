import { createFileRoute, redirect } from "@tanstack/react-router";

/** A purchase order's page is /purchasing/$poNo; this keeps old links working. */
export const Route = createFileRoute("/_staff/purchase-orders/$poNo")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/purchasing/$poNo", params: { poNo: params.poNo }, replace: true });
  },
});
