import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import { CommentKind, CommentRecord } from "./Comment.ts";
import { NotFound, RowId } from "./Common.ts";

/**
 * Watching records (docs/notifications.md): anyone who can open a record may watch it, and is
 * told about every new comment on it and its key changes (a quote won, an order cancelled).
 * Every kind of record that takes comments can be watched.
 */

/** Someone watching a record. */
export class RecordWatcher extends Schema.Class<RecordWatcher>("RecordWatcher")({
  email: Schema.String,
  name: Schema.String,
}) {}

export class RecordWatch extends Schema.Class<RecordWatch>("RecordWatch")({
  /** Whether the signed-in user watches it. */
  watching: Schema.Boolean,
  /** Everyone else who does, by name. */
  others: Schema.Array(RecordWatcher),
  /**
   * A job: the sales order it is made for, when the signed-in user watches that, so they hear
   * when the job starts and is completed. Null otherwise, and for every other kind.
   */
  throughOrderNo: Schema.NullOr(RowId),
}) {}

/**
 * What the signed-in user watches that a list can star: one call serves every list, however
 * long. A row stands for its sales order; a job made for stock, for itself.
 */
export class Stars extends Schema.Class<Stars>("Stars")({
  orderNos: Schema.Array(RowId),
  jobNos: Schema.Array(RowId),
}) {}

export class WatchedRecord extends Schema.Class<WatchedRecord>("WatchedRecord")({
  kind: CommentKind,
  key: Schema.String,
  /** The record in words: "Quote 1234 · ZZ Boxes Ltd". */
  label: Schema.String,
  /** Its page, from the site's root. */
  path: Schema.String,
}) {}

/** The most records the Watching list shows. */
export const WATCHED_RECORDS_LIMIT = 200;

export class WatchedRecords extends Schema.Class<WatchedRecords>("WatchedRecords")({
  /** The latest watched first, `WATCHED_RECORDS_LIMIT` at most. */
  records: Schema.Array(WatchedRecord),
  /** How many they watch in all. */
  total: Schema.Int,
}) {}

export class WatchRpcs extends RpcGroup.make(
  /** Whether the user watches a record, and who else does. */
  Rpc.make("getRecordWatch", {
    payload: CommentRecord,
    success: RecordWatch,
    error: Forbidden,
  }),
  /**
   * Watches a record, or stops. Stopping is remembered: the automatic watching in the user's
   * notification settings never starts it again.
   */
  Rpc.make("setRecordWatch", {
    payload: { ...CommentRecord.fields, watching: Schema.Boolean },
    success: RecordWatch,
    error: Schema.Union([Forbidden, NotFound]),
  }),
  /** The sales orders and jobs the signed-in user watches: the stars on lists. */
  Rpc.make("listStars", {
    success: Stars,
  }),
  /** Everything the signed-in user watches and may still open. */
  Rpc.make("listWatchedRecords", {
    success: WatchedRecords,
  }),
).middleware(Authentication) {}
