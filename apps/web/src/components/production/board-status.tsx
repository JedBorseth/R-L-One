import { useAtomValue } from "@effect/atom-react";
import type { JobBoardState, JobBoardStatus } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import { PurchaseOrderLink } from "@/components/links";
import { useAccess } from "@/lib/access";
import { formatDayMonth, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { boardStatusesQuery, jobBoardStatusQuery } from "@/rpc/queues";

/**
 * Where a job's board is (docs/quote-to-invoice-gaps.md 4.8): to order, on order and when it
 * is due, late, in and waiting, or issued. The server works it out from the job's POs, pallets
 * and issues (`jobBoardStatus`).
 */

export const boardStateTone: Record<JobBoardState, Tone> = {
  not_needed: "neutral",
  to_order: "critical",
  from_stock: "info",
  ordered: "info",
  late: "critical",
  received: "warning",
  issued: "success",
};

/** "Board due 12 Dec", "Board late (due 3 Dec)", "Board in, not issued". */
export const boardStatusText = (status: Pick<JobBoardStatus, "state" | "dueOn">): string => {
  switch (status.state) {
    case "not_needed":
      return "No board needed";
    case "to_order":
      return "Board to order";
    case "from_stock":
      return "Board from stock";
    case "ordered":
      return status.dueOn ? `Board due ${formatDayMonth(status.dueOn)}` : "Board ordered";
    case "late":
      return status.dueOn ? `Board late, due ${formatDayMonth(status.dueOn)}` : "Board late";
    case "received":
      return "Board in, not issued";
    case "issued":
      return "Board issued";
  }
};

export function BoardStatusBadge({
  status,
  className,
}: {
  readonly status: JobBoardStatus;
  readonly className?: string;
}) {
  return (
    <StatusBadge tone={boardStateTone[status.state]} {...(className ? { className } : {})}>
      {boardStatusText(status)}
    </StatusBadge>
  );
}

/** One line of small text in the state's colour, for cards too small for a badge. */
export function BoardStatusLine({
  status,
  className,
}: {
  readonly status: JobBoardStatus;
  readonly className?: string;
}) {
  const ink: Record<Tone, string> = {
    neutral: "text-muted-foreground",
    info: "text-info-ink",
    success: "text-success-ink",
    warning: "text-warning-ink",
    serious: "text-serious-ink",
    critical: "text-critical-ink",
    brand: "text-foreground",
  };
  return (
    <span className={cn("block truncate", ink[boardStateTone[status.state]], className)}>
      {boardStatusText(status)}
    </span>
  );
}

/**
 * The board badge for one job (its page header), with a link to each purchase order its board
 * is on. Nothing while loading or not allowed.
 */
export function JobBoardBadge({ woNo }: { readonly woNo: number }) {
  const allowed = useAccess().canCall("jobBoardStatus");
  if (!allowed) return null;
  return <LoadedJobBoardBadge woNo={woNo} />;
}

function LoadedJobBoardBadge({ woNo }: { readonly woNo: number }) {
  const today = todayIso();
  const result = useAtomValue(jobBoardStatusQuery(today, woNo));
  const status = AsyncResult.isSuccess(result) ? result.value[0] : undefined;
  const seesPos = useAccess().canCall("getPurchaseOrder");
  if (!status) return null;
  return (
    <>
      <BoardStatusBadge status={status} />
      {seesPos && status.poNos.length > 0 && (
        <span className="text-sm font-normal tracking-normal" data-testid="job-board-pos">
          {status.poNos.map((poNo, i) => (
            <span key={poNo}>
              {i > 0 && ", "}
              <PurchaseOrderLink poNo={poNo}>Board PO {poNo}</PurchaseOrderLink>
            </span>
          ))}
        </span>
      )}
    </>
  );
}

const BoardStatusContext = createContext<ReadonlyMap<number, JobBoardStatus>>(new Map());

/**
 * Loads where the board is for every outstanding job once, for the cards below it (the
 * planning board, the tablet's job list) to read with `useBoardStatus`.
 */
export function BoardStatusProvider({ children }: { readonly children: ReactNode }) {
  const allowed = useAccess().canCall("jobBoardStatus");
  if (!allowed) return children;
  return <LoadedBoardStatusProvider>{children}</LoadedBoardStatusProvider>;
}

function LoadedBoardStatusProvider({ children }: { readonly children: ReactNode }) {
  const today = todayIso();
  const result = useAtomValue(boardStatusesQuery(today));
  const statuses = AsyncResult.isSuccess(result) ? result.value : undefined;
  const byJob = useMemo(() => new Map(statuses?.map((s) => [s.woNo, s]) ?? []), [statuses]);
  return <BoardStatusContext.Provider value={byJob}>{children}</BoardStatusContext.Provider>;
}

/**
 * Where the board is for an outstanding job, from the nearest `BoardStatusProvider`; undefined
 * while loading, or for a job whose board needs no watching (none needed).
 */
export const useBoardStatus = (woNo: number): JobBoardStatus | undefined => {
  const status = useContext(BoardStatusContext).get(woNo);
  return status?.state === "not_needed" ? undefined : status;
};
