import { OutworkRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { blankOrder } from "../purchasing/redact.ts";
import { withCosts } from "../stock/redact.ts";
import { OutworkRepo } from "./OutworkRepo.ts";

/** Outwork; requires a `SqlClient` and the shared services. */
export const OutworkLive = OutworkRepo.layer.pipe(Layer.provide(PurchasingRepo.layer));

export const OutworkHandlers = OutworkRpcs.toLayer(
  Effect.gen(function* () {
    const outwork = yield* OutworkRepo;
    return {
      listOutwork: (input) => outwork.list(input),
      raiseOutworkOrder: (input) => outwork.raiseStep(input).pipe(withCosts(blankOrder)),
      raiseLineOrder: (input) => outwork.raiseLine(input).pipe(withCosts(blankOrder)),
      recordOutworkSend: (input) => outwork.send(input),
    };
  }),
).pipe(Layer.provide(OutworkLive));
