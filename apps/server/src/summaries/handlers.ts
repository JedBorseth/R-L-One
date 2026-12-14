import { SummaryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SummaryRepo } from "./SummaryRepo.ts";

export const SummaryHandlers = SummaryRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SummaryRepo;
    return {
      dashboardSummary: (input) => repo.dashboard(input),
      orderBookSummary: (input) => repo.orderBook(input),
      invoiceSummary: (input) => repo.invoices(input),
      invoiceRegister: ({ from }) => repo.invoiceRegister(from),
    };
  }),
).pipe(Layer.provide(SummaryRepo.layer));
