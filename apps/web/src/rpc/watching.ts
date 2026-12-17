import type { CommentKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** Watching records (docs/notifications.md). */
export const watchesKey = "watches";

/** Whether the signed-in user watches a record, and who else does. */
export const recordWatchQuery = (kind: CommentKind, key: string) =>
  RlOneClient.query("getRecordWatch", { kind, key }, { reactivityKeys: [watchesKey] });

/** Everything the signed-in user watches. */
export const watchedRecordsQuery = RlOneClient.query("listWatchedRecords", undefined, {
  reactivityKeys: [watchesKey],
});

export const setRecordWatchMutation = RlOneClient.mutation("setRecordWatch");

/** The orders and jobs the signed-in user watches, which every list's stars read. */
export const starsQuery = RlOneClient.query("listStars", undefined, {
  reactivityKeys: [watchesKey],
});
