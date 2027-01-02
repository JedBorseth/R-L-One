import type { CommentKind } from "@rl-one/domain";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Watching records (docs/notifications.md). */
export const watchesKey = "watches";

const query = queriesOf(watchesKey);

/** Whether the signed-in user watches a record, and who else does. */
export const recordWatchQuery = (kind: CommentKind, key: string) =>
  query("getRecordWatch", { kind, key });

/** Everything the signed-in user watches. */
export const watchedRecordsQuery = query("listWatchedRecords", undefined);

export const setRecordWatchMutation = RlOneClient.mutation("setRecordWatch");

/** The orders and jobs the signed-in user watches, which every list's stars read. */
export const starsQuery = query("listStars", undefined);
