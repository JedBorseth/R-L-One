import { useAtomValue } from "@effect/atom-react";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Code, Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { CustomerLink, JobLink, SpecLink } from "@/components/links";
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
                  <span
                    data-whole=""
                    className="block max-w-56 truncate"
                    title={job.customerName ?? undefined}
                  >
                    <CustomerLink code={job.customerCode}>
                      {job.customerName ?? job.customerCode}
                    </CustomerLink>
                  </span>
                ) : (
                  <span className="text-muted-foreground">Stock job</span>
                )}
              </TableCell>
              <TableCell>
                <span data-whole="">
                  <Code>{job.partNo}</Code>
                </span>
              </TableCell>
              <TableCell className="w-full">
                <div
                  data-whole=""
                  className="text-muted-foreground min-w-28 truncate [contain:inline-size]"
                  title={job.description || undefined}
                >
                  {job.description || "—"}
                </div>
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
  );
}
