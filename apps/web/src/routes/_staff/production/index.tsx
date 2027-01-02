import { ClientOnly, createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { CalendarRangeIcon, ListOrderedIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { Page, PageHeader } from "@/components/app/page";
import { type JobListView, JobsSkeleton, JobsView } from "@/components/production/jobs-view";

import { ShippedJobsNotice } from "@/components/production/shipped-jobs";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { boolean, code, followSearch, literal, searchParams, string } from "@/lib/search-params";

const NewStockJobDialog = openedLater(() =>
  import("@/components/production/new-stock-job-dialog").then((m) => m.NewStockJobDialog),
);

/**
 * `list` picks which jobs show (outstanding by default), `q` searches them and `machine` keeps
 * the jobs on one current machine, all on the server. `late` is the dashboard's older link to the late jobs.
 */
const productionSearch = searchParams({
  list: literal([
    "outstanding",
    "to-print",
    "to-stock",
    "late",
    "open",
    "in_progress",
    "complete",
    "cancelled",
    "all",
  ] satisfies ReadonlyArray<JobListView>),
  // A job or order number typed into the address arrives as a number: still a search.
  q: code,
  /** Only jobs whose current machine is this one (a code may be all digits). */
  machine: code,
  late: boolean,
  view: string,
  ...followSearch,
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
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const { canCall } = useAccess();
  const [newOpen, setNewOpen] = useState(false);
  const state = {
    view: search.list ?? (search.late ? "late" : "outstanding"),
    search: search.q ?? "",
    machine: search.machine,
    follow: { rep: search.rep, starred: search.starred },
  } as const;
  return (
    <Page>
      <PageHeader
        title="Production"
        description="Jobs on the shop floor: what to print, what is running and what is done."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/production/plan">
                <ListOrderedIcon />
                Production plan
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/planning">
                <CalendarRangeIcon />
                Planning board
              </Link>
            </Button>
            {canCall("createStockWorksOrder") && (
              <Button size="sm" onClick={() => setNewOpen(true)}>
                <PlusIcon />
                New stock job
              </Button>
            )}
          </>
        }
      />
      <ClientOnly fallback={<JobsSkeleton />}>
        <ShippedJobsNotice />
        <JobsView
          state={state}
          onChange={(next) => {
            // The search box applies after a pause. If a row was clicked in that pause the router
            // is already on its way to the job, and this must not pull it back to the list.
            if (router.state.location.pathname !== "/production") return;
            void navigate({
              search: {
                ...(next.view === "outstanding" ? {} : { list: next.view }),
                ...(next.search ? { q: next.search } : {}),
                ...(next.machine ? { machine: next.machine } : {}),
                ...(next.follow.rep ? { rep: next.follow.rep } : {}),
                ...(next.follow.starred ? { starred: true } : {}),
              },
              replace: true,
            });
          }}
        />
      </ClientOnly>
      <NewStockJobDialog open={newOpen} onOpenChange={setNewOpen} />
    </Page>
  );
}
