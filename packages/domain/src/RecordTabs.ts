import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { CommentKind } from "./Comment.ts";

/**
 * The counts on a record page's tabs (docs/ui.md, "Record pages"): how much the record has
 * behind its Documents and Comments tabs, and an item its lists, without loading any of them.
 */

export const RecordTabsInput = Schema.Struct({
  /** Every kind of record that takes comments keeps a history too, and has tabs. */
  kind: CommentKind,
  /** The record as its page names it (a code, an item number or a document number). */
  key: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(40)),
  ),
});
export type RecordTabsInput = typeof RecordTabsInput.Type;

export const RecordTabCounts = Schema.Struct({
  /**
   * Its files, and an item's linked documents; null for a kind that keeps no files, and for
   * staff who may not see them.
   */
  documents: Schema.NullOr(Schema.Int),
  /** Its comments; null for staff who can't open the kind of record. */
  comments: Schema.NullOr(Schema.Int),
  /**
   * An item's own lists, each a tab on its page: its order lines, jobs (sample jobs too) and
   * sample requests, over every version. Each is null for staff who may not see it. Left out
   * for every other kind.
   */
  item: Schema.optionalKey(
    Schema.Struct({
      orderLines: Schema.NullOr(Schema.Int),
      jobs: Schema.NullOr(Schema.Int),
      samples: Schema.NullOr(Schema.Int),
    }),
  ),
});
export type RecordTabCounts = typeof RecordTabCounts.Type;

export class RecordTabsRpcs extends RpcGroup.make(
  /** One record's tab counts; 0 for each when there is no such record. */
  Rpc.make("countRecordTabs", { payload: RecordTabsInput, success: RecordTabCounts }),
).middleware(Authentication) {}
