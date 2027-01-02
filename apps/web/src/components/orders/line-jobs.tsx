import { useAtomValue } from "@effect/atom-react";
import type { LateFinish, OrderLineJob } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ExternalLinkIcon, PrinterIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { Code, StatusBadge } from "@/components/app/page";
import type { SubRow } from "@/components/data-table/data-table";
import { sortableWords, wordsIn } from "@/components/data-table/sort-by-cell";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { boardStateText, boardStateTone } from "@/components/production/board-status";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatInteger } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { useToday } from "@/lib/today";
import { queryIf } from "@/rpc/allowed";
import { jobSheetQuery, orderJobSheetQuery, orderLineJobsQuery } from "@/rpc/production";

const JobSheetDocument = openedLater(() =>
  import("@/components/production/job-sheet-document").then((m) => m.JobSheetDocument),
);

/*
 * The jobs made for a sales order's lines, on the order's Lines panel: where each job has got
 * (which machine it is on and how much is made), whether its sheet has gone to the floor, and
 * where its board is (`listOrderLineJobs`, which anyone who can see the order may read). A
 * line has no job (from stock, bought in), its own job, or for a kit, its kit job and the
 * components' jobs.
 */

const LineJobsContext = createContext<ReadonlyMap<number, ReadonlyArray<OrderLineJob>>>(new Map());

/** Loads the order's jobs once for the lines below it; live like the rest of the page. */
export function OrderLineJobsProvider({
  orderNo,
  children,
}: {
  readonly orderNo: number;
  readonly children: ReactNode;
}) {
  const allowed = useAccess().canCall("listOrderLineJobs");
  const today = useToday();
  const result = useAtomValue(queryIf(allowed, () => orderLineJobsQuery(orderNo, today)));
  const jobs = AsyncResult.isSuccess(result) ? result.value : null;
  const byLine = useMemo(() => {
    const map = new Map<number, Array<OrderLineJob>>();
    for (const job of jobs ?? []) {
      const list = map.get(job.salesOrderLineId) ?? [];
      list.push(job);
      map.set(job.salesOrderLineId, list);
    }
    return map;
  }, [jobs]);
  return <LineJobsContext.Provider value={byLine}>{children}</LineJobsContext.Provider>;
}

/** The jobs made for one order line, the line's own first; empty while loading or with none. */
export const useLineJobs = (lineId: number): ReadonlyArray<OrderLineJob> =>
  useContext(LineJobsContext).get(lineId) ?? [];

/** Every line's jobs by the line's id; empty while loading. */
export const useOrderLineJobs = (): ReadonlyMap<number, ReadonlyArray<OrderLineJob>> =>
  useContext(LineJobsContext);

/** The line's own job among its jobs: not one split off it, nor a component of its kit. */
const ownJob = (jobs: ReadonlyArray<OrderLineJob>) =>
  jobs.find((job) => job.kitWoNo === null && job.splitFrom === null) ?? jobs[0];

/** "Job 30012345", "Split job 30012346", or "Component job 30012347" for a kit component's. */
export const jobLabel = (job: OrderLineJob) =>
  job.kitWoNo !== null
    ? `Component job ${job.woNo}`
    : job.splitFrom !== null
      ? `Split job ${job.woNo}`
      : `Job ${job.woNo}`;

/** Where a job has got: "Next: Jumbo" until that step starts, then "On Jumbo"; "Complete". */
export const jobStateText = (job: OrderLineJob): string => {
  if (job.status === "cancelled") return "Job cancelled";
  if (job.status === "complete") return "Complete";
  if (!job.hasRoute) return job.boughtToSize ? "Bought cut to size" : "No route yet";
  if (job.nextMachineCode === null) return "Every step done";
  if (job.nextMachineCode === "outwork") {
    return job.nextStarted ? "At a supplier" : "Next: a supplier";
  }
  const machine = job.nextMachineName ?? job.nextMachineCode;
  return job.nextStarted ? `On ${machine}` : `Next: ${machine}`;
};

/** The order's jobs show where their board is: one of them is open and needs some. */
export const showsBoard = (job: OrderLineJob) =>
  (job.status === "open" || job.status === "in_progress") && job.boardState !== "not_needed";

/** The order's jobs show what went into stock: one of them is complete with some. */
export const showsToStock = (job: OrderLineJob) =>
  job.status === "complete" && job.bookedToStockQty > 0;

const dash = <span className="text-muted-foreground/50">—</span>;

/**
 * A job's facts on its order line, by the column each goes in: where it has got to, how many are
 * made, how many went to stock, whether its sheet has gone to the floor, and its board. Dashes
 * for a line with no job.
 */
export const jobCells = {
  production: (job: OrderLineJob | undefined) =>
    job ? (
      <div data-testid={`line-job-${job.woNo}`}>
        <OneLine className="line-clamp-2 min-w-24 whitespace-normal">{jobStateText(job)}</OneLine>
      </div>
    ) : (
      dash
    ),
  made: (job: OrderLineJob | undefined) =>
    job && job.status !== "cancelled"
      ? `${formatInteger(job.madeQty)} of ${formatInteger(job.quantity)}`
      : dash,
  toStock: (job: OrderLineJob | undefined) =>
    job && showsToStock(job) ? formatInteger(job.bookedToStockQty) : dash,
  jobSheet: (job: OrderLineJob | undefined) => {
    if (!job || job.status === "cancelled") return dash;
    return job.jobSheetPrintedAt === null ? (
      <StatusBadge tone="warning">To print</StatusBadge>
    ) : (
      <span title={`Printed ${dateTime(job.jobSheetPrintedAt)}`}>
        <StatusBadge tone="success">Printed</StatusBadge>
      </span>
    );
  },
  board: (job: OrderLineJob | undefined) =>
    job && showsBoard(job) && job.boardAfterLineDue !== null ? (
      <StatusBadge tone="critical">
        Board {formatDate(job.boardAfterLineDue)}, after it is due
      </StatusBadge>
    ) : job && showsBoard(job) ? (
      <StatusBadge tone={boardStateTone[job.boardState]}>
        {boardStateText({ state: job.boardState, dueOn: job.boardDueOn })}
      </StatusBadge>
    ) : (
      dash
    ),
} as const;

/**
 * The order's lines whose board is expected after the line is due, said at the top of the order:
 * their dates move, or the supplier is chased.
 */
export function BoardAfterDueNotice({
  lines,
}: {
  readonly lines: ReadonlyArray<{
    readonly id: number;
    readonly lineNo: number;
    readonly dueOn: string;
  }>;
}) {
  const byLine = useOrderLineJobs();
  const late = lines.flatMap((line) =>
    (byLine.get(line.id) ?? [])
      .filter((job) => showsBoard(job) && job.boardAfterLineDue !== null)
      .map((job) => ({ line, job })),
  );
  if (late.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="board-after-due"
      className="bg-critical-soft text-critical-ink grid gap-1 rounded-xl px-4 py-3 text-sm"
    >
      {late.map(({ line, job }) => (
        <p key={job.woNo}>
          Line {line.lineNo} is due {formatDate(line.dueOn)}, but the board for{" "}
          <JobLink woNo={job.woNo} /> is expected {formatDate(job.boardAfterLineDue)}.
        </p>
      ))}
    </div>
  );
}

/** "ZZ Gluer 01/05/27": where and when a job planned too late is to finish. */
export const lateFinishText = (late: LateFinish) =>
  `${late.machineName ?? late.machineCode ?? "its last step"} ${formatDate(late.on)}`;

/**
 * "a holiday", "a day ZZ Gluer is closed": why nothing can finish on the day a job is due, naming
 * the machine when it alone is closed.
 */
const closedDayText = ({
  dueClosed,
  dueClosedMachine: machine,
}: Pick<OrderLineJob, "dueClosed" | "dueClosedMachine">) =>
  dueClosed === "holiday"
    ? `a holiday${machine ? ` on ${machine}` : ""}`
    : `a day ${machine ?? "the plant"} is closed`;

/**
 * The order's lines whose jobs are planned to finish after they are due, or that are due on a day
 * the job can't finish (a holiday, a weekend), said as the order is entered and at the top of it afterwards: the job is
 * planned sooner, or the customer is asked for another date. The rule is At risk's.
 */
export function LatePlanNotice({
  lines,
}: {
  readonly lines: ReadonlyArray<{ readonly id: number; readonly lineNo: number }>;
}) {
  const byLine = useOrderLineJobs();
  const outstanding = lines.flatMap((line) =>
    (byLine.get(line.id) ?? [])
      .filter((job) => job.status === "open" || job.status === "in_progress")
      .map((job) => ({ line, job })),
  );
  const late = outstanding.filter(({ job }) => job.lateFinish);
  const closed = outstanding.filter(
    ({ line, job }) =>
      job.dueClosed && !job.orderShipped && job === ownJob(byLine.get(line.id) ?? []),
  );
  if (late.length === 0 && closed.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="planned-after-due"
      className="bg-critical-soft text-critical-ink grid gap-1 rounded-xl px-4 py-3 text-sm"
    >
      {late.map(({ line, job }) => (
        <p key={job.woNo}>
          Line {line.lineNo} is due {formatDate(job.dueOn)}, but job <JobLink woNo={job.woNo} /> is
          planned to finish on {lateFinishText(job.lateFinish as LateFinish)}. Plan it sooner, or
          agree another date with the customer.
        </p>
      ))}
      {closed.map(({ line, job }) => (
        <p key={`closed-${job.woNo}`}>
          Line {line.lineNo} is due {formatDate(job.dueOn)}, {closedDayText(job)}.
        </p>
      ))}
    </div>
  );
}

/** Whether a column of the order's Lines table is a fact of the line's own job. */
export const isJobFact = (id: string | undefined): id is keyof typeof jobCells =>
  id !== undefined && id in jobCells;

/** What such a column sorts by: what its cell says. */
export const lineJobFact =
  (byLine: ReadonlyMap<number, ReadonlyArray<OrderLineJob>>, fact: keyof typeof jobCells) =>
  (line: { readonly id: number }) =>
    sortableWords(wordsIn(jobCells[fact](ownJob(byLine.get(line.id) ?? []))), fact === "made");

/** One fact of a line's own job (`jobCells`), for the order's Lines table. */
export function LineJobCell({
  lineId,
  fact,
}: {
  readonly lineId: number;
  readonly fact: keyof typeof jobCells;
}) {
  return <>{jobCells[fact](ownJob(useLineJobs(lineId)))}</>;
}

/**
 * The jobs split off a line's job and a kit line's component jobs, each a line of its own under the order line, in the same columns.
 * None for any other line.
 */
export const componentJobRows = (jobs: ReadonlyArray<OrderLineJob>): ReadonlyArray<SubRow> => {
  const own = ownJob(jobs);
  return jobs
    .filter((job) => job !== own)
    .map((job) => ({
      key: job.woNo,
      cells: {
        partNo: <Code className="text-muted-foreground">{job.partNo}</Code>,
        description: (
          <span className="text-muted-foreground">
            {job.kitWoNo === null ? "Split job" : "Component job"}
          </span>
        ),
        production: jobCells.production(job),
        made: jobCells.made(job),
        toStock: jobCells.toStock(job),
        jobSheet: jobCells.jobSheet(job),
        board: jobCells.board(job),
        worksOrderNo: <JobLink woNo={job.woNo} />,
      },
    }));
};

/**
 * A job's sheet in a side panel, opened from its order, or from Board decisions, without leaving
 * it. `orderNo` reads it as the order's (`orders.view`); null as production's. Viewing records
 * nothing; printing, which releases the job to the floor, goes through the job sheet's own
 * print page and is offered only to those who may mark it printed.
 */
export function OrderJobSheetPanel({
  orderNo,
  woNo,
  onOpenChange,
}: {
  readonly orderNo: number | null;
  readonly woNo: number | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={woNo !== null} onOpenChange={onOpenChange}>
      <SheetContent
        className="w-full gap-0 p-0 sm:max-w-[860px]"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {woNo !== null && <OrderJobSheetBody orderNo={orderNo} woNo={woNo} />}
      </SheetContent>
    </Sheet>
  );
}

function OrderJobSheetBody({
  orderNo,
  woNo,
}: {
  readonly orderNo: number | null;
  readonly woNo: number;
}) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    orderNo === null ? jobSheetQuery(woNo) : orderJobSheetQuery(orderNo, woNo),
  );
  const sheet = AsyncResult.isSuccess(result) ? result.value : null;
  const mayPrint = canCall("markJobSheetPrinted") && sheet !== null && sheet.status !== "cancelled";
  return (
    <>
      <SheetHeader className="border-b px-6 pt-6 pb-4">
        <SheetTitle className="text-lg">Job sheet {woNo}</SheetTitle>
        <SheetDescription asChild>
          <div className="flex flex-wrap items-center gap-2">
            {sheet === null ? (
              AsyncResult.isFailure(result) ? (
                <span className="text-critical-ink">Couldn't load this job sheet.</span>
              ) : (
                <span>Loading…</span>
              )
            ) : sheet.jobSheetPrintedAt === null ? (
              <StatusBadge tone="warning">Job sheet: To print</StatusBadge>
            ) : (
              <StatusBadge tone="success">
                Job sheet: Printed {dateTime(sheet.jobSheetPrintedAt)}
              </StatusBadge>
            )}
          </div>
        </SheetDescription>
        <div className="flex flex-wrap gap-2 pt-2">
          {canCall("getWorksOrder") && (
            <Button variant="outline" size="sm" asChild>
              <Link to="/production/$woNo" params={{ woNo: String(woNo) }}>
                <ExternalLinkIcon />
                Open job
              </Link>
            </Button>
          )}
          {mayPrint && (
            <Button size="sm" asChild>
              <Link to="/production/$woNo/print" params={{ woNo: String(woNo) }}>
                <PrinterIcon />
                {sheet.jobSheetPrintedAt === null ? "Print job sheet" : "Reprint job sheet"}
              </Link>
            </Button>
          )}
        </div>
      </SheetHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="bg-muted/40 p-4">
          {sheet !== null ? (
            <JobSheetDocument sheet={sheet} />
          ) : (
            !AsyncResult.isFailure(result) && <Skeleton className="h-[900px] w-full" />
          )}
        </div>
      </ScrollArea>
    </>
  );
}
