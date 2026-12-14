import { ETA_BUFFER_WORKING_DAYS, type IsoDate, type OrderProgress } from "@rl-one/domain";
import { addDays, weekday } from "../production/Calendar.ts";

/**
 * How the status page describes an order line: its progress and when the rest should ship.
 * Pure, so the rules are tested without a database.
 */

/** What the status query reads for a line. */
export interface LineFacts {
  readonly quantity: number;
  readonly despatchedQty: number;
  /** The order line's status. */
  readonly status: "open" | "complete" | "cancelled";
  readonly dueOn: IsoDate;
  /** The line's works order status; null when it has none (sold from stock, bought in). */
  readonly jobStatus: string | null;
  /** The planned day of the job's last operation (highest sequence); null if not planned. */
  readonly lastOpPlannedOn: IsoDate | null;
  /** Finished stock that could ship on it: the job's pallets, or free stock without a job. */
  readonly stockOnHand: number;
}

const isWeekend = (day: string) => {
  const dow = weekday(day);
  return dow === 0 || dow === 6;
};

/** `days` working days (Monday to Friday) after `day`. */
export const addWorkingDays = (day: string, days: number): IsoDate => {
  let result = day as IsoDate;
  for (let left = days; left > 0; ) {
    result = addDays(result, 1);
    if (!isWeekend(result)) left -= 1;
  }
  return result;
};

/**
 * `shipped` once the line is complete or all of it has gone; `part_shipped` when some has;
 * `ready` when the job is finished or enough finished stock is on hand for what is left;
 * otherwise `in_production`.
 */
export const lineProgress = (line: LineFacts): OrderProgress => {
  const outstanding = line.quantity - line.despatchedQty;
  if (line.status === "complete" || outstanding <= 0) return "shipped";
  if (line.despatchedQty > 0) return "part_shipped";
  if (line.jobStatus === "complete" || line.stockOnHand >= outstanding) return "ready";
  return "in_production";
};

/**
 * When the rest of the line should ship: the job's last planned operation plus
 * `ETA_BUFFER_WORKING_DAYS` working days, else the due date. Null once it has all shipped,
 * and when that day is before `today`: the page then says "to be confirmed" rather than
 * show a date that has passed.
 */
export const lineEta = (line: LineFacts, today: IsoDate): IsoDate | null => {
  if (lineProgress(line) === "shipped") return null;
  const eta =
    line.lastOpPlannedOn !== null
      ? addWorkingDays(line.lastOpPlannedOn, ETA_BUFFER_WORKING_DAYS)
      : line.dueOn;
  return eta < today ? null : eta;
};
