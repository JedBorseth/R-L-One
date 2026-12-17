import { QuickBooksRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuickBooksRepo } from "./QuickBooksRepo.ts";

/** The QuickBooks RPCs over a `QuickBooksRepo` the caller provides (tests give a fake Intuit). */
export const QuickBooksHandlersOver = QuickBooksRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* QuickBooksRepo;
    return {
      getQuickBooksStatus: () => repo.status,
      startQuickBooksConnection: ({ origin }) => Effect.map(repo.start(origin), (url) => ({ url })),
      checkQuickBooksConnection: () => repo.check,
      disconnectQuickBooks: () => Effect.andThen(repo.disconnect, repo.status),
    };
  }),
);

/** Setup > QuickBooks: the connection to QuickBooks Online (docs/quickbooks.md). */
export const QuickBooksHandlers = QuickBooksHandlersOver.pipe(
  Layer.provide(QuickBooksRepo.layerLive),
);
