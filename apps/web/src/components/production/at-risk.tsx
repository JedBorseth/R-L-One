import { useAtomValue } from "@effect/atom-react";
import type { BriefFinishingLate, BriefMovedJob, BriefOverdueJob } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";
import { Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import {
  CustomerTold,
  type DatedLine,
  moveReasonText,
  NewDateDialog,
} from "@/components/orders/new-date";
import { RushTag } from "@/components/rush";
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
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { jobsAtRiskQuery } from "@/rpc/production";

/** The customer takes the room the other columns leave: the panel is half a laptop's screen. */
const customerWidth = "max-w-40 min-w-16";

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
  const moved = jobs?.moved;
  if (quiet && (!jobs || jobs.willBeLate.count + jobs.overdue.count + (moved?.count ?? 0) === 0)) {
    return null;
  }
  return (
    <Panel
      title="At risk"
      description="Jobs planned to finish after they are due, jobs already late, and jobs given a later date than promised"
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
          {moved && moved.rows.length > 0 && <MovedList list={moved} />}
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
  const [dating, setDating] = useState<DatedLine | null>(null);
  const mayDate = useAccess().canCall("rescheduleDeliveries");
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
              <TableHead className={fillColumn}>Customer</TableHead>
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
                    <span className="flex items-center gap-1.5">
                      <OneLine fill className={cn(customerWidth, "flex-1")}>
                        {job.customerName ?? "Stock job"}
                      </OneLine>
                      <RushTag rush={job.rush} />
                    </span>
                  </TableCell>
                  <TableCell className="tabular">
                    {mayDate && job.movableLineId != null ? (
                      <button
                        type="button"
                        className="hover:text-primary cursor-pointer underline decoration-dotted underline-offset-4"
                        title="New date"
                        aria-label={`${formatDate(job.dueOn)}: new date for job ${job.woNo}`}
                        onClick={() =>
                          setDating({
                            lineId: job.movableLineId!,
                            dueOn: job.dueOn,
                            name: `Job ${job.woNo} for ${job.customerName ?? "stock"}`,
                          })
                        }
                      >
                        {formatDate(job.dueOn)}
                      </button>
                    ) : (
                      formatDate(job.dueOn)
                    )}
                  </TableCell>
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
      <NewDateDialog line={dating} onClose={() => setDating(null)} />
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

/** Jobs given a later date than promised: why, and whether the customer has been told. */
function MovedList({
  list,
}: {
  readonly list: { readonly count: number; readonly rows: ReadonlyArray<BriefMovedJob> };
}) {
  return (
    <section aria-label="Later than promised">
      <h3 className="mb-1 flex items-baseline gap-2 text-sm font-medium">
        Later than promised
        <span className="text-muted-foreground tabular">{formatInteger(list.count)}</span>
      </h3>
      <Table aria-label="Later than promised" className={condensedTable}>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-0">Job</TableHead>
            <TableHead className={fillColumn}>Customer and why</TableHead>
            <TableHead>Promised</TableHead>
            <TableHead>Now due</TableHead>
            <TableHead className="pr-0">Customer told</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.rows.map((job) => (
            <TableRow key={job.woNo}>
              <TableCell className="pl-0">
                <JobLink woNo={job.woNo} />
              </TableCell>
              <TableCell>
                <OneLine
                  fill
                  className="max-w-80 min-w-16"
                  text={`${job.customerName ?? "Stock job"} · ${moveReasonText(job.dateMove) || "Not said why"}`}
                >
                  {job.customerName ?? "Stock job"}{" "}
                  <span className="text-muted-foreground text-xs">
                    {moveReasonText(job.dateMove) || "Not said why"}
                  </span>
                </OneLine>
              </TableCell>
              <TableCell className="tabular">{formatDate(job.dateMove.promisedOn)}</TableCell>
              <TableCell className="tabular" title={`${days(job.daysPastPromise)} later`}>
                {formatDate(job.dateMove.dueOn)}
              </TableCell>
              <TableCell className="pr-0 text-xs">
                <CustomerTold move={job.dateMove} short />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
