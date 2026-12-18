import { useAtomValue } from "@effect/atom-react";
import type { WorksOrderSummary } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FactoryIcon } from "lucide-react";
import { EmptyMessage, Panel } from "@/components/app/page";
import { JobLink, OrderRef, SpecLink } from "@/components/links";
import { SampleBadge, sampleText } from "@/components/production/job-sample";
import { WorksOrderStatusBadge } from "@/components/production/status";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { worksOrdersQuery } from "@/rpc/production";

/** Jobs a panel lists, newest due first. */
const SPEC_JOBS = 20;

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
        <ul className="divide-border/70 -my-2 divide-y" data-testid="spec-jobs">
          {jobs.map((job) => (
            <JobRow key={job.woNo} job={job} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function JobRow({ job }: { readonly job: WorksOrderSummary }) {
  return (
    <li className="flex items-center gap-3 py-2.5 text-sm compact:py-1">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <JobLink woNo={job.woNo}>Job {job.woNo}</JobLink>
          <SampleBadge sample={job.sample} />
        </div>
        <div className="text-muted-foreground mt-0.5 flex flex-wrap gap-x-2 text-xs">
          {job.orderNo !== null ? (
            <OrderRef link customerPo={job.customerPo} orderNo={job.orderNo} lineNo={job.lineNo} />
          ) : (
            <span>{sampleText(job.sample) ?? "Stock job"}</span>
          )}
          {job.specNo !== null && job.versionNo !== null && (
            <SpecLink specNo={job.specNo} versionNo={job.versionNo}>
              v{job.versionNo}
            </SpecLink>
          )}
          <span className="tabular">{formatInteger(job.quantity)}</span>
          <span>due {formatDate(job.dueOn)}</span>
        </div>
      </div>
      <WorksOrderStatusBadge status={job.status} />
    </li>
  );
}
