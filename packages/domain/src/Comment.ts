import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import { HISTORY_KIND_PERMISSIONS } from "./ChangeHistory.ts";
import { NotFound, RowId, StaffEmail, ValidationFailed } from "./Common.ts";
import type { Permission } from "./Permissions.ts";

/**
 * Comments on records (docs/notifications.md): a conversation kept with a quote, an order, a
 * trip or any other record, like the comments on a Trello card. Writing `@Name` mentions a
 * member of staff, who is notified; everyone already in the conversation hears of replies.
 */

/** The kinds of record that take comments. */
export const COMMENT_KINDS = [
  "customer",
  "supplier",
  "spec",
  "quote",
  "salesOrder",
  "job",
  "purchaseOrder",
  "despatch",
  "invoice",
  "supplierInvoice",
  "goodsReceipt",
  "supplierReturn",
  "customerReturn",
  "trip",
  "complaint",
  "crmTask",
  "quoteRequest",
  "designRequest",
] as const;
export const CommentKind = Schema.Literals(COMMENT_KINDS);
export type CommentKind = typeof CommentKind.Type;

/**
 * What reading and writing a kind's comments needs: the permission that opens the record.
 * Commenting changes nothing on the record, so read-only staff may join in too.
 */
export const COMMENT_KIND_PERMISSIONS: { readonly [Kind in CommentKind]: Permission } =
  HISTORY_KIND_PERMISSIONS;

/** How a record of each kind is named in a sentence ("a comment on sales order 1234"). */
export const COMMENT_KIND_LABELS: { readonly [Kind in CommentKind]: string } = {
  customer: "customer",
  supplier: "supplier",
  spec: "item",
  quote: "quote",
  salesOrder: "sales order",
  job: "job",
  purchaseOrder: "purchase order",
  despatch: "BOL",
  invoice: "invoice",
  supplierInvoice: "supplier invoice",
  goodsReceipt: "goods received note",
  supplierReturn: "return to supplier",
  customerReturn: "return",
  trip: "trip",
  complaint: "complaint",
  crmTask: "CRM task",
  quoteRequest: "quote request",
  designRequest: "design request",
};

/** The longest comment, in characters. */
export const COMMENT_MAX_LENGTH = 4000;
/** The most people one comment may mention. */
export const COMMENT_MAX_MENTIONS = 25;

/** Someone a comment mentions. */
export class CommentMention extends Schema.Class<CommentMention>("CommentMention")({
  email: Schema.String,
  name: Schema.String,
}) {}

export class Comment extends Schema.Class<Comment>("Comment")({
  id: RowId,
  kind: CommentKind,
  /** The record as its page names it (a code, an item number, a document number). */
  key: Schema.String,
  authorEmail: Schema.String,
  authorName: Schema.String,
  body: Schema.String,
  /** The people it mentions, each written in the body as `@` and their name. */
  mentions: Schema.Array(CommentMention),
  createdAt: Schema.Date,
  /** When its author last changed it; null if never. */
  editedAt: Schema.NullOr(Schema.Date),
}) {}

/** A comment as posted, and who it mentions that wasn't told because they can't open the record. */
export class CommentPosted extends Schema.Class<CommentPosted>("CommentPosted")({
  comment: Comment,
  /** Names of mentioned staff who can't open this kind of record, so got no notification. */
  notNotified: Schema.Array(Schema.String),
}) {}

export const CommentRecord = Schema.Struct({
  kind: CommentKind,
  key: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(40)),
  ),
});
export type CommentRecord = typeof CommentRecord.Type;

const CommentBody = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(COMMENT_MAX_LENGTH)),
);
const Mentions = Schema.Array(StaffEmail).pipe(
  Schema.check(Schema.isMaxLength(COMMENT_MAX_MENTIONS)),
);

export const AddCommentInput = Schema.Struct({
  ...CommentRecord.fields,
  body: CommentBody,
  /** Work emails of the staff the body mentions. Anyone not in it is ignored. */
  mentions: Mentions,
  /**
   * Sent again after an answer that never came: when it is already the author's last comment
   * on the record, that one is returned and nobody is told twice.
   */
  again: Schema.optionalKey(Schema.Boolean),
});
export type AddCommentInput = typeof AddCommentInput.Type;

export const EditCommentInput = Schema.Struct({
  id: RowId,
  body: CommentBody,
  mentions: Mentions,
});
export type EditCommentInput = typeof EditCommentInput.Type;

export const CountCommentsInput = Schema.Struct({
  kind: CommentKind,
  keys: Schema.Array(Schema.String).pipe(Schema.check(Schema.isMaxLength(1000))),
});
export type CountCommentsInput = typeof CountCommentsInput.Type;

export const CommentCount = Schema.Struct({ key: Schema.String, count: Schema.Int });
export type CommentCount = typeof CommentCount.Type;

export class CommentRpcs extends RpcGroup.make(
  /** A record's comments, oldest first. Needs the permission that opens the record. */
  Rpc.make("listComments", {
    payload: CommentRecord,
    success: Schema.Array(Comment),
    error: Forbidden,
  }),
  /** How many comments each of `keys` has; records with none are left out. For lists. */
  Rpc.make("countComments", {
    payload: CountCommentsInput,
    success: Schema.Array(CommentCount),
    error: Forbidden,
  }),
  /**
   * Comments on a record. Everyone mentioned who can open it, and everyone who commented
   * or was mentioned there before, is notified (docs/notifications.md).
   */
  Rpc.make("addComment", {
    payload: AddCommentInput,
    success: CommentPosted,
    error: Schema.Union([Forbidden, NotFound, ValidationFailed]),
  }),
  /** Changes one's own comment. Only people it newly mentions are notified. */
  Rpc.make("editComment", {
    payload: EditCommentInput,
    success: CommentPosted,
    error: Schema.Union([Forbidden, NotFound, ValidationFailed]),
  }),
  /** Deletes one's own comment, and the notifications it sent. */
  Rpc.make("deleteComment", {
    payload: { id: RowId },
    error: Schema.Union([Forbidden, NotFound]),
  }),
).middleware(Authentication) {}

/**
 * The comment's body in pieces, each mention on its own: `@Name` where Name is one of
 * `mentions` (the longest name first, so "@Ann Lee" wins over "@Ann").
 */
export const splitMentions = (
  body: string,
  mentions: ReadonlyArray<{ readonly name: string }>,
): ReadonlyArray<{ readonly text: string; readonly mention: boolean }> => {
  const names = [...new Set(mentions.map((m) => m.name).filter((n) => n.trim() !== ""))].sort(
    (a, b) => b.length - a.length,
  );
  if (names.length === 0) return [{ text: body, mention: false }];
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`@(?:${escaped.join("|")})`, "g");
  const parts: Array<{ text: string; mention: boolean }> = [];
  let at = 0;
  for (const match of body.matchAll(pattern)) {
    const start = match.index;
    if (start > at) parts.push({ text: body.slice(at, start), mention: false });
    parts.push({ text: match[0], mention: true });
    at = start + match[0].length;
  }
  if (at < body.length) parts.push({ text: body.slice(at), mention: false });
  return parts;
};
