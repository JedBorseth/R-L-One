import { CloseOutRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BookingService } from "./BookingService.ts";
import { JobCloseOutService } from "./JobCloseOut.ts";
import { StockReceipts } from "./StockReceipts.ts";

/** Close-out checks and reconciling a job; requires a `SqlClient` and the shared services. */
export const CloseOutLive = JobCloseOutService.layer.pipe(
  Layer.provide(Layer.merge(BookingService.layer, StockReceipts.layer)),
);

export const CloseOutHandlers = CloseOutRpcs.toLayer(
  Effect.gen(function* () {
    const closeOuts = yield* JobCloseOutService;
    return {
      jobCheckFacts: ({ woNo }) => closeOuts.facts(woNo),
      listJobCloseOuts: ({ woNo }) => closeOuts.list(woNo),
      closeOutJob: (input) => closeOuts.save(input),
    };
  }),
).pipe(Layer.provide(CloseOutLive));
