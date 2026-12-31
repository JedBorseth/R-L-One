import { useAtomValue } from "@effect/atom-react";
import type { JobWithoutRoute } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Anchor } from "@/components/app/anchor";
import { Code, Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { CustomerLink, JobLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate, formatDue, formatInteger, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { jobsWithoutRouteAtom } from "@/rpc/queues";

/**
 * Outstanding jobs with no operations, so on no machine's plan (docs/quote-to-invoice-gaps.md
 * 4.1), and those with quoted steps nobody chose a machine for. Steps are added on the job; the
 * spec's route gives every repeat its steps. Hidden while there are none.
 */
export function JobsWithoutRoute() {
  if (!useAccess().canCall("listJobsWithoutRoute")) return null;
  return <JobsWithoutRouteList />;
}

function JobsWithoutRouteList() {
  const result = useAtomValue(jobsWithoutRouteAtom);
  if (!AsyncResult.isSuccess(result)) return null;
  const toChoose = result.value.filter((job) => job.machineToChoose !== "");
  return (
    <>
      <JobsOffThePlan
        anchor="no-route"
        name="Machine to choose"
        description="The quote had these steps, but nobody picked a machine for them, so the board above can't show them. Open the job and pick each step's machine."
        jobs={toChoose}
        steps
      />
      <JobsOffThePlan
        anchor={toChoose.length > 0 ? "steps-missing" : "no-route"}
        name="Jobs with no route"
        description="These jobs have no steps, so they are on no machine and the board above can't show them. Add the steps on the job; set the item's route so its repeats have them too."
        jobs={result.value.filter((job) => !job.hasRoute && job.machineToChoose === "")}
      />
    </>
  );
}

function JobsOffThePlan({
  anchor,
  name,
  description,
  jobs,
  steps = false,
}: {
  /** `no-route`, which the dashboard's count opens on, is the first of the two on the page. */
  readonly anchor: string;
  readonly name: string;
  readonly description: string;
  readonly jobs: ReadonlyArray<JobWithoutRoute>;
  /** Whether to say which steps wait for a machine. */
  readonly steps?: boolean;
}) {
  const today = todayIso();
  if (jobs.length === 0) return null;
  return (
    <Anchor id={anchor}>
      <Panel
        title={`${name} (${formatInteger(jobs.length)})`}
        description={description}
        contentClassName="px-2 pb-2"
      >
        <Table aria-label={name} className={condensedTable}>
          <TableHeader>
            <TableRow>
              <TableHead>Job</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Part</TableHead>
              <TableHead>Description</TableHead>
              {steps && <TableHead>Steps</TableHead>}
              <TableHead>Item</TableHead>
              <TableHead className="text-right">Quantity</TableHead>
              <TableHead>Due</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.map((job) => (
              <TableRow key={job.woNo}>
                <TableCell>
                  <JobLink woNo={job.woNo} />
                </TableCell>
                <TableCell>
                  {job.customerCode ? (
                    <OneLine text={job.customerName ?? job.customerCode} className="max-w-56">
                      <CustomerLink code={job.customerCode}>
                        {job.customerName ?? job.customerCode}
                      </CustomerLink>
                    </OneLine>
                  ) : (
                    <span className="text-muted-foreground">Stock job</span>
                  )}
                </TableCell>
                <TableCell>
                  <span data-whole="">
                    <Code>{job.partNo}</Code>
                  </span>
                </TableCell>
                <TableCell className={fillColumn}>
                  <OneLine fill className="text-muted-foreground">
                    {job.description}
                  </OneLine>
                </TableCell>
                {steps && (
                  <TableCell>
                    <OneLine text={job.machineToChoose} className="max-w-72">
                      {job.machineToChoose}
                    </OneLine>
                  </TableCell>
                )}
                <TableCell>
                  {job.specNo === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <SpecLink specNo={job.specNo} versionNo={job.versionNo}>
                      Item {itemNumber(job.specNo, job.versionNo)}
                    </SpecLink>
                  )}
                </TableCell>
                <TableCell className="text-right tabular">{formatInteger(job.quantity)}</TableCell>
                <TableCell>
                  <span data-whole="">
                    <span className="tabular">{formatDate(job.dueOn)}</span>{" "}
                    <span
                      className={cn(
                        "text-xs",
                        job.dueOn < today ? "text-critical-ink" : "text-muted-foreground",
                      )}
                    >
                      {formatDue(job.dueOn, today)}
                    </span>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
    </Anchor>
  );
}
