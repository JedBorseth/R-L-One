import type { IsoDate, OrderProgress } from "@rl-one/domain";
import { type CalendarView, nextNormalDay } from "../production/Calendar.ts";
import { spanForward } from "../production/PlanSuggestions.ts";

/**
 * How the status page describes an order line: its progress and when the rest should ship.
 * Pure, so the rules are tested without a database.
 */

/** One call-off of a line, in date order. */
export interface CallOffFacts {
  readonly seq: number;
  readonly dueOn: IsoDate;
  readonly quantity: number;
  readonly reference: string;
  readonly despatchedQty: number;
}

/** What the status query reads for a line. */
export interface LineFacts {
  readonly quantity: number;
  readonly despatchedQty: number;
  /** The order line's status. */
  readonly status: "open" | "complete" | "cancelled";
  readonly dueOn: IsoDate;
  /** The line's works order status; null when it has none (sold from stock, bought in). */
  readonly jobStatus: string | null;
  /** Work has started on its job, one split from it, or for a kit a component's. */
  readonly started: boolean;
  /** One of those jobs can't start for want of board, or of goods it is made from. */
  readonly waitingForMaterials: boolean;
  /** Its job has a day on a machine. */
  readonly planned: boolean;
  /** A job still open, or a PO still to come, will bring more of it. */
  readonly moreComing: boolean;
  /** The whole item is bought from a supplier, not made here. */
  readonly boughtIn: boolean;
  /**
   * The day it should be ready: when the job's plan has it ready (`plannedReadyOn`) or a
   * supplier's work on it is due back, whichever is later; null with neither.
   */
  readonly readyOn: IsoDate | null;
  /**
   * Finished stock that could ship on it: the job's pallets, or without a job the free stock that
   * other lines' earlier deliveries leave it.
   */
  readonly stockOnHand: number;
  /** The line's call-off schedule; empty when it ships as one. */
  readonly callOffs: ReadonlyArray<CallOffFacts>;
}

/** The last operation the job runs here, as planned. */
export interface PlannedOperation {
  readonly machineCode: string;
  readonly plannedOn: IsoDate;
  /** Set-up and run time for the whole planned quantity. */
  readonly machineHours: number;
}

/**
 * The day a job planned this way can ship: its last operation runs from its planned day over
 * as many of the machine's normal working days as it needs, then the planning buffer
 * (`PlanningSettings.bufferDays`) in normal working days. Closed days and catch-up Mondays
 * don't count. The mirror of the suggested plan dates, so a job planned on its suggestion is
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

/** The later of two days that may not be known. */
export const latest = (a: IsoDate | null, b: IsoDate | null): IsoDate | null =>
  a === null ? b : b === null ? a : later(a, b);

/**
 * When a delivery due on `dueOn` should ship. Goods that are ready wait for that day; goods
 * still to make ship then too, unless the plan has them ready later. Null when the day is
 * before `today`: the page then says "to be confirmed" rather than show a date that has passed.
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

/**
 * Goods we make, before they are ready. "In production" only once work has started, as our own
 * order list says it (`UNSHIPPED_LINE_STAGE`): a customer told so on day one asks for the goods.
 */
const beingMade = (line: LineFacts): OrderProgress =>
  line.started
    ? "in_production"
    : line.waitingForMaterials
      ? "waiting_materials"
      : line.planned
        ? "scheduled"
        : "received";

export interface DeliveryState {
  readonly progress: OrderProgress;
  readonly eta: IsoDate | null;
}

/**
 * The line's progress and ETA, and each call-off's.
 *
 * Progress is `shipped` once it is closed or all of it has gone; `part_shipped` when some has;
 * `ready` when the job is finished or enough finished stock is on hand for what is left
 * (stock goes to the earliest call-off first); otherwise `on_order` for goods we buy in, and for
 * those we make how far they have got (`beingMade`).
 *
 * The line's ETA is its next delivery's: the next call-off not fully shipped, else (with none,
 * or once they have all gone) the rest of the line, due on the line's date or the last
 * call-off's if that is later. Part shipped with the rest neither in stock nor coming, it has none:
 * a rest nobody is making is not promised for a day.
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
