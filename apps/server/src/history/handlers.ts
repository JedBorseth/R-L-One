import {
  ChangeHistoryRpcs,
  CurrentUser,
  Forbidden,
  HISTORY_AREA_TABLES,
  HISTORY_KIND_PERMISSIONS,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ChangeHistoryRepo } from "./ChangeHistoryRepo.ts";

/** A record's History panel, and a Setup screen's. Requires `SqlClient`. */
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
      listAreaHistory: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const { permission } = HISTORY_AREA_TABLES[input.area];
          if (!user.can(permission)) return yield* new Forbidden({ permission });
          return yield* repo.listArea(user, input);
        }),
    };
  }),
).pipe(Layer.provide(ChangeHistoryRepo.layer));
