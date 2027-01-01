import { CurrentUser, SummaryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { redactInvoiceSummary } from "../invoicing/redact.ts";
import { ProductionCalendar } from "../production/Calendar.ts";
import { ProductionReportRepo } from "../production/ProductionReportRepo.ts";
import { FollowedLineRepo } from "./FollowedLineRepo.ts";
import { MorningNumbersRepo } from "./MorningNumbersRepo.ts";
import { OrderStageRepo } from "./OrderStageRepo.ts";
import {
  redactDashboard,
  redactInvoiceRegister,
  redactMorningNumbers,
  redactOrderBook,
} from "./redact.ts";
import { SummaryRepo } from "./SummaryRepo.ts";
import { SupplierOnTimeRepo } from "./SupplierOnTimeRepo.ts";

export const SummaryHandlers = SummaryRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SummaryRepo;
    const morning = yield* MorningNumbersRepo;
    const suppliers = yield* SupplierOnTimeRepo;
    const stages = yield* OrderStageRepo;
    const followed = yield* FollowedLineRepo;
    return {
      morningNumbers: (input) =>
        Effect.gen(function* () {
          return redactMorningNumbers(yield* CurrentUser, yield* morning.get(input));
        }),
      onTimeDeliveries: (input) => morning.onTime(input),
      supplierOnTime: (input) => suppliers.get(input),
      ordersByStage: (input) => stages.get(input),
      listFollowedLines: (input) => CurrentUser.use((user) => followed.list(user, input)),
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
).pipe(
  Layer.provide(SummaryRepo.layer),
  Layer.provide(MorningNumbersRepo.layer),
  Layer.provide(SupplierOnTimeRepo.layer),
  Layer.provide(OrderStageRepo.layer),
  Layer.provide(FollowedLineRepo.layer),
  Layer.provide(ProductionReportRepo.layer),
  Layer.provide(ProductionCalendar.layer),
);
