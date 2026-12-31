import { qty } from "@/lib/format";

/**
 * "Operation complete" on the office screens that book production: the booking dialog, stopping
 * a timer, and batch bookings. Most bookings finish the step, so the box is ticked until
 * somebody says otherwise; a partial run unticks it.
 */

/** Null until somebody sets the box by hand; from then on their choice stands. */
export type ChosenComplete = boolean | null | undefined;

interface Progress {
  readonly plannedQty: number;
  readonly bookedQty: number;
}

/** Quantities are to 3 decimals; less than this is rounding. */
const EPSILON = 0.0005;

const shortBy = (op: Progress, goodQty: number) => op.plannedQty - op.bookedQty - goodQty;

/**
 * Whether the box is ticked. Left alone it follows the good quantity: with none (time only,
 * scrap only, a setup or downtime timer) nothing was finished, so it is not.
 */
export const isComplete = (chosen: ChosenComplete, goodQty: number) => chosen ?? goodQty > 0;

/** What to say beside a ticked box when the step is short of its plan; null when it is not. */
export const shortOfPlan = (op: Progress, goodQty: number): string | null => {
  const short = shortBy(op, goodQty);
  return op.plannedQty > 0 && short > EPSILON
    ? `${qty(short)} short of the ${qty(op.plannedQty)} planned. Untick if you are running the rest later.`
    : null;
};

/**
 * What the booking sends. A box set by hand is sent as it stands, so unticking keeps the step
 * open even at its planned quantity. Left alone, a last step that reaches its plan is left to
 * the server, which completes it and remembers that it completed itself: a correction that
 * takes it back below the plan then reopens the job.
 */
export const completePayload = (
  chosen: ChosenComplete,
  goodQty: number,
  op: Progress & { readonly last: boolean },
): { readonly completeOperation?: boolean } => {
  if (chosen != null) return { completeOperation: chosen };
  if (goodQty <= 0 || (op.last && op.plannedQty > 0 && shortBy(op, goodQty) <= EPSILON)) return {};
  return { completeOperation: true };
};

/**
 * The steps before `op` that could have been run together with it: still open, for the same
 * quantity (the same good count fits each), and booked the same way (a crew's work asks how many
 * people, a machine's doesn't).
 */
export const runTogetherWith = <
  Op extends { readonly seq: number; readonly plannedQty: number; readonly handWork: boolean },
>(
  op: Op | undefined,
  bookable: ReadonlyArray<Op>,
): ReadonlyArray<Op> =>
  op === undefined
    ? []
    : bookable
        .filter(
          (o) => o.seq < op.seq && o.plannedQty === op.plannedQty && o.handWork === op.handWork,
        )
        .sort((a, b) => a.seq - b.seq);
