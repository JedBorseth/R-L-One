import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Located stock is the By warehouse bin view of Stock by location now
 * (docs/orderline-departures.md, "One stock by location screen"); this keeps old links working.
 */
export const Route = createFileRoute("/_staff/stock/located")({
  beforeLoad: ({ search }) => {
    const old = search as Record<string, unknown>;
    const keep = (key: string) => (typeof old[key] === "string" ? { [key]: old[key] } : {});
    throw redirect({
      to: "/stock/locations",
      search: { view: "bin", ...keep("stock"), ...keep("warehouse"), ...keep("location") },
      replace: true,
    });
  },
});
