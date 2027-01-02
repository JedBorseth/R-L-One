import { useAtomValue } from "@effect/atom-react";
import {
  boardLateForRun,
  type JobBoard,
  type JobBoardState,
  type JobBoardStatus,
  type JobInkStatus,
  type JobToolingStatus,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import { AskStaff } from "@/components/asks/ask-staff";
import { PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { boardStatusesQuery, jobBoardStatusQuery } from "@/rpc/queues";

/**
 * Where a job's board is (docs/quote-to-invoice-gaps.md 4.8), as the server works it out
 * (`jobBoardStatus`).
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

/** "Board late for this run, due 01/28/27": it is expected after the job is planned to run. */
const lateForRunText = (status: JobBoardStatus): string | null =>
  boardLateForRun(status) && status.lastDueOn !== null
    ? `Board late for this run, due ${formatDate(status.lastDueOn)}`
    : null;

const partInText = ({ state, heldQty, issuedQty, neededQty }: JobBoardStatus): string | null =>
  state === "received" && neededQty !== null && heldQty + issuedQty < neededQty
    ? `Board ${formatInteger(heldQty + issuedQty)} of ${formatInteger(neededQty)} in`
    : null;

/** The tone of a job's board: its state's, or a warning when it comes too late for the run. */
export const boardStatusTone = (status: JobBoardStatus): Tone =>
  boardLateForRun(status) ? "critical" : boardStateTone[status.state];

/** "Board due 12 Dec", "Board late (due 3 Dec)", "Board in, not issued". */
export const boardStatusText = (status: JobBoardStatus): string =>
  [partInText(status), lateForRunText(status)].filter((t) => t !== null).join(". ") ||
  boardStateText(status);

/** On the plan the card's own flag says that it comes after the day it runs. */
export const boardPlanText = (status: JobBoardStatus): string =>
  partInText(status) ?? boardStateText(status);

/** What a board state says by itself, for a list that knows no more than that. */
export const boardStateText = (status: Pick<JobBoardStatus, "state" | "dueOn">): string => {
  const due = status.dueOn && formatDate(status.dueOn);
  const texts: Record<JobBoardState, string> = {
    not_needed: "No board needed",
    to_order: "Board to order",
    from_stock: "Board from stock",
    ordered: due ? `Board due ${due}` : "Board ordered",
    late: due ? `Board late, due ${due}` : "Board late",
    received: "Board in, not issued",
    issued: "Board issued",
  };
  return texts[status.state];
};

/**
 * "Short 716 sheets of stock board", else null. "Board from stock" alone reads as if the board
 * were there.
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
 * A die or plate set the job waits for (Trello cards 69 and 105): "Die late, due 03/01/27", "Die
 * ZZ-101 needs repair: Rule broken".
 */
export const toolingStatusText = (t: JobToolingStatus): string => {
  const what = t.kind === "die" ? "Die" : "Plates";
  const due = t.dueOn ? `, due ${formatDate(t.dueOn)}` : "";
  const texts: Record<JobToolingStatus["state"], string> = {
    to_order: `${what} to order`,
    on_order: `${what} on order${due}`,
    late: `${what} late${due}`,
    repair: `${what}${t.number ? ` ${t.number}` : ""} need${t.kind === "die" ? "s" : ""} repair${t.note ? `: ${t.note}` : ""}`,
  };
  return texts[t.state];
};

export const toolingStateTone: Record<JobToolingStatus["state"], Tone> = {
  to_order: "critical",
  on_order: "info",
  late: "critical",
  repair: "critical",
};

/** An ink the job waits for (docs/ink.md): "Ink on order: Grey, due 03/14/27". */
export const inkStatusText = (ink: JobInkStatus): string => {
  const due = ink.dueOn ? `, due ${formatDate(ink.dueOn)}` : "";
  const texts: Record<JobInkStatus["state"], string> = {
    to_order: `Ink to order: ${ink.colour}`,
    on_order: `Ink on order: ${ink.colour}${due}`,
    late: `Ink late: ${ink.colour}${due}`,
  };
  return texts[ink.state];
};

export const inkStateTone: Record<JobInkStatus["state"], Tone> = {
  to_order: "critical",
  on_order: "info",
  late: "critical",
};

interface Wait {
  readonly key: string;
  readonly text: string;
  readonly tone: Tone;
}

const partsWaited = (status: JobBoardStatus): ReadonlyArray<Wait> => [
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

/** All a job waits for: its board while it is still to buy or on order, then `partsWaited`. */
const allWaited = (status: JobBoardStatus | undefined): ReadonlyArray<Wait> => {
  if (status === undefined) return [];
  const board =
    ["to_order", "late", "ordered"].includes(status.state) ||
    (partInText(status) !== null && status.onOrderQty > 0) ||
    boardLateForRun(status);
  return [
    ...(board
      ? [{ key: "board", text: boardStatusText(status), tone: boardStatusTone(status) }]
      : []),
    ...partsWaited(status),
  ];
};

const waitsText = (waits: ReadonlyArray<Wait>) => waits.map((w) => w.text).join("; ");

const ink: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  info: "text-info-ink",
  success: "text-success-ink",
  warning: "text-warning-ink",
  serious: "text-serious-ink",
  critical: "text-critical-ink",
  brand: "text-foreground",
};

/**
 * For cards too small for a badge. `late` is for a card on the plan: whether the board comes after
 * the day of that very step, which the card's flag says in words.
 */
export function BoardStatusLine({
  status,
  board,
  late,
  className,
}: {
  readonly status: JobBoardStatus;
  readonly board?: JobBoard | null | undefined;
  readonly late?: boolean;
  readonly className?: string;
}) {
  const short = boardShortText(board);
  const tone =
    short !== null || late
      ? "critical"
      : late === undefined
        ? boardStatusTone(status)
        : boardStateTone[status.state];
  return (
    <>
      {status.state !== "not_needed" && (
        <span className={cn("block truncate", ink[tone], className)}>
          {short ?? (late === undefined ? boardStatusText(status) : boardPlanText(status))}
        </span>
      )}
      {partsWaited(status).map((w) => (
        <span key={w.key} className={cn("block truncate", ink[w.tone], className)}>
          {w.text}
        </span>
      ))}
    </>
  );
}

/** The board, dies, plates and inks a job waits for, on one line (the jobs list); a dash when none. */
export function JobWaitsFor({ woNo }: { readonly woNo: number }) {
  const waits = allWaited(useBoardStatus(woNo));
  if (useBoardStatuses().state === "loading") {
    // As wide as the answer, or the table would be fitted to the screen again when it comes.
    return (
      <OneLine fill className="line-clamp-2 min-w-20 text-xs whitespace-normal">
        <span data-loading="" className="invisible">
          Waiting
        </span>
      </OneLine>
    );
  }
  if (waits.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div data-testid="job-tooling">
      {/* Two lines, as the first thing it waits for needs; what follows may end in "…". */}
      <OneLine
        fill
        text={waitsText(waits)}
        className="line-clamp-2 min-w-20 text-xs whitespace-normal"
      >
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
 * Nothing while loading or not allowed. A job that is finished or cancelled waits for nothing, so
 * all it says is that its board was issued.
 */
export function JobBoardBadge({
  woNo,
  outstanding,
}: {
  readonly woNo: number;
  readonly outstanding: boolean;
}) {
  const { canCall } = useAccess();
  const status = useJobBoardStatus(woNo);
  if (!status) return null;
  const poLinks = (poNos: ReadonlyArray<number>, kind: string, testId: string) =>
    canCall("getPurchaseOrder") &&
    poNos.length > 0 && (
      <span className="text-sm font-normal tracking-normal" data-testid={testId}>
        {poNos.map((poNo, i) => (
          <span key={poNo}>
            {i > 0 && ", "}
            <PurchaseOrderLink poNo={poNo}>
              {kind} PO {poNo}
            </PurchaseOrderLink>
          </span>
        ))}
      </span>
    );
  const toolingPos = new Set(status.tooling.map((t) => t.poNo).filter((poNo) => poNo !== null));
  return (
    <>
      {(outstanding || status.state === "issued") && (
        <StatusBadge tone={boardStatusTone(status)}>{boardStatusText(status)}</StatusBadge>
      )}
      {outstanding &&
        partsWaited(status).map((w) => (
          <StatusBadge key={w.key} tone={w.tone}>
            {w.text}
          </StatusBadge>
        ))}
      {poLinks(status.poNos, "Board", "job-board-pos")}
      {poLinks([...toolingPos], "Tooling", "job-tooling-pos")}
    </>
  );
}

const useJobBoardStatus = (woNo: number): JobBoardStatus | undefined => {
  const today = useToday();
  const result = useAtomValue(
    queryIf(useAccess().canCall("jobBoardStatus"), () => jobBoardStatusQuery(today, woNo)),
  );
  return AsyncResult.isSuccess(result) ? result.value?.[0] : undefined;
};

export function AskForBoard({ woNo }: { readonly woNo: number }) {
  const state = useJobBoardStatus(woNo)?.state;
  if (state !== "from_stock" && state !== "received") return null;
  return <AskStaff kind="issueBoard" recordKey={String(woNo)} />;
}

/** What the provider knows: `off` for staff who can't see it, or with no provider. */
interface BoardStatuses {
  readonly state: "off" | "loading" | "failed" | "ready";
  readonly byJob: ReadonlyMap<number, JobBoardStatus>;
}
const BoardStatusContext = createContext<BoardStatuses>({ state: "off", byJob: new Map() });

/**
 * Loads where the board is for every outstanding job once, for the cards below it
 * (`useBoardStatus`).
 */
export function BoardStatusProvider({ children }: { readonly children: ReactNode }) {
  const allowed = useAccess().canCall("jobBoardStatus");
  if (!allowed) return children;
  return <LoadedBoardStatusProvider>{children}</LoadedBoardStatusProvider>;
}

function LoadedBoardStatusProvider({ children }: { readonly children: ReactNode }) {
  const today = useToday();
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

export const useBoardStatuses = (): BoardStatuses => useContext(BoardStatusContext);

/**
 * Undefined while loading, or for a job with nothing to watch. A job with no board but a die on
 * order still comes back, state `not_needed`.
 */
export const useBoardStatus = (woNo: number): JobBoardStatus | undefined => {
  const status = useContext(BoardStatusContext).byJob.get(woNo);
  return status?.state === "not_needed" && status.tooling.length === 0 && status.ink.length === 0
    ? undefined
    : status;
};

/**
 * Yes while that loads, as a job nearly always waits for something: the jobs list has its column
 * from the start, and isn't fitted to the screen a second time when the answer comes.
 */
export const useAnyWaits = (jobs: ReadonlyArray<{ readonly woNo: number }>): boolean => {
  const { state, byJob } = useBoardStatuses();
  return state === "loading" || jobs.some((job) => allWaited(byJob.get(job.woNo)).length > 0);
};

/** What each job waits for, in the words of its cell (`JobWaitsFor`); "" for nothing. */
export const useWaitsText = () => {
  const statuses = useContext(BoardStatusContext).byJob;
  return useCallback(
    (job: { readonly woNo: number }) => waitsText(allWaited(statuses.get(job.woNo))),
    [statuses],
  );
};
