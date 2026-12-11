import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { CalendarRangeIcon, ListChecksIcon } from "lucide-react";
import { Page, PageHeader } from "@/components/app/page";
import { JobsSkeleton, JobsView } from "@/components/production/jobs-view";
import { ScheduleSkeleton, ScheduleView } from "@/components/production/schedule-view";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type View = "jobs" | "schedule";

interface ProductionSearch {
  readonly view?: View;
}

export const Route = createFileRoute("/_staff/production/")({
  validateSearch: (search: Record<string, unknown>): ProductionSearch =>
    search.view === "schedule" ? { view: "schedule" } : {},
  component: ProductionPage,
});

function ProductionPage() {
  const { view = "jobs" } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <Page>
      <PageHeader
        title="Production"
        description="Jobs on the shop floor and what each machine runs over the next two weeks."
      />
      <Tabs
        value={view}
        onValueChange={(next) =>
          navigate({ search: next === "schedule" ? { view: "schedule" } : {}, replace: true })
        }
        className="gap-6"
      >
        <TabsList className="h-9">
          <TabsTrigger value="jobs" className="px-3">
            <ListChecksIcon />
            Jobs
          </TabsTrigger>
          <TabsTrigger value="schedule" className="px-3">
            <CalendarRangeIcon />
            Schedule
          </TabsTrigger>
        </TabsList>
        <TabsContent value="jobs">
          <ClientOnly fallback={<JobsSkeleton />}>
            <JobsView />
          </ClientOnly>
        </TabsContent>
        <TabsContent value="schedule">
          <ClientOnly fallback={<ScheduleSkeleton />}>
            <ScheduleView />
          </ClientOnly>
        </TabsContent>
      </Tabs>
    </Page>
  );
}
