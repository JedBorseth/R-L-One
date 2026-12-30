import { createFileRoute, redirect } from "@tanstack/react-router";

/** Lines are added on the order's own page: this address, from before that, opens them there. */
export const Route = createFileRoute("/_staff/orders/$orderNo_/add-lines")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/orders/$orderNo",
      params: { orderNo: params.orderNo },
      search: { add: true },
      replace: true,
    });
  },
});
