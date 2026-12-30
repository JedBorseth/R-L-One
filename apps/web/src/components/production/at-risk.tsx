import { useAtomValue } from "@effect/atom-react";
import type { BriefFinishingLate, BriefOverdueJob } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";
import { Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { jobsAtRiskQuery } from "@/rpc/production";

/** How many jobs a list shows before "Show all". */
const SHOWN = 5;

const days = (n: number) => `${formatInteger(n)} day${n === 1 ? "" : "s"}`;

/**
 * Jobs that will be late as planned, while there is time to do something, and those that already
 * are: the operations brief's own lists (`jobsAtRisk`), so the screen and Claude agree.
 * `quiet` shows nothing while there are none (Planning).
 */
export function AtRiskPanel({
  today = todayIso(),
  quiet = false,
}: {
  readonly today?: string;
  readonly quiet?: boolean;
}) {
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("jobsAtRisk"), () => jobsAtRiskQuery(today)));
  const jobs = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (jobs === null) return null;
  if (quiet && (!jobs || jobs.willBeLate.count + jobs.overdue.count === 0)) return null;
  return (
    <Panel
      title="At risk"
      description="Jobs planned to finish after they are due, and jobs already late"
    >
      {AsyncResult.isFailure(result) ? (
        <p className="text-critical-ink py-6 text-center text-sm">
          This couldn't load. Try reloading the page.
        </p>
      ) : jobs ? (
        <div className="space-y-5">
          <RiskList
            title="Will be late"
            empty="No job is planned past its due date."
            list={jobs.willBeLate}
            heading="Finishes"
            cells={(job: BriefFinishingLate) => ({
              where: `${formatDate(job.plannedFinishOn)} on ${job.lastMachineCode}`,
              late: days(job.daysAfterDue),
            })}
          />
          <RiskList
            title="Already late"
            empty="No open job is past its due date."
            list={jobs.overdue}
            heading="Now at"
            cells={(job: BriefOverdueJob) => ({
              where:
                job.nextMachineCode === null
                  ? "Steps done"
                  : job.nextMachineCode === "outwork"
                    ? "Outwork"
                    : job.nextMachineCode,
              late: days(job.daysLate),
            })}
          />
        </div>
      ) : (
        <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-48 w-full" />
      )}
    </Panel>
  );
}

function RiskList<Job extends BriefFinishingLate | BriefOverdueJob>({
  title,
  empty,
  list,
  heading,
  cells,
}: {
  readonly title: string;
  readonly empty: string;
  readonly list: { readonly count: number; readonly rows: ReadonlyArray<Job> };
  /** What the column that says where the job is holds. */
  readonly heading: string;
  readonly cells: (job: Job) => { readonly where: ReactNode; readonly late: string };
}) {
  const [all, setAll] = useState(false);
  const shown = all ? list.rows : list.rows.slice(0, SHOWN);
  return (
    <section aria-label={title}>
      <h3 className="mb-1 flex items-baseline gap-2 text-sm font-medium">
        {title}
        <span className="text-muted-foreground tabular">{formatInteger(list.count)}</span>
      </h3>
      {list.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{empty}</p>
      ) : (
        <Table aria-label={title} className={condensedTable}>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-0">Job</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Due</TableHead>
              <TableHead>{heading}</TableHead>
              <TableHead className="pr-0 text-right">Late by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((job) => {
              const { where, late } = cells(job);
              return (
                <TableRow key={job.woNo}>
                  <TableCell className="pl-0">
                    <JobLink woNo={job.woNo} />
                  </TableCell>
                  <TableCell>
                    <OneLine className="max-w-40">{job.customerName ?? "Stock job"}</OneLine>
                  </TableCell>
                  <TableCell className="tabular">{formatDate(job.dueOn)}</TableCell>
                  <TableCell className="tabular">{where}</TableCell>
                  <TableCell className="text-critical-ink pr-0 text-right tabular">
                    {late}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {list.rows.length > SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground -ml-2 h-7 px-2"
          onClick={() => setAll(!all)}
        >
          {all
            ? "Show fewer"
            : list.count > list.rows.length
              ? `Show the first ${list.rows.length}`
              : `Show all ${list.count}`}
        </Button>
      )}
    </section>
  );
}
