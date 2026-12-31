import { boxesFromBoard, type JobCheckFacts } from "@rl-one/domain";
import { formatInteger } from "@/lib/format";

/** More than this many times what is planned is asked about first, for a slipped digit. */
const SUSPICIOUS = 1.5;

/**
 * Why a typed count looks wrong, or null when it doesn't. A job number is short enough to pass
 * for a quantity, so a job sheet scanned into the count is recognised by the number itself.
 */
export const countDoubt = (count: {
  readonly woNo: number;
  readonly plannedQty: number;
  readonly bookedQty: number;
  readonly goodQty: number;
  readonly scrapQty: number;
}): string | null => {
  const { woNo, plannedQty, bookedQty, goodQty, scrapQty } = count;
  if (goodQty === woNo || scrapQty === woNo) {
    return `${woNo} is this job's number. Was the job sheet scanned into the count?`;
  }
  if (
    plannedQty > 0 &&
    goodQty + scrapQty > 0 &&
    bookedQty + goodQty + scrapQty > plannedQty * SUSPICIOUS
  ) {
    return `That is a lot more than the ${formatInteger(plannedQty)} planned.`;
  }
  return null;
};

/** A step of the job's route, as the check reads it. */
interface RouteStep {
  readonly seq: number;
  readonly machineCode: string;
  readonly plannedQty: number;
  readonly bookedQty: number;
  readonly completedAt: Date | null;
  readonly outsideProcess: string | null;
  /** The outer box or a laminated one's sleeve: only steps of the same piece feed each other. */
  readonly piece?: string;
}

const EPS = 1e-6;
const howMany = (n: number, one: string) => `${formatInteger(n)} ${one}${n === 1 ? "" : "s"}`;

/**
 * Why a typed count can't be right, with the figures, or null when it can: more than the machine
 * before sent, more than the sheets issued make, or more than ordered on a job that is not to go
 * over. A sum that can't be worked out (sheets counted on one step and boxes on the next, board
 * of an unknown number up, nothing booked before) asks nothing. It only asks: whoever counts
 * says why it is right and books it.
 */
export const countOver = (count: {
  readonly step: {
    readonly seq: number;
    readonly plannedQty: number;
    readonly bookedQty: number;
    readonly scrappedQty: number;
  };
  readonly route: ReadonlyArray<RouteStep>;
  /** Null until they are read, or for staff who may not read them. */
  readonly facts: Pick<
    JobCheckFacts,
    "boards" | "jobQty" | "layout" | "needsBoard" | "noOverruns" | "orderQty" | "piecesPerBox"
  > | null;
  readonly goodQty: number;
  readonly scrapQty: number;
}): string | null => {
  const { step, route, facts, goodQty, scrapQty } = count;
  if (goodQty + scrapQty <= 0) return null;
  const good = step.bookedQty + goodQty;
  const used = good + step.scrappedQty + scrapQty;
  const usedText = `That makes ${formatInteger(used)} here${
    used > good ? ", scrap included" : ""
  }, more than the`;

  const own = route.find((o) => o.seq === step.seq);
  const before = route
    .filter((o) => o.seq < step.seq && o.piece === own?.piece)
    .reduce<RouteStep | null>((last, o) => (last === null || o.seq > last.seq ? o : last), null);
  const came =
    before !== null && before.bookedQty > 0 && before.plannedQty === step.plannedQty
      ? before.bookedQty
      : null;

  const boxes = facts === null ? null : boxesFromBoard(facts, facts.boards);
  // The step may count sheets where the job counts boxes.
  const makes =
    boxes === null || !facts || facts.jobQty <= 0
      ? null
      : Math.floor((boxes * step.plannedQty) / facts.jobQty + EPS);

  const reasons: Array<string> = [];
  if (came !== null && used > came + EPS && (makes === null || came <= makes)) {
    const from = before!.outsideProcess === null ? before!.machineCode : "outwork";
    reasons.push(
      before!.completedAt === null
        ? `${usedText} ${formatInteger(came)} booked on ${from} so far.`
        : `${usedText} ${formatInteger(came)} that came from ${from}.`,
    );
  } else if (makes !== null && used > makes + EPS) {
    const sheets = facts!.boards.reduce((sum, b) => sum + b.sheets, 0);
    reasons.push(
      `${usedText} ${formatInteger(makes)} that the ${howMany(sheets, "sheet")} issued can make.`,
    );
  }
  if (facts?.noOverruns && facts.orderQty !== null && step.plannedQty === facts.jobQty) {
    // One order line may be made by several jobs, each for its share.
    const most = Math.min(facts.orderQty, facts.jobQty);
    if (good > most + EPS) {
      reasons.push(
        `That makes ${formatInteger(good)} good, more than the ${formatInteger(most)} ordered, and this job is not to go over.`,
      );
    }
  }
  return reasons.length === 0 ? null : reasons.join(" ");
};

/** Why a count past what is possible is right: kept in the booking's notes for the office. */
export const OVER_REASONS = [
  { code: "counted", description: "Counted again, it is right" },
  { code: "board", description: "More board was used than issued" },
  { code: "before", description: "An earlier count was short" },
  { code: "supervisor", description: "The supervisor said yes" },
] as const;

export const overReasonText = (code: string | null) =>
  OVER_REASONS.find((r) => r.code === code)?.description ?? null;
