import { createFileRoute, Link } from "@tanstack/react-router";
import { DownloadIcon, PrinterIcon, TabletIcon } from "lucide-react";
import { ExpectedDeliveriesView } from "@/components/purchasing/expected/expected-deliveries-view";
import { Button } from "@/components/ui/button";
import { code, literal, searchParams, string } from "@/lib/search-params";

export const Route = createFileRoute("/_staff/expected-deliveries/")({
  validateSearch: searchParams({
    /** The list (default), or the calendar by week or month. */
    view: literal(["week", "month"] as const),
    /** Kinds shown, comma-separated ("sheets,boxes"); sheets alone when not given. */
    kinds: string,
    supplier: code,
    /** How lines sort inside each day; ETA when not given. */
    sort: literal(["supplier", "po", "jobRun"] as const),
  }),
  component: ExpectedDeliveriesPage,
});

/**
 * Purchasing → Expected deliveries (Trello card gzqTGmMy): what is still to arrive, by day,
 * so the office can plan and forklift drivers know roughly when sheets are coming.
 */
function ExpectedDeliveriesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ExpectedDeliveriesView
      search={search}
      setSearch={(patch) =>
        void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
      }
      headerActions={(onExport) => (
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="outline" asChild>
            <Link to="/expected-deliveries/forklift">
              <TabletIcon />
              Forklift view
            </Link>
          </Button>
          <Button variant="outline" onClick={onExport}>
            <DownloadIcon />
            Export CSV
          </Button>
          <Button variant="outline" onClick={() => window.print()}>
            <PrinterIcon />
            Print
          </Button>
        </div>
      )}
    />
  );
}
