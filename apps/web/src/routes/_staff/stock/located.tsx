import { createFileRoute, redirect } from "@tanstack/react-router";

/** Keeps old links working (docs/departures.md, "One stock by location screen"). */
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
