import { CurrentUser, OutworkItem, OutworkRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { visibleOrder } from "../purchasing/redact.ts";
import { OutworkRepo } from "./OutworkRepo.ts";

/** Outwork; requires a `SqlClient` and the shared services. */
export const OutworkLive = OutworkRepo.layer.pipe(Layer.provide(PurchasingRepo.layer));

export const OutworkHandlers = OutworkRpcs.toLayer(
  Effect.gen(function* () {
    const outwork = yield* OutworkRepo;
    return {
      // What the quote priced the work at is a cost.
      listOutwork: Effect.fnUntraced(function* (input) {
        const user = yield* CurrentUser;
        const items = yield* outwork.list(input);
        return user.can("costs.view")
          ? items
          : items.map((item) =>
              item.quoted === null
                ? item
                : new OutworkItem({
                    ...item,
                    quoted: { ...item.quoted, price: null, shipping: null },
                  }),
            );
      }),
      raiseOutworkOrder: (input) => outwork.raiseStep(input).pipe(visibleOrder),
      raiseLineOrder: (input) => outwork.raiseLine(input).pipe(visibleOrder),
      recordOutworkSend: (input) => outwork.send(input),
    };
  }),
).pipe(Layer.provide(OutworkLive));
