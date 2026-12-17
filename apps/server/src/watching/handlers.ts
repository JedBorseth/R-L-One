import { CurrentUser, WatchRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mayOpen } from "../notifications/recipients.ts";
import { WatchRepo } from "./WatchRepo.ts";

/** Watching records. Requires `SqlClient`. */
export const WatchHandlers = WatchRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* WatchRepo;
    return {
      getRecordWatch: ({ kind, key }) =>
        mayOpen(kind).pipe(Effect.flatMap((user) => repo.get(user, kind, key))),
      setRecordWatch: (input) =>
        mayOpen(input.kind).pipe(Effect.flatMap((user) => repo.set(user, input))),
      listStars: () => CurrentUser.use((user) => repo.stars(user)),
      listWatchedRecords: () => CurrentUser.use((user) => repo.list(user)),
    };
  }),
).pipe(Layer.provide(WatchRepo.layer));
