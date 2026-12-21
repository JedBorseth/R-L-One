/** What usually comes next on a job: its page makes that button the main one. */
export type JobStep = "print" | "issue" | "book" | "stock" | "ship" | "complete";

export interface JobProgress {
  /** Open or in progress. */
  readonly outstanding: boolean;
  readonly sheetPrinted: boolean;
  /** Something has been booked on the job, so it is on the floor whatever its sheet says. */
  readonly started: boolean;
  readonly boardMissing: boolean;
  /** A route step still to do. */
  readonly stepsLeft: boolean;
  /** Made and not booked to stock yet, or for a kit job, kits still to assemble. */
  readonly stockWaiting: boolean;
  /** The job's own pallets have goods its order still needs. */
  readonly readyToShip: boolean;
  /** Shipped in full but still open, or complete with stock left over. */
  readonly toClose: boolean;
}

/**
 * The next step of a job, of those the viewer `may` do; null when nothing is waiting. In the
 * order the work goes: sheet, board, production, stock, shipping, completing.
 */
export const nextJobStep = (
  job: JobProgress,
  may: Readonly<Record<JobStep, boolean>>,
): JobStep | null => {
  const waiting: Record<JobStep, boolean> = {
    print: job.outstanding && !job.sheetPrinted && !job.started,
    issue: job.outstanding && job.boardMissing,
    book: job.outstanding && job.stepsLeft && !job.boardMissing && !job.toClose,
    stock: job.stockWaiting && !job.toClose,
    ship: job.readyToShip,
    complete: job.toClose,
  };
  const order = ["print", "issue", "book", "stock", "ship", "complete"] as const;
  return order.find((step) => waiting[step] && may[step]) ?? null;
};
