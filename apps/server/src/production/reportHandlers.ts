import { CurrentUser, ProductionReportRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { forViewer } from "../shared/followFilters.ts";
import { ProductionCalendar } from "./Calendar.ts";
import { ProductionReportRepo } from "./ProductionReportRepo.ts";
import { redactDowntimeLine, redactJobProfit } from "./redact.ts";

export const ProductionReportHandlers = ProductionReportRpcs.toLayer(
  Effect.gen(function* () {
    const reports = yield* ProductionReportRepo;
    return {
      productionReport: (input) => reports.report(input),
      productionEfficiency: (input) => reports.efficiency(input),
      productionValuation: (input) => reports.valuation(input),
      jobProfit: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return (yield* forViewer(input, reports.jobProfit)).map((line) =>
            redactJobProfit(user, line),
          );
        }),
      redoCosts: (input) => reports.redoCosts(input),
      productionDowntime: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return (yield* reports.downtime(input)).map((line) => redactDowntimeLine(user, line));
        }),
      productionWaste: (input) => reports.waste(input),
      productionOee: (input) => reports.oee(input),
    };
  }),
).pipe(Layer.provide(ProductionReportRepo.layer), Layer.provide(ProductionCalendar.layer));
