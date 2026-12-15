import { ClientOnly, createFileRoute, Link, redirect } from "@tanstack/react-router";
import { CalendarRangeIcon } from "lucide-react";
import { Page, PageHeader } from "@/components/app/page";
import { JobsSkeleton, JobsView } from "@/components/production/jobs-view";
import { Button } from "@/components/ui/button";
import { boolean, searchParams, string } from "@/lib/search-params";

/** `late` lists only outstanding jobs past their due date (the dashboard links here). */
const productionSearch = searchParams({
  late: boolean,
  view: string,
  /**
   * Finished jobs with nothing booked to stock, which the dashboard links to. The list's filter
   * for it comes with the "to book to stock" list (docs/quote-to-invoice-gaps.md 5.3).
   */
  toStock: boolean,
});

export const Route = createFileRoute("/_staff/production/")({
  validateSearch: productionSearch,
  // The schedule tab moved to the planning board; old links land there.
  beforeLoad: ({ search }) => {
    if ((search as Record<string, unknown>).view === "schedule") {
      throw redirect({ to: "/planning", replace: true });
    }
  },
  component: ProductionPage,
});

function ProductionPage() {
  const { late } = Route.useSearch();
  return (
    <Page>
      <PageHeader
        title="Production"
        description="Jobs on the shop floor: what to print, what is running and what is done."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/planning">
              <CalendarRangeIcon />
              Planning board
            </Link>
          </Button>
        }
      />
      <ClientOnly fallback={<JobsSkeleton />}>
        <JobsView late={late ?? false} />
      </ClientOnly>
    </Page>
  );
}
