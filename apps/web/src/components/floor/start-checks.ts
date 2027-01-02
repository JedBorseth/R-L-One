import type { FloorJob, JobBoardStatus } from "@rl-one/domain";
import { bookingWarning } from "@/components/production/booking-warning";
import { formatDate } from "@/lib/format";

/**
 * Why a job can't be started, or should not be yet, each in the operator's words with who
 * puts it right (Trello card 102: "Board not in, due 12/28/26. See purchasing."). `stops`
 * reasons keep the Start buttons away; the others warn, and the job can still be started (the
 * old system refused some of them: docs/departures.md, "Booking rules").
 */
export interface StartProblem {
  readonly key: string;
  readonly text: string;
  /** Who fixes it: "See purchasing." */
  readonly who: string;
  /** It can't be started at all until this is put right. */
  readonly stops: boolean;
  /** Its board is in and only has to be issued, which this person may do. */
  readonly issues: boolean;
}

/** The previous step, as an operator names it. */
const placeName = (code: string | null | undefined) =>
  code === "outwork" ? "outwork (a supplier)" : (code ?? "the step before");

export const startProblems = (
  job: FloorJob,
  {
    board,
    canBook,
    canIssue,
  }: {
    readonly board: JobBoardStatus | undefined;
    readonly canBook: boolean;
    readonly canIssue: boolean;
  },
): ReadonlyArray<StartProblem> => {
  const problems: Array<StartProblem> = [];
  const add = (key: string, text: string, who: string, stops: boolean, issues = false) =>
    problems.push({ key, text, who, stops, issues });
  if (!canBook) {
    add(
      "account",
      "You can look at jobs here, but your account can't book production.",
      "Ask an admin for the Shop floor role.",
      true,
    );
  }
  if (job.kitJob) {
    add(
      "kit",
      "Kits are put together by a crew, not timed here.",
      "The office books them on the job's page.",
      true,
    );
  } else if (job.handWork) {
    add(
      "hand",
      "Hand work is not timed here.",
      "The office books the crew on the job's page.",
      true,
    );
  } else if (job.manualTime) {
    add(
      "manual",
      "Time on this step is entered by hand, not timed.",
      "The office books it on the job's page.",
      true,
    );
  }
  if (job.hold) {
    add("hold", `This job is on hold: ${job.hold.reason}.`, "See planning.", true);
  }
  if (job.shippedInFull) {
    add(
      "shipped",
      `Its order ${job.orderClosedShort ? "was closed short" : "has already shipped in full"}, so nobody is waiting for this job.`,
      "Ask the office whether it is still wanted.",
      false,
    );
  }
  if (job.boardMissing) {
    const state = board?.state;
    const notIn =
      state === "to_order"
        ? "The board for this job hasn't been ordered yet."
        : state === "ordered" || state === "late"
          ? `The board for this job is not in yet${board?.dueOn ? `, due ${formatDate(board.dueOn)}` : ""}${state === "late" ? " (late)" : ""}.`
          : "The board for this job has not been issued to it.";
    const waits = state === "to_order" || state === "ordered" || state === "late";
    const who = waits
      ? "See purchasing."
      : canIssue
        ? "Issue it here first, or see the warehouse."
        : "See the warehouse or the office to issue it.";
    add("board", notIn, who, true, !waits && canIssue);
  }
  const warning = bookingWarning(job.jobSheetPrinted, job.loadedQty);
  if (warning === "sheet_not_printed") {
    add(
      "sheet",
      job.jobSheetVoidNote
        ? `${job.jobSheetVoidNote}: the sheet on the floor is out of date.`
        : "The job sheet hasn't been printed, so the job isn't released to the floor yet.",
      "See planning.",
      false,
    );
  } else if (warning === "not_loaded") {
    const prev = placeName(job.previousMachineCode);
    add(
      "previous",
      `Nothing has been booked on ${prev} yet, so none of the job has reached this machine.`,
      job.previousMachineCode && job.previousMachineCode !== "outwork"
        ? `See the ${prev} operator, or the office.`
        : "See the office.",
      false,
    );
  }
  for (const [i, t] of (board?.tooling ?? []).entries()) {
    const what = t.kind === "die" ? "die" : "print plates";
    const due = t.dueOn ? `, due ${formatDate(t.dueOn)}` : "";
    add(
      `tool-${i}`,
      t.state === "to_order"
        ? `The ${what} for this job hasn't been ordered yet.`
        : `The ${what} for this job ${t.state === "late" ? "is late" : "is on order"}${due}.`,
      "See purchasing.",
      false,
    );
  }
  for (const [i, ink] of (board?.ink ?? []).entries()) {
    const due = ink.dueOn ? `, due ${formatDate(ink.dueOn)}` : "";
    add(
      `ink-${i}`,
      ink.state === "to_order"
        ? `${ink.colour} ink hasn't been ordered yet.`
        : `${ink.colour} ink ${ink.state === "late" ? "is late" : "is on order"}${due}.`,
      "See purchasing.",
      false,
    );
  }
  return problems;
};
