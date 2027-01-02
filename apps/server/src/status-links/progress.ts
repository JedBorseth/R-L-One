import type { IsoDate, OrderProgress } from "@rl-one/domain";
import { type CalendarView, nextNormalDay } from "../production/Calendar.ts";
import { spanForward } from "../production/PlanSuggestions.ts";

/** Pure, so the rules are tested without a database. */

interface CallOffFacts {
  readonly seq: number;
  readonly dueOn: IsoDate;
  readonly quantity: number;
  readonly reference: string;
  readonly despatchedQty: number;
}

export interface LineFacts {
  readonly quantity: number;
  readonly despatchedQty: number;
  readonly status: "open" | "complete" | "cancelled";
  readonly dueOn: IsoDate;
  /** The line's works order status; null when it has none (sold from stock, bought in). */
  readonly jobStatus: string | null;
  /** Work has started on its job, one split from it, or for a kit a component's. */
  readonly started: boolean;
  /** One of those jobs can't start for want of board, or of goods it is made from. */
  readonly waitingForMaterials: boolean;
  readonly planned: boolean;
  /** A job still open, or a PO still to come, will bring more of it. */
  readonly moreComing: boolean;
  /** The whole item is bought from a supplier, not made here. */
  readonly boughtIn: boolean;
  /**
   * The later of the job's plan (`plannedReadyOn`) and a supplier's work due back; null with
   * neither.
   */
  readonly readyOn: IsoDate | null;
  /** The job's pallets, or the free stock other lines' earlier deliveries leave it. */
  readonly stockOnHand: number;
  readonly callOffs: ReadonlyArray<CallOffFacts>;
}

/** The last operation the job runs here, as planned. */
interface PlannedOperation {
  readonly machineCode: string;
  readonly plannedOn: IsoDate;
  /** Set-up and run time for the whole planned quantity. */
  readonly machineHours: number;
}

/**
 * Its last operation runs from its planned day over the machine's normal working days, then the
 * planning buffer. The mirror of the suggested plan dates, so a job planned on its suggestion is
 * ready by its due date.
 */
export const plannedReadyOn = (
  view: CalendarView,
  op: PlannedOperation,
  bufferDays: number,
): IsoDate => {
  let day = spanForward(view, op.machineCode, op.plannedOn, op.machineHours).end;
  for (let i = 0; i < bufferDays; i++) day = nextNormalDay(view, op.machineCode, day, true);
  return day;
};

const later = (a: IsoDate, b: IsoDate): IsoDate => (a > b ? a : b);

export const latest = (a: IsoDate | null, b: IsoDate | null): IsoDate | null =>
  a === null ? b : b === null ? a : later(a, b);

/**
 * Null when the day is before `today`: the page then says "to be confirmed" rather than show a date
 * that has passed.
 */
const deliveryEta = (
  dueOn: IsoDate,
  ready: boolean,
  readyOn: IsoDate | null,
  today: IsoDate,
): IsoDate | null => {
  const eta = ready || readyOn === null ? dueOn : later(dueOn, readyOn);
  return eta < today ? null : eta;
};

/** "In production" only once work has started: a customer told so on day one asks for the goods. */
const beingMade = (line: LineFacts): OrderProgress =>
  line.started
    ? "in_production"
    : line.waitingForMaterials
      ? "waiting_materials"
      : line.planned
        ? "scheduled"
        : "received";

interface DeliveryState {
  readonly progress: OrderProgress;
  readonly eta: IsoDate | null;
}

/**
 * Finished stock goes to the earliest call-off first. The line's ETA is its next delivery's. Part
 * shipped with the rest neither in stock nor coming, it has none: a rest nobody is making is not
 * promised for a day.
 */
export const describeLine = (
  line: LineFacts,
  today: IsoDate,
): DeliveryState & { readonly callOffs: ReadonlyArray<CallOffFacts & DeliveryState> } => {
  const outstanding = line.quantity - line.despatchedQty;
  const closed = line.status === "complete" || outstanding <= 0;
  const made = line.jobStatus === "complete";
  const waiting = line.boughtIn ? "on_order" : beingMade(line);

  /** The state of `owed` more to ship on `dueOn`, once `before` has been shipped ahead of it. */
  const state = (
    owed: number,
    before: number,
    despatched: number,
    dueOn: IsoDate,
  ): DeliveryState => {
    if (closed || owed <= 0) return { progress: "shipped", eta: null };
    const here = line.stockOnHand >= before + owed;
    const ready = made || here;
    return {
      progress: despatched > 0 ? "part_shipped" : ready ? "ready" : waiting,
      eta:
        line.despatchedQty > 0 && !here && !line.moreComing
          ? null
          : deliveryEta(dueOn, ready, line.readyOn, today),
    };
  };

  let before = 0;
  // A line closed early never ships its other call-offs: leave them out.
  const live = closed ? line.callOffs.filter((c) => c.despatchedQty > 0) : line.callOffs;
  const callOffs = live.map((c) => {
    const owed = Math.max(c.quantity - c.despatchedQty, 0);
    const described = { ...c, ...state(owed, before, c.despatchedQty, c.dueOn) };
    before += owed;
    return described;
  });
  const lastDue = line.callOffs.reduce((day, c) => later(day, c.dueOn), line.dueOn);
  const next =
    callOffs.find((c) => c.progress !== "shipped") ??
    state(outstanding, 0, line.despatchedQty, lastDue);
  return {
    progress: state(outstanding, 0, line.despatchedQty, line.dueOn).progress,
    eta: next.eta,
    callOffs,
  };
};
