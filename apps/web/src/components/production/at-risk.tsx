import { useAtomValue } from "@effect/atom-react";
import type {
  BriefFinishingLate,
  BriefLateArrival,
  BriefLateLine,
  BriefOverdueJob,
  JobsAtRisk,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";
import { Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { useSortedRows } from "@/components/data-table/sort-heading";
import { JobLink, OrderLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import type { DatedLine } from "@/components/orders/new-date";
import { MovedLines } from "@/components/production/moved-lines";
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
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { jobsAtRiskQuery } from "@/rpc/production";

const NewDateDialog = openedLater(() =>
  import("@/components/orders/new-date-dialog").then((m) => m.NewDateDialog),
);

/** The customer takes the room the other columns leave: the panel is half a laptop's screen. */
const customerWidth = "max-w-40 min-w-16";

/** How many rows a list shows before "Show all". */
const SHOWN = 5;

const days = (n: number) => `${formatInteger(n)} day${n === 1 ? "" : "s"}`;

/** A late job, or a late order line nobody is making, as both lists show it. */
interface RiskRow {
  readonly key: string;
  readonly link: ReactNode;
  /** "job 5000" or "order 9001/1", for the new-date button and its form. */
  readonly name: string;
  readonly customerName: string;
  readonly rush: boolean;
  readonly dueOn: string;
  readonly movableLineId: number | null;
  readonly where: ReactNode;
  /** What `where` sorts by: a date first, where it has one. */
  readonly whereBy: string;
  readonly daysLate: number;
}

const jobRow = (
  job: BriefFinishingLate | BriefLateArrival | BriefOverdueJob,
  where: ReactNode,
  whereBy: string,
  daysLate: number,
): RiskRow => ({
  key: `job-${job.woNo}`,
  link: <JobLink woNo={job.woNo} />,
  name: `job ${job.woNo}`,
  customerName: job.customerName ?? "Stock job",
  rush: job.rush ?? false,
  dueOn: job.dueOn,
  movableLineId: job.movableLineId ?? null,
  where,
  whereBy,
  daysLate,
});

const machineText = (code: string | null) =>
  code === null ? "Steps done" : code === "outwork" ? "Outwork" : code;

/** What a job waits for that comes in after the day it runs: "PO 5012, 01/08/27; runs JLP 01/07/27". */
const arrivalWhere = (job: BriefLateArrival): ReactNode => (
  <>
    <span data-aside={job.poNo === null ? undefined : "last"}>
      {job.waitsFor === "board" ? "Board" : "Outside work"},{" "}
    </span>
    {job.poNo !== null && (
      <>
        <PurchaseOrderLink poNo={job.poNo}>PO {job.poNo}</PurchaseOrderLink>,{" "}
      </>
    )}
    {formatDate(job.expectedOn)}
    <span data-aside="note">
      ; runs {job.machineCode} {formatDate(job.plannedOn)}
    </span>
  </>
);

/** Where a line without a job stands: its goods made, on a PO, or neither. */
const lineWhere = (line: BriefLateLine): ReactNode =>
  line.madeWoNo !== null ? (
    "Made, not shipped"
  ) : line.poNo !== null ? (
    <>
      <PurchaseOrderLink poNo={line.poNo}>PO {line.poNo}</PurchaseOrderLink>
      {line.expectedOn === null ? ", no date" : `, ${formatDate(line.expectedOn)}`}
    </>
  ) : (
    "No job or PO"
  );

const lineRow = (line: BriefLateLine): RiskRow => ({
  key: `line-${line.salesOrderLineId}`,
  link: (
    <OrderLink orderNo={line.orderNo}>
      {line.orderNo}/{line.lineNo}
    </OrderLink>
  ),
  name: `order ${line.orderNo}/${line.lineNo}`,
  customerName: line.customerName,
  rush: line.rush,
  dueOn: line.dueOn,
  movableLineId: line.movableLineId,
  where: lineWhere(line),
  whereBy: line.madeWoNo !== null ? "" : (line.expectedOn ?? "9999"),
  daysLate: line.daysLate,
});

/** Jobs and lines in one list, latest first, and how many there are of both. */
const listOf = (
  jobs: { readonly count: number },
  jobRows: ReadonlyArray<RiskRow>,
  lines: JobsAtRisk["overdueLines"],
) => ({
  count: jobs.count + (lines?.count ?? 0),
  rows: [...jobRows, ...(lines?.rows ?? []).map(lineRow)].sort((a, b) => b.daysLate - a.daysLate),
});

/**
 * Jobs that will be late as planned, while there is time to do something, and those that already
 * are, each with the order lines nobody is making (bought, or made and not shipped), then every
 * job planned to run before its board or outside work is in, then every
 * order line due later than promised, made here or not: the operations brief's own lists
 * (`jobsAtRisk`), so the screen and Claude agree.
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
  const willBeLate =
    jobs &&
    listOf(
      jobs.willBeLate,
      jobs.willBeLate.rows.map((job) =>
        jobRow(
          job,
          `${formatDate(job.plannedFinishOn)} on ${job.lastMachineCode}`,
          job.plannedFinishOn,
          job.daysAfterDue,
        ),
      ),
      jobs.willBeLateLines,
    );
  const overdue =
    jobs &&
    listOf(
      jobs.overdue,
      jobs.overdue.rows.map((job) =>
        jobRow(
          job,
          machineText(job.nextMachineCode),
          machineText(job.nextMachineCode),
          job.daysLate,
        ),
      ),
      jobs.overdueLines,
    );
  const arrivesLate = jobs?.arrivesLate && {
    count: jobs.arrivesLate.count,
    rows: jobs.arrivesLate.rows.map((job) =>
      jobRow(job, arrivalWhere(job), job.expectedOn, job.daysLate),
    ),
  };
  if (
    quiet &&
    (willBeLate?.count ?? 0) +
      (overdue?.count ?? 0) +
      (arrivesLate?.count ?? 0) +
      (moved?.count ?? 0) ===
      0
  ) {
    return null;
  }
  return (
    <Panel
      title="At risk"
      description="Jobs and orders that will miss their date, those already late, jobs planned before their board or outside work is in, and orders given a later date than promised"
    >
      {AsyncResult.isFailure(result) ? (
        <p className="text-critical-ink py-6 text-center text-sm">
          This couldn't load. Try reloading the page.
        </p>
      ) : willBeLate && overdue ? (
        <div className="space-y-5">
          <RiskList
            title="Will be late"
            empty="No job or order is expected after its due date."
            list={willBeLate}
            heading="Expected"
          />
          <RiskList
            title="Already late"
            empty="No open job or order is past its due date."
            list={overdue}
            heading="Now at"
          />
          {arrivesLate && arrivesLate.count > 0 && (
            <RiskList
              title="Runs before its goods are in"
              empty=""
              list={arrivesLate}
              heading="Waits for"
            />
          )}
          {moved && moved.rows.length > 0 && <MovedLines list={moved} />}
        </div>
      ) : (
        <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-48 w-full" />
      )}
    </Panel>
  );
}

function RiskList({
  title,
  empty,
  list,
  heading,
}: {
  readonly title: string;
  readonly empty: string;
  readonly list: { readonly count: number; readonly rows: ReadonlyArray<RiskRow> };
  /** What the column that says where the job or order is holds. */
  readonly heading: string;
}) {
  const [all, setAll] = useState(false);
  const [dating, setDating] = useState<DatedLine | null>(null);
  const mayDate = useAccess().canCall("rescheduleDeliveries");
  const sort = useSortedRows(list.rows, {
    "Job or order": (row) => row.name,
    Customer: (row) => row.customerName,
    Due: (row) => row.dueOn,
    [heading]: (row) => row.whereBy,
    "Late by": (row) => row.daysLate,
  });
  const shown = all ? sort.rows : sort.rows.slice(0, SHOWN);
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
              <TableHead className="pl-0" {...sort.th("Job or order")} />
              <TableHead className={fillColumn} {...sort.th("Customer")} />
              <TableHead {...sort.th("Due")} />
              <TableHead {...sort.th(heading)} />
              <TableHead className="pr-0 text-right" {...sort.th("Late by", true)} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => (
              <TableRow key={row.key}>
                <TableCell className="pl-0">{row.link}</TableCell>
                <TableCell>
                  <span className="flex items-center gap-1.5">
                    <OneLine fill className={cn(customerWidth, "flex-1")}>
                      {row.customerName}
                    </OneLine>
                    <RushTag rush={row.rush} />
                  </span>
                </TableCell>
                <TableCell className="tabular">
                  {mayDate && row.movableLineId !== null ? (
                    <button
                      type="button"
                      className="hover:text-primary cursor-pointer underline decoration-dotted underline-offset-4"
                      title="New date"
                      aria-label={`${formatDate(row.dueOn)}: new date for ${row.name}`}
                      onClick={() =>
                        setDating({
                          lineId: row.movableLineId!,
                          dueOn: row.dueOn,
                          name: `${row.name[0]!.toUpperCase()}${row.name.slice(1)} for ${row.customerName}`,
                        })
                      }
                    >
                      {formatDate(row.dueOn)}
                    </button>
                  ) : (
                    formatDate(row.dueOn)
                  )}
                </TableCell>
                <TableCell data-many-lines="" className="min-w-28 whitespace-normal tabular">
                  {row.where}
                </TableCell>
                <TableCell className="text-critical-ink pr-0 text-right tabular">
                  {days(row.daysLate)}
                </TableCell>
              </TableRow>
            ))}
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
