import { useAtomValue } from "@effect/atom-react";
import type {
  JobBoard,
  JobBoardState,
  JobBoardStatus,
  JobInkStatus,
  JobToolingStatus,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import { AskStaff } from "@/components/asks/ask-staff";
import { PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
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
      return status.dueOn ? `Board due ${formatDate(status.dueOn)}` : "Board ordered";
    case "late":
      return status.dueOn ? `Board late, due ${formatDate(status.dueOn)}` : "Board late";
    case "received":
      return "Board in, not issued";
    case "issued":
      return "Board issued";
  }
};

/**
 * "Short 716 sheets of stock board" for a job cut from stock that has too few sheets left for it;
 * null for any other. "Board from stock" alone reads as if the board were there.
 */
export const boardShortText = (board: JobBoard | null | undefined): string | null => {
  if (board?.source !== "stock" || board.inStock || board.state !== "from_stock") {
    return null;
  }
  const short = Math.ceil(
    board.sheetsRequired - board.issuedQty - board.heldQty - Math.max(board.stockQty, 0),
  );
  return short > 0
    ? `Short ${formatInteger(short)} sheet${short === 1 ? "" : "s"} of stock board`
    : null;
};

/**
 * A die or plate set the job waits for (Trello card 69): "Die to order", "Plates on order, due
 * 03/14/27", "Die late, due 03/01/27", or "Die ZZ-101 needs repair: Rule broken" (Trello card
 * 105). Planning should not run the job before it is in, or repaired.
 */
export const toolingStatusText = (t: JobToolingStatus): string => {
  const what = t.kind === "die" ? "Die" : "Plates";
  const due = t.dueOn ? `, due ${formatDate(t.dueOn)}` : "";
  switch (t.state) {
    case "to_order":
      return `${what} to order`;
    case "on_order":
      return `${what} on order${due}`;
    case "late":
      return `${what} late${due}`;
    case "repair":
      return `${what}${t.number ? ` ${t.number}` : ""} need${t.kind === "die" ? "s" : ""} repair${t.note ? `: ${t.note}` : ""}`;
  }
};

export const toolingStateTone: Record<JobToolingStatus["state"], Tone> = {
  to_order: "critical",
  on_order: "info",
  late: "critical",
  repair: "critical",
};

/**
 * An ink the job waits for (docs/ink.md): "Ink to order: Reflex Blue", "Ink on order: Grey, due
 * 03/14/27". Planning should not run the job before it is in.
 */
export const inkStatusText = (ink: JobInkStatus): string => {
  const due = ink.dueOn ? `, due ${formatDate(ink.dueOn)}` : "";
  switch (ink.state) {
    case "to_order":
      return `Ink to order: ${ink.colour}`;
    case "on_order":
      return `Ink on order: ${ink.colour}${due}`;
    case "late":
      return `Ink late: ${ink.colour}${due}`;
  }
};

export const inkStateTone: Record<JobInkStatus["state"], Tone> = {
  to_order: "critical",
  on_order: "info",
  late: "critical",
};

/** Board still to buy, or on order: what a job waits for besides its die, plates and ink. */
const boardWait = (status: JobBoardStatus) =>
  status.state === "to_order" || status.state === "late" || status.state === "ordered"
    ? [{ key: "board", text: boardStatusText(status), tone: boardStateTone[status.state] }]
    : [];

/** What the board status says about a job's die, plates and inks, as text and tone. */
const waitsFor = (status: JobBoardStatus) => [
  ...status.tooling.map((t, i) => ({
    key: `${t.kind}-${t.poNo ?? "new"}-${i}`,
    text: toolingStatusText(t),
    tone: toolingStateTone[t.state],
  })),
  ...status.ink.map((ink, i) => ({
    key: `ink-${ink.colour}-${i}`,
    text: inkStatusText(ink),
    tone: inkStateTone[ink.state],
  })),
];

/** One badge for each die, plate set or ink the job waits for. */
export function ToolingStatusBadges({ status }: { readonly status: JobBoardStatus }) {
  return (
    <>
      {waitsFor(status).map((w) => (
        <StatusBadge key={w.key} tone={w.tone}>
          {w.text}
        </StatusBadge>
      ))}
    </>
  );
}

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

/**
 * One line of small text in the state's colour, for cards too small for a badge. Given the
 * job's `board`, stock board that is short says how many sheets.
 */
export function BoardStatusLine({
  status,
  board,
  className,
}: {
  readonly status: JobBoardStatus;
  readonly board?: JobBoard | null | undefined;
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
  const short = boardShortText(board);
  return (
    <>
      {status.state !== "not_needed" && (
        <span
          className={cn(
            "block truncate",
            ink[short === null ? boardStateTone[status.state] : "critical"],
            className,
          )}
        >
          {short ?? boardStatusText(status)}
        </span>
      )}
      {waitsFor(status).map((w) => (
        <span key={w.key} className={cn("block truncate", ink[w.tone], className)}>
          {w.text}
        </span>
      ))}
    </>
  );
}

/** The board, dies, plates and inks a job waits for, on one line (the jobs list); a dash when none. */
export function JobWaitsFor({ woNo }: { readonly woNo: number }) {
  const status = useBoardStatus(woNo);
  const waits = status ? [...boardWait(status), ...waitsFor(status)] : [];
  if (waits.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div data-testid="job-tooling">
      <OneLine fill text={waits.map((w) => w.text).join("; ")} className="text-xs">
        {waits.map((w, i) => (
          <span key={w.key}>
            {i > 0 && "; "}
            <span className={w.tone === "critical" ? "text-critical-ink" : "text-info-ink"}>
              {w.text}
            </span>
          </span>
        ))}
      </OneLine>
    </div>
  );
}

/**
 * The board badge for one job (its page header), with a link to each purchase order its board
 * is on. Nothing while loading or not allowed. A job that is finished or cancelled waits for
 * nothing, so all it says is that its board was issued.
 */
export function JobBoardBadge(props: { readonly woNo: number; readonly outstanding: boolean }) {
  const allowed = useAccess().canCall("jobBoardStatus");
  if (!allowed) return null;
  return <LoadedJobBoardBadge {...props} />;
}

/** Asks for a job's board to be issued, once there is board here to issue. */
export function AskForBoard({ woNo }: { readonly woNo: number }) {
  const today = todayIso();
  const result = useAtomValue(
    queryIf(useAccess().canCall("jobBoardStatus"), () => jobBoardStatusQuery(today, woNo)),
  );
  const state = AsyncResult.isSuccess(result) ? result.value?.[0]?.state : undefined;
  if (state !== "from_stock" && state !== "received") return null;
  return <AskStaff kind="issueBoard" recordKey={String(woNo)} />;
}

function LoadedJobBoardBadge({
  woNo,
  outstanding,
}: {
  readonly woNo: number;
  readonly outstanding: boolean;
}) {
  const today = todayIso();
  const result = useAtomValue(jobBoardStatusQuery(today, woNo));
  const status = AsyncResult.isSuccess(result) ? result.value[0] : undefined;
  const seesPos = useAccess().canCall("getPurchaseOrder");
  if (!status) return null;
  const toolingPos = [...new Set(status.tooling.flatMap((t) => (t.poNo === null ? [] : [t.poNo])))];
  return (
    <>
      {(outstanding || status.state === "issued") && <BoardStatusBadge status={status} />}
      {outstanding && <ToolingStatusBadges status={status} />}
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
      {seesPos && toolingPos.length > 0 && (
        <span className="text-sm font-normal tracking-normal" data-testid="job-tooling-pos">
          {toolingPos.map((poNo, i) => (
            <span key={poNo}>
              {i > 0 && ", "}
              <PurchaseOrderLink poNo={poNo}>Tooling PO {poNo}</PurchaseOrderLink>
            </span>
          ))}
        </span>
      )}
    </>
  );
}

/** What the provider knows: `off` for staff who can't see it, or with no provider. */
interface BoardStatuses {
  readonly state: "off" | "loading" | "failed" | "ready";
  readonly byJob: ReadonlyMap<number, JobBoardStatus>;
}
const BoardStatusContext = createContext<BoardStatuses>({ state: "off", byJob: new Map() });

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
  const failed = statuses === undefined && AsyncResult.isFailure(result);
  const value = useMemo(
    (): BoardStatuses => ({
      state: statuses !== undefined ? "ready" : failed ? "failed" : "loading",
      byJob: new Map(statuses?.map((s) => [s.woNo, s]) ?? []),
    }),
    [statuses, failed],
  );
  return <BoardStatusContext.Provider value={value}>{children}</BoardStatusContext.Provider>;
}

/** Every outstanding job's status, from the nearest provider, and whether it has loaded. */
export const useBoardStatuses = (): BoardStatuses => useContext(BoardStatusContext);

/**
 * Where the board is for an outstanding job, from the nearest `BoardStatusProvider`; undefined
 * while loading, or for a job with nothing to watch (no board needed and no die, plates or ink
 * awaited). A job with no board but a die on order still comes back, state `not_needed`.
 */
export const useBoardStatus = (woNo: number): JobBoardStatus | undefined => {
  const status = useContext(BoardStatusContext).byJob.get(woNo);
  return status?.state === "not_needed" && status.tooling.length === 0 && status.ink.length === 0
    ? undefined
    : status;
};

/** Whether any of these jobs waits for board, a die, plates or an ink, from the nearest provider. */
export const useAnyWaits = (jobs: ReadonlyArray<{ readonly woNo: number }>): boolean => {
  const statuses = useContext(BoardStatusContext).byJob;
  return jobs.some((job) => {
    const status = statuses.get(job.woNo);
    return status !== undefined && boardWait(status).length + waitsFor(status).length > 0;
  });
};
