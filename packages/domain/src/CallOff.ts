import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  atMost,
  InvalidState,
  IsoDate,
  NotFound,
  PositiveInt,
  RowId,
  ValidationFailed,
} from "./Common.ts";

/**
 * Call-off schedules (go-live questionnaire S6, 2026-12-14): an order line, often a blanket
 * quantity, delivered in planned instalments. Each instalment has its own date, quantity and
 * customer reference, shows in the despatch due list on its date, and is despatched (and so
 * invoiced) on its own. The line's works order makes the whole quantity up front and the
 * stock waits on the job's pallets until it is called off (docs/sales.md, "Call-offs").
 */

export const CallOffStatus = Schema.Literals(["open", "part_despatched", "despatched"]);
export type CallOffStatus = typeof CallOffStatus.Type;

/** One instalment of a call-off schedule. */
export class CallOff extends Schema.Class<CallOff>("CallOff")({
  id: RowId,
  /** 1, 2, 3 ... in delivery date order. */
  seq: PositiveInt,
  dueOn: IsoDate,
  quantity: Schema.Number,
  /** The customer's call-off or release reference. */
  reference: Schema.String,
  /** On despatch notes that are not cancelled. */
  despatchedQty: Schema.Number,
  /** Still to deliver: quantity less despatched, never below 0. */
  outstandingQty: Schema.Number,
  status: CallOffStatus,
}) {}

/** An order line's call-off schedule with the line's balances. */
export class CallOffSchedule extends Schema.Class<CallOffSchedule>("CallOffSchedule")({
  salesOrderLineId: RowId,
  orderNo: Schema.Int,
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  lineStatus: Schema.String,
  /** The line's quantity: the blanket the instalments call off. */
  quantity: Schema.Number,
  /** Despatched against the line, with or without an instalment. */
  despatchedQty: Schema.Number,
  /** The line's remaining balance: quantity less despatched, never below 0. */
  remainingQty: Schema.Number,
  /** Total of the instalments. */
  scheduledQty: Schema.Number,
  /**
   * Still to be called off: what is left to ship that no instalment covers. An instalment that
   * shipped over takes the extra from it.
   */
  unscheduledQty: Schema.Number,
  callOffs: Schema.Array(CallOff),
}) {}

export const CallOffInput = Schema.Struct({
  /** An existing instalment to keep (and change); omit for a new one. */
  id: Schema.optionalKey(RowId),
  dueOn: IsoDate,
  quantity: PositiveInt.check(atMost("quantity")),
  reference: Schema.optionalKey(Schema.String),
});
export type CallOffInput = typeof CallOffInput.Type;

export const SetCallOffsInput = Schema.Struct({
  lineId: RowId,
  /**
   * The whole schedule: instalments left out are deleted (only if nothing was despatched
   * against them). Together they may not exceed the line's quantity, and an instalment may not
   * be lowered below what was despatched against it. An empty list removes the schedule.
   */
  callOffs: Schema.Array(CallOffInput).check(Schema.isMaxLength(200)),
  /**
   * The instalments on the screen this change was made from. Given, the save is refused
   * (`InvalidState`) when the schedule has changed since, so a colleague's isn't wiped.
   */
  seen: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: RowId,
        dueOn: IsoDate,
        quantity: Schema.Number,
        reference: Schema.String,
      }),
    ),
  ),
});
export type SetCallOffsInput = typeof SetCallOffsInput.Type;

export class CallOffRpcs extends RpcGroup.make(
  /** The call-off schedules of an order's lines; lines without one are left out. */
  Rpc.make("listCallOffs", {
    payload: { orderNo: PositiveInt },
    success: Schema.Array(CallOffSchedule),
  }),
  Rpc.make("setCallOffs", {
    payload: SetCallOffsInput,
    success: CallOffSchedule,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
