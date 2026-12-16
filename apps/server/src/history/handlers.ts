import {
  ChangeHistoryRpcs,
  CurrentUser,
  Forbidden,
  HISTORY_KIND_PERMISSIONS,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ChangeHistoryRepo } from "./ChangeHistoryRepo.ts";

/** A record's History panel. Requires `SqlClient`. */
export const ChangeHistoryHandlers = ChangeHistoryRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ChangeHistoryRepo;
    return {
      listRecordHistory: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const permission = HISTORY_KIND_PERMISSIONS[input.kind];
          if (!user.can(permission)) return yield* new Forbidden({ permission });
          return yield* repo.list(user, input);
        }),
    };
  }),
).pipe(Layer.provide(ChangeHistoryRepo.layer));
