import {
  ChangeHistoryRpcs,
  CurrentUser,
  HISTORY_AREA_TABLES,
  HISTORY_KIND_PERMISSIONS,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { needs } from "../shared/refusals.ts";
import { ChangeHistoryRepo } from "./ChangeHistoryRepo.ts";

/** A record's History panel, and a Setup screen's. Requires `SqlClient`. */
export const ChangeHistoryHandlers = ChangeHistoryRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ChangeHistoryRepo;
    return {
      listRecordHistory: (input) =>
        needs(HISTORY_KIND_PERMISSIONS[input.kind]).pipe(
          Effect.andThen(CurrentUser.use((user) => repo.list(user, input))),
        ),
      listAreaHistory: (input) =>
        needs(HISTORY_AREA_TABLES[input.area].permission).pipe(
          Effect.andThen(CurrentUser.use((user) => repo.listArea(user, input))),
        ),
    };
  }),
).pipe(Layer.provide(ChangeHistoryRepo.layer));
