import type { CommentKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** Comments on records (docs/notifications.md). Every mutation refreshes the lists and counts. */
export const commentsKey = "comments";

/** A record's comments, oldest first. Live updates bring in everyone else's. */
export const commentsQuery = (kind: CommentKind, key: string) =>
  RlOneClient.query("listComments", { kind, key }, { reactivityKeys: [commentsKey] });

/** How many comments each record on a list has; `keys` sorted, so the same list shares a query. */
export const commentCountsQuery = (kind: CommentKind, keys: ReadonlyArray<string>) =>
  RlOneClient.query(
    "countComments",
    { kind, keys: [...new Set(keys)].sort() },
    { reactivityKeys: [commentsKey] },
  );

export const addCommentMutation = RlOneClient.mutation("addComment");
export const editCommentMutation = RlOneClient.mutation("editComment");
export const deleteCommentMutation = RlOneClient.mutation("deleteComment");
