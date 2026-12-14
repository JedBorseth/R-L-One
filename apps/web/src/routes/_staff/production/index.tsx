import { ClientOnly, createFileRoute, Link, redirect } from "@tanstack/react-router";
import { CalendarRangeIcon } from "lucide-react";
import { Page, PageHeader } from "@/components/app/page";
import { JobsSkeleton, JobsView } from "@/components/production/jobs-view";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_staff/production/")({
  // The schedule tab moved to the planning board; old links land there.
  beforeLoad: ({ search }) => {
    if ((search as Record<string, unknown>).view === "schedule") {
      throw redirect({ to: "/planning", replace: true });
    }
  },
  component: ProductionPage,
});

function ProductionPage() {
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
        <JobsView />
      </ClientOnly>
    </Page>
  );
}
