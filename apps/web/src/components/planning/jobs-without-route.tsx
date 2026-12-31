import { useAtomValue } from "@effect/atom-react";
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
 * 4.1). Steps are added on the job; the spec's route gives every repeat its steps. Hidden while
 * there are none.
 */
export function JobsWithoutRoute() {
  if (!useAccess().canCall("listJobsWithoutRoute")) return null;
  return <JobsWithoutRouteList />;
}

function JobsWithoutRouteList() {
  const result = useAtomValue(jobsWithoutRouteAtom);
  const today = todayIso();
  if (!AsyncResult.isSuccess(result) || result.value.length === 0) return null;
  const jobs = result.value;
  return (
    <Anchor id="no-route">
      <Panel
        title={`Jobs with no route (${formatInteger(jobs.length)})`}
        description="These jobs have no steps, so they are on no machine and the board above can't show them. Add the steps on the job; set the item's route so its repeats have them too."
        contentClassName="px-2 pb-2"
      >
        <Table aria-label="Jobs with no route" className={condensedTable}>
          <TableHeader>
            <TableRow>
              <TableHead>Job</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Part</TableHead>
              <TableHead>Description</TableHead>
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
