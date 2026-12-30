import {
  ATTACHMENT_KINDS,
  type AttachmentKind,
  COMMENT_KIND_PERMISSIONS,
  type CommentKind,
  CurrentUser,
  canViewAttachments,
  canViewOriginalQuotes,
  RecordTabsRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { AttachmentStore } from "../attachments/AttachmentStore.ts";
import { CommentRepo } from "../comments/CommentRepo.ts";
import { itemTabCounts } from "./itemTabs.ts";

const keepsFiles = (kind: CommentKind): kind is CommentKind & AttachmentKind =>
  (ATTACHMENT_KINDS as ReadonlyArray<string>).includes(kind);

/** The counts on a record page's tabs. Requires `SqlClient`. */
export const RecordTabsHandlers = RecordTabsRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const files = yield* AttachmentStore;
    const comments = yield* CommentRepo;
    return {
      countRecordTabs: Effect.fn("countRecordTabs")(function* ({ kind, key }) {
        const user = yield* CurrentUser;
        const counts = yield* Effect.all(
          {
            documents:
              keepsFiles(kind) && canViewAttachments(kind, (p) => user.can(p))
                ? files.countDocuments(
                    kind,
                    key,
                    canViewOriginalQuotes((p) => user.can(p)),
                  )
                : Effect.succeed(null),
            comments: user.can(COMMENT_KIND_PERMISSIONS[kind])
              ? comments
                  .counts({ kind, keys: [key] })
                  .pipe(Effect.map((rows) => rows[0]?.count ?? 0))
              : Effect.succeed(null),
          },
          { concurrency: 2 },
        );
        return kind === "spec" ? { ...counts, item: yield* itemTabCounts(sql, key, user) } : counts;
      }),
    };
  }),
).pipe(Layer.provide([AttachmentStore.layer, CommentRepo.layer]));
