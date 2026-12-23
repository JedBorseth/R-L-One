import { ExpectedDeliveryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ExpectedDeliveries } from "./ExpectedDeliveries.ts";

/** Expected deliveries (domain ExpectedDelivery.ts): what is still to come, and its ETAs. */
export const ExpectedDeliveryHandlers = ExpectedDeliveryRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* ExpectedDeliveries;
    return {
      listExpectedDeliveries: (input) => service.list(input),
      setExpectedDeliveryEta: (input) => service.setEta(input),
      setExpectedDeliveryDetails: (input) => service.setDetails(input),
      listExpectedDeliveryChanges: ({ poLineId }) => service.changes(poLineId),
    };
  }),
).pipe(Layer.provide(ExpectedDeliveries.layer));
