import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { CommentKind } from "./Comment.ts";

export class RecordTabsRpcs extends RpcGroup.make(
  /** 0 for each when there is no such record. */
  Rpc.make("countRecordTabs", {
    /**
     * The counts on a record page's tabs (docs/ui.md, "Record pages"), without loading any of them.
     */
    payload: {
      kind: CommentKind,
      /** As its page names it: a code, an item number or a document number. */
      key: Schema.String.check(Schema.isMinLength(1)).check(Schema.isMaxLength(40)),
    },
    success: Schema.Struct({
      /**
       * Its files, and an item's linked documents; null for a kind that keeps no files, and, as
       * every count here, for staff who may not see them.
       */
      documents: Schema.NullOr(Schema.Int),
      comments: Schema.NullOr(Schema.Int),
      /** Of an item only, over every version. `jobs` has sample jobs too. */
      item: Schema.optionalKey(
        Schema.Struct({
          orderLines: Schema.NullOr(Schema.Int),
          jobs: Schema.NullOr(Schema.Int),
          samples: Schema.NullOr(Schema.Int),
        }),
      ),
    }),
  }),
).middleware(Authentication) {}
