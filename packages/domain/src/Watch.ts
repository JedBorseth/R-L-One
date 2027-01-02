import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import { CommentKind, CommentRecord } from "./Comment.ts";
import { NotFound, RowId } from "./Common.ts";

/**
 * Watching a record (docs/notifications.md): anyone who can open it may, and is told of every new
 * comment on it and its key changes. Every kind that takes comments can be watched.
 */

export class RecordWatcher extends Schema.Class<RecordWatcher>("RecordWatcher")({
  email: Schema.String,
  name: Schema.String,
}) {}

export class RecordWatch extends Schema.Class<RecordWatch>("RecordWatch")({
  watching: Schema.Boolean,
  /** By name. */
  others: Schema.Array(RecordWatcher),
  /**
   * A job: the sales order it is made for, when the signed-in user watches that, so they hear
   * when the job starts and is completed. Null otherwise, and for every other kind.
   */
  throughOrderNo: Schema.NullOr(RowId),
}) {}

/**
 * One call serves every list, however long. A row stands for its sales order; a job made for stock,
 * for itself.
 */
export class Stars extends Schema.Class<Stars>("Stars")({
  orderNos: Schema.Array(RowId),
  jobNos: Schema.Array(RowId),
}) {}

export class WatchedRecord extends Schema.Class<WatchedRecord>("WatchedRecord")({
  kind: CommentKind,
  key: Schema.String,
  /** "Quote 1234 · ZZ Boxes Ltd". */
  label: Schema.String,
  /** From the site's root. */
  path: Schema.String,
}) {}

export const WATCHED_RECORDS_LIMIT = 200;

export class WatchedRecords extends Schema.Class<WatchedRecords>("WatchedRecords")({
  /** The latest watched first, `WATCHED_RECORDS_LIMIT` at most. */
  records: Schema.Array(WatchedRecord),
  /** In all. */
  total: Schema.Int,
}) {}

export class WatchRpcs extends RpcGroup.make(
  Rpc.make("getRecordWatch", {
    payload: CommentRecord,
    success: RecordWatch,
    error: Forbidden,
  }),
  /**
   * Stopping is remembered: the automatic watching in the user's notification settings never starts
   * it again.
   */
  Rpc.make("setRecordWatch", {
    payload: { ...CommentRecord.fields, watching: Schema.Boolean },
    success: RecordWatch,
    error: Schema.Union([Forbidden, NotFound]),
  }),
  /** The stars on lists. */
  Rpc.make("listStars", {
    success: Stars,
  }),
  /** And may still open. */
  Rpc.make("listWatchedRecords", {
    success: WatchedRecords,
  }),
).middleware(Authentication) {}
