import { CallOffRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CallOffRepo } from "./CallOffRepo.ts";

/** Call-off schedules of order lines; requires a `SqlClient`. */
export const CallOffHandlers = CallOffRpcs.toLayer(
  Effect.gen(function* () {
    const callOffs = yield* CallOffRepo;
    return {
      listCallOffs: ({ orderNo }) => callOffs.list(orderNo),
      setCallOffs: (input) => callOffs.set(input),
    };
  }),
).pipe(Layer.provide(CallOffRepo.layer));
