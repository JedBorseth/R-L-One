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
        Effect.zipWith(CurrentUser, morning.get(input), redactMorningNumbers),
      onTimeDeliveries: (input) => morning.onTime(input),
      supplierOnTime: (input) => suppliers.get(input),
      ordersByStage: (input) => stages.get(input),
      listFollowedLines: (input) => CurrentUser.use((user) => followed.list(user, input)),
      dashboardSummary: (input) =>
        Effect.zipWith(CurrentUser, repo.dashboard(input), redactDashboard),
      orderBookSummary: (input) =>
        Effect.zipWith(CurrentUser, repo.orderBook(input), redactOrderBook),
      invoiceSummary: (input) =>
        Effect.zipWith(CurrentUser, repo.invoices(input), redactInvoiceRegister),
      invoiceRegister: ({ from }) =>
        Effect.zipWith(CurrentUser, repo.invoiceRegister(from), (user, rows) =>
          rows.map((row) => redactInvoiceSummary(user, row)),
        ),
    };
  }),
).pipe(
  Layer.provide([
    SummaryRepo.layer,
    MorningNumbersRepo.layer,
    SupplierOnTimeRepo.layer,
    OrderStageRepo.layer,
    FollowedLineRepo.layer,
  ]),
  Layer.provide(ProductionReportRepo.layer),
  Layer.provide(ProductionCalendar.layer),
);
