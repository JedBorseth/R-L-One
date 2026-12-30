import * as Schema from "effect/Schema";
import { IsoDate, RowId } from "./Common.ts";

/**
 * Moving a promised date (docs/sales.md, "Moved dates"). The date first promised is kept when
 * we move it, so on-time shipping is measured against it, with why it moved and whether the
 * customer has been told.
 */

/**
 * Why a promised date moved. `customer` (they asked for another day) and `correction` (the date
 * was entered wrong) make the new date the promise; the others leave the promise where it was.
 */
export const ORDER_DATE_REASONS = [
  "customer",
  "correction",
  "board",
  "machine",
  "capacity",
  "tooling",
  "outwork",
  "other",
] as const;
export const OrderDateReason = Schema.Literals(ORDER_DATE_REASONS);
export type OrderDateReason = typeof OrderDateReason.Type;

export const ORDER_DATE_REASON_LABELS: Readonly<Record<OrderDateReason, string>> = {
  customer: "Customer asked",
  correction: "Date was entered wrong",
  board: "Board late",
  machine: "Machine down",
  capacity: "No room in the plan",
  tooling: "Die or plate not ready",
  outwork: "Outside supplier late",
  other: "Other",
};

/** Reasons that make the new date the promise: we did not miss the old one. */
export const NEW_PROMISE_REASONS: ReadonlyArray<OrderDateReason> = ["customer", "correction"];

/**
 * A delivery now due after the day it was promised, as its latest move left it. Null where it
 * is given once the date is back on or before the promise, or the delivery has shipped.
 */
export const OrderDateMove = Schema.Struct({
  /** The latest move: what `recordCustomerTold` takes. */
  changeId: RowId,
  /** The day first promised. */
  promisedOn: IsoDate,
  /** The day it is due now. */
  dueOn: IsoDate,
  /** Null when nobody said why. */
  reason: Schema.NullOr(OrderDateReason),
  note: Schema.String,
  movedOn: IsoDate,
  movedBy: Schema.NullOr(Schema.String),
  /** When the customer was told of the new date, and who told them; null: not yet. */
  customerToldOn: Schema.NullOr(IsoDate),
  customerToldBy: Schema.NullOr(Schema.String),
});
export type OrderDateMove = typeof OrderDateMove.Type;
