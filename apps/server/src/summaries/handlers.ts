import { CurrentUser, SummaryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { redactInvoiceSummary } from "../invoicing/redact.ts";
import { redactDashboard, redactInvoiceRegister, redactOrderBook } from "./redact.ts";
import { SummaryRepo } from "./SummaryRepo.ts";

export const SummaryHandlers = SummaryRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SummaryRepo;
    return {
      dashboardSummary: (input) =>
        Effect.gen(function* () {
          return redactDashboard(yield* CurrentUser, yield* repo.dashboard(input));
        }),
      orderBookSummary: (input) =>
        Effect.gen(function* () {
          return redactOrderBook(yield* CurrentUser, yield* repo.orderBook(input));
        }),
      invoiceSummary: (input) =>
        Effect.gen(function* () {
          return redactInvoiceRegister(yield* CurrentUser, yield* repo.invoices(input));
        }),
      invoiceRegister: ({ from }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const rows = yield* repo.invoiceRegister(from);
          return rows.map((row) => redactInvoiceSummary(user, row));
        }),
    };
  }),
).pipe(Layer.provide(SummaryRepo.layer));
