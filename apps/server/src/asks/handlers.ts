import { CurrentUser, Forbidden, STAFF_ASKS, StaffAskRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mayOpen } from "../notifications/recipients.ts";
import { StaffAskRepo } from "./StaffAskRepo.ts";

/** Asking a colleague for a step only their role may do. Requires `SqlClient`. */
export const StaffAskHandlers = StaffAskRpcs.toLayer(
  Effect.gen(function* () {
    const asks = yield* StaffAskRepo;
    return {
      askStaff: (input) =>
        mayOpen(STAFF_ASKS[input.kind].record).pipe(Effect.andThen(asks.ask(input))),
      getStaffAsk: ({ kind, recordKey }) =>
        mayOpen(STAFF_ASKS[kind].record).pipe(Effect.andThen(asks.waiting(kind, recordKey))),
      listStaffAsks: () => asks.mine,
      closeStaffAsk: ({ id }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const { ask, askerId } = yield* asks.byId(id);
          const { permission } = STAFF_ASKS[ask.kind];
          if (askerId !== user.id && !user.can(permission)) {
            return yield* new Forbidden({ permission });
          }
          yield* asks.close(id);
        }),
    };
  }),
).pipe(Layer.provide(StaffAskRepo.layer));
