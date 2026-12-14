import { ProductionReportRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionCalendar } from "./Calendar.ts";
import { ProductionReportRepo } from "./ProductionReportRepo.ts";

export const ProductionReportHandlers = ProductionReportRpcs.toLayer(
  Effect.gen(function* () {
    const reports = yield* ProductionReportRepo;
    return {
      productionReport: (input) => reports.report(input),
      productionEfficiency: (input) => reports.efficiency(input),
      productionValuation: (input) => reports.valuation(input),
    };
  }),
).pipe(Layer.provide(ProductionReportRepo.layer), Layer.provide(ProductionCalendar.layer));
