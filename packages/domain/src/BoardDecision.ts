import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import type { Permission } from "./Permissions.ts";
import { WorksOrderStatus } from "./Production.ts";
import { BoardProposal, PurchaseOrder } from "./Purchasing.ts";
import { stockSheetFit } from "./quoting/stock-sheets.ts";

/**
 * Board sourcing decisions (docs/orderline-departures.md, "Board sourcing is decided, then
 * processed"). Once an order's job needs board, the office sends it to whoever decides where
 * board comes from (`purchasing.decide`). They choose stock sheets on hand or an order from a
 * supplier, or send it back to the office with a question. The office then processes the
 * decision: an order raises the job's board PO through Board to order's own path, and stock
 * sheets put the stock sheet on the job sheet so production can start.
 *
 * - `awaiting_decision`: sent, waiting for the decider.
 * - `decided`: decided, waiting for the office to process it.
 * - `returned`: sent back to the office with a note; sending it again waits for a decision.
 * - `processed`: the PO is raised, or the job sheet printed with the stock sheet.
 * - `cancelled`: no longer wanted, or the job was cancelled or completed.
 */
export const BoardDecisionStatus = Schema.Literals([
  "awaiting_decision",
  "decided",
  "returned",
  "processed",
  "cancelled",
]);
export type BoardDecisionStatus = typeof BoardDecisionStatus.Type;

/** Waiting on someone: the decider, or the office. A job has at most one open decision. */
export const OPEN_BOARD_DECISION_STATUSES: ReadonlyArray<BoardDecisionStatus> = [
  "awaiting_decision",
  "decided",
  "returned",
];

/**
 * Sending a job for a decision, sending it again and cancelling one are the office's: staff
 * who take orders (`orders.edit`) or raise purchase orders (`purchasing.edit`) may.
 */
export const BOARD_DECISION_OFFICE: ReadonlyArray<Permission> = ["orders.edit", "purchasing.edit"];

/** True when `permissions` let someone send, send again or cancel a board decision. */
export const canSendForBoardDecision = (permissions: ReadonlyArray<Permission>): boolean =>
  BOARD_DECISION_OFFICE.some((p) => permissions.includes(p));

/** `stock`: cut from stock sheets on hand; `order`: board ordered from a supplier. */
export const BoardDecisionChoice = Schema.Literals(["stock", "order"]);
export type BoardDecisionChoice = typeof BoardDecisionChoice.Type;

export const BoardDecisionAction = Schema.Literals([
  "sent",
  "resent",
  "decided",
  "returned",
  "processed",
  "cancelled",
]);
export type BoardDecisionAction = typeof BoardDecisionAction.Type;

/** One step in a decision's history: who did what and when. */
export class BoardDecisionEvent extends Schema.Class<BoardDecisionEvent>("BoardDecisionEvent")({
  action: BoardDecisionAction,
  /** What was decided, in words ("Stock sheets: ..."); empty for other steps. */
  summary: Schema.String,
  note: Schema.String,
  /** Null when RL One did it (the job was cancelled or completed). */
  byName: Schema.NullOr(Schema.String),
  at: Schema.Date,
}) {}

/** A job sent for a board decision, with the decision once made. */
export class BoardDecision extends Schema.Class<BoardDecision>("BoardDecision")({
  id: RowId,
  status: BoardDecisionStatus,
  woNo: Schema.Int,
  jobStatus: WorksOrderStatus,
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  partNo: Schema.String,
  description: Schema.String,
  jobQuantity: Schema.Number,
  jobDueOn: IsoDate,
  /** The job's board required date, else its due date. */
  boardRequiredOn: IsoDate,
  /** The board on the job's item. */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Board already covering the job, in sheets: on order, held for it, issued to it. */
  boardOnOrder: Schema.Number,
  boardHeld: Schema.Number,
  boardIssued: Schema.Number,
  sendNote: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
  choice: Schema.NullOr(BoardDecisionChoice),
  /** Stock sheets: the stock board part. */
  stockPartId: Schema.NullOr(RowId),
  stockPartNo: Schema.NullOr(Schema.String),
  /** Order: the supplier. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Sheets to use or to order. */
  sheets: Schema.NullOr(Schema.Int),
  /** Blanks per sheet on the chosen sheet. */
  numberUp: Schema.NullOr(Schema.Int),
  /** The chosen sheet's size, sixteenths. */
  sheetDeckle16ths: Schema.NullOr(Schema.Int),
  sheetChop16ths: Schema.NullOr(Schema.Int),
  /** Order: price per MSF; null for the supplier's band price, or without `costs.view`. */
  pricePerMsf: Schema.NullOr(Schema.Number),
  /** Order: when the board is wanted. */
  dueOn: Schema.NullOr(IsoDate),
  decisionNote: Schema.String,
  decidedAt: Schema.NullOr(Schema.Date),
  decidedByName: Schema.NullOr(Schema.String),
  /** The latest note sent back to the office. */
  returnNote: Schema.String,
  returnedAt: Schema.NullOr(Schema.Date),
  returnedByName: Schema.NullOr(Schema.String),
  processedAt: Schema.NullOr(Schema.Date),
  processedByName: Schema.NullOr(Schema.String),
  /** The board PO raised from an order decision. */
  poNo: Schema.NullOr(Schema.Int),
  cancelReason: Schema.String,
  cancelledAt: Schema.NullOr(Schema.Date),
  /** Oldest first. */
  events: Schema.Array(BoardDecisionEvent),
}) {}

/**
 * What the decider chooses from for one decision: Board to order's proposal for the job (its
 * sheet size, the sheets still needed, each supplier that sells the grade with its price,
 * free stock sheets of the grade and the hints), worked out even when the job's board is
 * already covered, so they can see it is. Null when the job takes no mill board (its item
 * names a stock sheet or no board), with `problem` saying why.
 */
export class BoardDecisionOptions extends Schema.Class<BoardDecisionOptions>(
  "BoardDecisionOptions",
)({
  decision: BoardDecision,
  proposal: Schema.NullOr(BoardProposal),
  /** Blanks the job takes: its quantity times the blanks a box takes. */
  blanks: Schema.Number,
  problem: Schema.NullOr(Schema.String),
}) {}

/**
 * Blanks of `blankW` x `blankL` on a sheet of `sheetW` x `sheetL` (any one unit), as the
 * stock-sheet hint and the quote's stock sheets lay them out: `up` blanks a sheet, turned when
 * `rotate` allows it and that fits more, and the rows across the deckle and down the chop when
 * they are laid out unturned. Zero `up` when a blank does not fit.
 */
export const blanksOnSheet = (
  blankW: number,
  blankL: number,
  sheetW: number,
  sheetL: number,
  rotate: boolean,
): {
  readonly up: number;
  readonly across: number;
  readonly down: number;
  readonly turned: boolean;
} => {
  const up = stockSheetFit(sheetW, sheetL, [{ w: blankW, l: blankL }], rotate).up ?? 0;
  const across = blankW > 0 ? Math.floor(sheetW / blankW + 1e-9) : 0;
  const down = blankL > 0 ? Math.floor(sheetL / blankL + 1e-9) : 0;
  return { up, across, down, turned: up > across * down };
};

/** The decider's choice. `stock` needs `stockPartId`; `order` needs `supplierCode`. */
export const DecideBoardSourcingInput = Schema.Struct({
  id: RowId,
  choice: BoardDecisionChoice,
  /** Sheets to use from stock, or to order. */
  sheets: PositiveInt,
  stockPartId: Schema.optionalKey(RowId),
  supplierCode: Schema.optionalKey(AccountCode),
  /** Order: defaults to the supplier's band price for the area when the PO is raised. */
  pricePerMsf: Schema.optionalKey(NonNegative),
  /** Order: defaults to the job's board required date. */
  dueOn: Schema.optionalKey(IsoDate),
  note: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(1000)))),
});
export type DecideBoardSourcingInput = typeof DecideBoardSourcingInput.Type;

const Note = Schema.String.pipe(Schema.check(Schema.isMaxLength(1000)));

export class BoardDecisionRpcs extends RpcGroup.make(
  /**
   * Decisions, newest sent first: the open ones (or every one with `includeClosed`), those in
   * `status`, or a job's (every one, oldest first, for its history).
   */
  Rpc.make("listBoardDecisions", {
    payload: {
      status: Schema.optionalKey(BoardDecisionStatus),
      woNo: Schema.optionalKey(PositiveInt),
      includeClosed: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(BoardDecision),
  }),
  /**
   * Sends a job for a board decision, or sends a returned one again. Refuses a job that is
   * not open, needs no mill board, or is already waiting for a decision.
   */
  Rpc.make("sendForBoardDecision", {
    payload: { woNo: PositiveInt, note: Schema.optionalKey(Note) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** What the decider chooses from: the job's proposal, stock sheets and suppliers. */
  Rpc.make("getBoardDecisionOptions", {
    payload: { id: RowId },
    success: BoardDecisionOptions,
    error: NotFound,
  }),
  /** Decides, or changes a decision the office has not processed yet. */
  Rpc.make("decideBoardSourcing", {
    payload: DecideBoardSourcingInput,
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** Sends a decision back to the office with a question or a reason. */
  Rpc.make("returnBoardDecision", {
    payload: { id: RowId, note: Note.pipe(Schema.check(Schema.isMinLength(1))) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Processes a decision. An order raises the job's board PO from it, as Board to order
   * would, and links it; refused when the job's board is already covered. Stock sheets mark
   * it processed: the job sheet then prints the stock sheet.
   */
  Rpc.make("processBoardDecision", {
    payload: { id: RowId },
    success: Schema.Struct({
      decision: BoardDecision,
      purchaseOrder: Schema.NullOr(PurchaseOrder),
    }),
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** Withdraws an open decision (the job got its board another way, or is not wanted). */
  Rpc.make("cancelBoardDecision", {
    payload: { id: RowId, reason: Schema.optionalKey(Note) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
