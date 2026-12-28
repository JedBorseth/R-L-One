import {
  ATTACHMENT_KINDS,
  type AttachmentKind,
  COMMENT_KIND_PERMISSIONS,
  CurrentUser,
  canViewAttachments,
  canViewOriginalQuotes,
  type HistoryKind,
  RecordTabsRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AttachmentStore } from "../attachments/AttachmentStore.ts";
import { CommentRepo } from "../comments/CommentRepo.ts";

const keepsFiles = (kind: HistoryKind): kind is HistoryKind & AttachmentKind =>
  (ATTACHMENT_KINDS as ReadonlyArray<string>).includes(kind);

/** The counts on a record page's tabs. Requires `SqlClient`. */
export const RecordTabsHandlers = RecordTabsRpcs.toLayer(
  Effect.gen(function* () {
    const files = yield* AttachmentStore;
    const comments = yield* CommentRepo;
    return {
      countRecordTabs: Effect.fn("countRecordTabs")(function* ({ kind, key }) {
        const user = yield* CurrentUser;
        return yield* Effect.all(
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
      }),
    };
  }),
).pipe(Layer.provide([AttachmentStore.layer, CommentRepo.layer]));
