import { useAtomValue } from "@effect/atom-react";
import type { OrderLineJob } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ExternalLinkIcon, PrinterIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { StatusBadge } from "@/components/app/page";
import { boardStateTone, boardStatusText } from "@/components/production/board-status";
import { JobSheetDocument } from "@/components/production/job-sheet-document";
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
import { dateTime, formatInteger, todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { orderJobSheetQuery, orderLineJobsQuery } from "@/rpc/production";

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
  const today = todayIso();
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

/** "Job 30012345", or "Component job 30012346" for a kit component's. */
export const jobLabel = (job: OrderLineJob) =>
  job.kitWoNo === null ? `Job ${job.woNo}` : `Component job ${job.woNo}`;

/** "On Jumbo · 0 of 550", "At a supplier · 200 of 550", "Complete · 550 of 550". */
export const jobProgressText = (job: OrderLineJob): string => {
  const made = `${formatInteger(job.madeQty)} of ${formatInteger(job.quantity)}`;
  if (job.status === "cancelled") return "Job cancelled";
  if (job.status === "complete") {
    return job.bookedToStockQty > 0
      ? `Complete · ${made} · ${formatInteger(job.bookedToStockQty)} to stock`
      : `Complete · ${made}`;
  }
  if (!job.hasRoute) return `No route yet · ${made}`;
  if (job.nextMachineCode === null) return `Every step done · ${made}`;
  if (job.nextMachineCode === "outwork") return `At a supplier · ${made}`;
  return `On ${job.nextMachineName ?? job.nextMachineCode} · ${made}`;
};

/** "Job sheet: To print" or "Job sheet: Printed", as on the job page. */
export function JobSheetChip({ job }: { readonly job: OrderLineJob }) {
  return job.jobSheetPrintedAt === null ? (
    <StatusBadge tone="warning">Job sheet: To print</StatusBadge>
  ) : (
    <span title={`Printed ${dateTime(job.jobSheetPrintedAt)}`}>
      <StatusBadge tone="success">Job sheet: Printed</StatusBadge>
    </span>
  );
}

/** One line's jobs: progress, sheet and board; a dash for a line with no job. */
export function LineJobProgress({ lineId }: { readonly lineId: number }) {
  const jobs = useLineJobs(lineId);
  if (jobs.length === 0) return <span className="text-muted-foreground/50">—</span>;
  return (
    <div className="flex min-w-[180px] flex-col gap-1.5 py-1.5 compact:gap-0.5 compact:py-0.5">
      {jobs.map((job) => {
        const open = job.status === "open" || job.status === "in_progress";
        return (
          <div
            key={job.woNo}
            className="flex flex-col gap-1 leading-tight compact:gap-0.5"
            data-testid={`line-job-${job.woNo}`}
          >
            <span className="text-[13px] whitespace-nowrap">
              {jobs.length > 1 && <span className="text-muted-foreground">{jobLabel(job)} · </span>}
              {jobProgressText(job)}
            </span>
            {job.status !== "cancelled" && (
              <span className="flex flex-wrap gap-1">
                <JobSheetChip job={job} />
                {open && job.boardState !== "not_needed" && (
                  <StatusBadge tone={boardStateTone[job.boardState]}>
                    {boardStatusText({ state: job.boardState, dueOn: job.boardDueOn })}
                  </StatusBadge>
                )}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A job's sheet in a side panel, opened from its order without leaving it. Viewing records
 * nothing; printing, which releases the job to the floor, goes through the job sheet's own
 * print page and is offered only to those who may mark it printed.
 */
export function OrderJobSheetPanel({
  orderNo,
  woNo,
  onOpenChange,
}: {
  readonly orderNo: number;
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

function OrderJobSheetBody({ orderNo, woNo }: { readonly orderNo: number; readonly woNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(orderJobSheetQuery(orderNo, woNo));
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
