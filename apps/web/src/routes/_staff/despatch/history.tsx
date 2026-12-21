import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Shipping history is the By shipped line view of BOLs now (docs/departures.md, "One BOLs
 * screen"); this keeps old links working, filters and all. `/despatches` drops what it doesn't
 * know.
 */
export const Route = createFileRoute("/_staff/despatch/history")({
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/despatches", search: { ...search, view: "lines" }, replace: true });
  },
});
