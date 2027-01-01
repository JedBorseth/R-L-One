import { useAtomValue } from "@effect/atom-react";
import type { WorksOrderSummary } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FactoryIcon } from "lucide-react";
import { EmptyMessage, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { JobLink, OrderRef, SpecLink } from "@/components/links";
import { SampleBadge, sampleText } from "@/components/production/job-sample";
import { ShippedBadge, WorksOrderStatusBadge } from "@/components/production/status";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { worksOrdersQuery } from "@/rpc/production";

/** Jobs the tab lists, newest due first. */
const SPEC_JOBS = 100;

/**
 * The jobs that make an item, sample jobs among them, newest due first: each links to the job,
 * the order it is for and the version it was made to. Nothing for staff who can't see jobs.
 */
export function SpecJobs({ specNo }: { readonly specNo: string }) {
  if (!useAccess().canCall("listWorksOrders")) return null;
  return <LoadedSpecJobs specNo={specNo} />;
}

function LoadedSpecJobs({ specNo }: { readonly specNo: string }) {
  const result = useAtomValue(worksOrdersQuery({ specNo, newestFirst: true, limit: SPEC_JOBS }));
  const jobs = AsyncResult.isSuccess(result) ? result.value : [];
  return (
    <Panel
      title="Jobs"
      description={
        jobs.length >= SPEC_JOBS
          ? `The latest ${SPEC_JOBS} jobs and sample jobs for this item`
          : "Jobs and sample jobs that make this item"
      }
    >
      {AsyncResult.isFailure(result) ? (
        <p className="text-muted-foreground text-sm">Couldn't load the jobs.</p>
      ) : jobs.length === 0 ? (
        <EmptyMessage
          icon={FactoryIcon}
          title={AsyncResult.isInitial(result) ? "Loading…" : "No jobs yet"}
        />
      ) : (
        <div data-testid="spec-jobs">
          <DataTable rows={jobs} columns={jobColumns} rowKey={(job) => job.woNo} linkRows />
        </div>
      )}
    </Panel>
  );
}

const jobColumns: ReadonlyArray<Column<WorksOrderSummary>> = [
  {
    header: "Job",
    cell: (job) => <JobLink woNo={job.woNo}>Job {job.woNo}</JobLink>,
    sort: (job) => job.woNo,
  },
  {
    header: "For",
    cell: (job) =>
      job.orderNo !== null ? (
        <OrderRef link customerPo={job.customerPo} orderNo={job.orderNo} lineNo={job.lineNo} />
      ) : job.sample ? (
        <SampleBadge sample={job.sample} />
      ) : (
        <span className="text-muted-foreground">Stock job</span>
      ),
    sort: (job) => job.orderNo ?? sampleText(job.sample) ?? "Stock job",
    className: "w-full",
  },
  {
    header: "Item",
    cell: (job) =>
      job.specNo !== null && job.versionNo !== null ? (
        <SpecLink specNo={job.specNo} versionNo={job.versionNo}>
          {itemNumber(job.specNo, job.versionNo)}
        </SpecLink>
      ) : (
        "—"
      ),
    sort: (job) => job.versionNo,
    priority: 2,
  },
  {
    header: "Quantity",
    cell: (job) => formatInteger(job.quantity),
    sort: (job) => job.quantity,
    numeric: true,
  },
  { header: "Due", cell: (job) => formatDate(job.dueOn), sort: (job) => job.dueOn },
  {
    header: "Status",
    cell: (job) => (
      <span className="inline-flex items-center gap-1.5">
        <WorksOrderStatusBadge status={job.status} />
        {job.shippedInFull && <ShippedBadge closedShort={job.orderClosedShort} />}
      </span>
    ),
    sort: (job) => job.status,
  },
];
