import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import type { CommentKind } from "./Comment.ts";
import { InvalidState, NotFound, RowId, ValidationFailed } from "./Common.ts";
import type { Permission } from "./Permissions.ts";

/**
 * Asking a colleague for the step only their role may do (docs/notifications.md, "Asking for
 * something only another role can do"): the order desk asks for an item to be approved, Production
 * for goods to be received. Nobody's role is widened by it.
 */
export const STAFF_ASK_KINDS = [
  "approveItem",
  "receiveGoods",
  "issueBoard",
  "creditReturn",
  "customerTerms",
] as const;
export const StaffAskKind = Schema.Literals(STAFF_ASK_KINDS);
export type StaffAskKind = typeof StaffAskKind.Type;

export interface StaffAskRules {
  /** Who is asked: everyone who holds this. They never see the button, only the request. */
  readonly permission: Permission;
  /** The record it is about, which the person asking must be able to open. */
  readonly record: CommentKind;
  /** The button. */
  readonly button: string;
  /** "ZZ Donna asked you to …". */
  readonly wants: string;
  /** Whether it says nothing without a note: which terms to set. */
  readonly noteNeeded?: boolean;
}

export const STAFF_ASKS: { readonly [Kind in StaffAskKind]: StaffAskRules } = {
  approveItem: {
    permission: "quotes.approve",
    record: "spec",
    button: "Ask for approval",
    wants: "approve it, so it can be ordered",
  },
  receiveGoods: {
    permission: "goods.receive",
    record: "purchaseOrder",
    button: "Ask to receive it",
    wants: "receive the goods on it",
  },
  issueBoard: {
    // Shop floor may issue board too, but the whole floor needn't hear of each job.
    permission: "stock.edit",
    record: "job",
    button: "Ask for its board",
    wants: "issue its board",
  },
  creditReturn: {
    permission: "invoices.credit",
    record: "customerReturn",
    button: "Ask for the credit",
    wants: "credit the customer for it",
  },
  customerTerms: {
    permission: "credit.edit",
    record: "customer",
    button: "Ask for a change",
    wants: "change its credit or terms",
    noteNeeded: true,
  },
};

/** A request still waiting. It closes itself when the work is done. */
export class StaffAsk extends Schema.Class<StaffAsk>("StaffAsk")({
  id: RowId,
  kind: StaffAskKind,
  /** The record's number or code. */
  recordKey: Schema.String,
  /** The record, named: "Item 1234 · ZZ Boxes". */
  label: Schema.String,
  /** Its page. */
  path: Schema.String,
  note: Schema.String,
  askedBy: Schema.String,
  askedAt: Schema.Date,
  /** Who was told, by name. */
  told: Schema.Array(Schema.String),
}) {}

export const AskStaffInput = Schema.Struct({
  kind: StaffAskKind,
  recordKey: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(300))),
});
export type AskStaffInput = typeof AskStaffInput.Type;

export class StaffAskRpcs extends RpcGroup.make(
  /**
   * Asks everyone who can do it. Asked again while one waits, it answers with that one and tells
   * nobody twice.
   */
  Rpc.make("askStaff", {
    payload: AskStaffInput,
    success: StaffAsk,
    error: Schema.Union([Forbidden, NotFound, InvalidState, ValidationFailed]),
  }),
  /** The request waiting on a record, if there is one. */
  Rpc.make("getStaffAsk", {
    payload: { kind: StaffAskKind, recordKey: Schema.String },
    success: Schema.NullOr(StaffAsk),
    error: Forbidden,
  }),
  /** What is asked of the signed-in user, oldest first. */
  Rpc.make("listStaffAsks", { success: Schema.Array(StaffAsk) }),
  /** Takes a request off the list without the work: by whoever it is asked of, or asked it. */
  Rpc.make("closeStaffAsk", {
    payload: { id: RowId },
    error: Schema.Union([Forbidden, NotFound]),
  }),
).middleware(Authentication) {}
