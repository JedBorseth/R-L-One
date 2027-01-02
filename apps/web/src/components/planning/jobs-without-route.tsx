import { useAtomValue } from "@effect/atom-react";
import type { JobWithoutRoute } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Anchor } from "@/components/app/anchor";
import { Code, Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { useSortedRows } from "@/components/data-table/sort-heading";
import { CustomerLink, JobLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate, formatDue, formatInteger } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import { jobsWithoutRouteAtom } from "@/rpc/queues";

const JobStepsDialog = openedLater(() =>
  import("@/components/production/job-steps-dialog").then((m) => m.JobStepsDialog),
);

/**
 * Outstanding jobs with no operations, so on no machine's plan (docs/quote-to-invoice-gaps.md
 * 4.1), and those with quoted steps nobody chose a machine for. A job with none is given its
 * steps here, and its item with it, so every repeat has them. Hidden while there are none.
 */
export function JobsWithoutRoute() {
  if (!useAccess().canCall("listJobsWithoutRoute")) return null;
  return <JobsWithoutRouteList />;
}

function JobsWithoutRouteList() {
  const [setting, setSetting] = useState<JobWithoutRoute | null>(null);
  const result = useAtomValue(jobsWithoutRouteAtom);
  if (!AsyncResult.isSuccess(result)) return null;
  const toChoose = result.value.filter((job) => job.machineToChoose !== "");
  return (
    <>
      <JobsOffThePlan
        anchor="no-route"
        name="Machine to choose"
        description="The quote had these steps, but nobody picked a machine for them, so the board above can't show them. Open the job and add each step on its machine."
        jobs={toChoose}
        onSet={setSetting}
        steps
      />
      <JobsOffThePlan
        anchor={toChoose.length > 0 ? "steps-missing" : "no-route"}
        name="Jobs with no route"
        description="These jobs have no steps, so they are on no machine and the board above can't show them. Set the steps here, and save them to the item so its repeats have them too."
        jobs={result.value.filter((job) => !job.hasRoute && job.machineToChoose === "")}
        onSet={setSetting}
      />
      <JobStepsDialog job={setting} onClose={() => setSetting(null)} />
    </>
  );
}

function JobsOffThePlan({
  anchor,
  name,
  description,
  jobs,
  onSet,
  steps = false,
}: {
  /** `no-route`, which the dashboard's count opens on, is the first of the two on the page. */
  readonly anchor: string;
  readonly name: string;
  readonly description: string;
  readonly jobs: ReadonlyArray<JobWithoutRoute>;
  /** Opens the steps of a job that has none. */
  readonly onSet: (job: JobWithoutRoute) => void;
  /** Whether to say which steps wait for a machine. */
  readonly steps?: boolean;
}) {
  const today = useToday();
  const canSet = useAccess().canCall("setJobSteps") && jobs.some((job) => !job.hasRoute);
  const sort = useSortedRows(jobs, {
    Job: (job) => job.woNo,
    Customer: (job) => job.customerName ?? job.customerCode,
    Part: (job) => job.partNo,
    Description: (job) => job.description,
    Steps: (job) => job.machineToChoose,
    Item: (job) => (job.specNo === null ? null : itemNumber(job.specNo, job.versionNo)),
    Quantity: (job) => job.quantity,
    Due: (job) => job.dueOn,
  });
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
              <TableHead {...sort.th("Job")} />
              <TableHead {...sort.th("Customer")} />
              <TableHead {...sort.th("Part")} />
              <TableHead {...sort.th("Description")} />
              {steps && <TableHead {...sort.th("Steps")} />}
              <TableHead {...sort.th("Item")} />
              <TableHead className="text-right" {...sort.th("Quantity", true)} />
              <TableHead {...sort.th("Due")} />
              {canSet && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sort.rows.map((job) => (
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
                  <span>
                    <span data-whole="" className="tabular">
                      {formatDate(job.dueOn)}
                    </span>{" "}
                    <span
                      data-aside="note"
                      className={cn(
                        "text-xs",
                        job.dueOn < today ? "text-critical-ink" : "text-muted-foreground",
                      )}
                    >
                      {formatDue(job.dueOn, today)}
                    </span>
                  </span>
                </TableCell>
                {canSet && (
                  <TableCell className="text-right">
                    {!job.hasRoute && (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Set steps of job ${job.woNo}`}
                        onClick={() => onSet(job)}
                      >
                        Set steps
                      </Button>
                    )}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
    </Anchor>
  );
}
