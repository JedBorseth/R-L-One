import { CurrentUser, RollStockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { blankOrder } from "../purchasing/redact.ts";
import { RollStockRepo } from "./RollStockRepo.ts";
import { withCosts } from "./redact.ts";
import { StockRepo } from "./StockRepo.ts";

/** Roll stock's service, with what it raises POs and adds roll parts through. */
export const RollStockLive = RollStockRepo.layer.pipe(
  Layer.provide(PurchasingRepo.layer),
  Layer.provide(StockRepo.layer),
);

export const RollStockHandlers = RollStockRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* RollStockRepo;
    return {
      listRollGrades: () => repo.grades(),
      upsertRollGrade: (input) => repo.upsertGrade(input),
      deleteRollGrade: ({ id }) => repo.deleteGrade(id),
      listRollSupplierRules: () => repo.rules(),
      setRollSupplierRule: (input) => repo.setRule(input),
      rollStock: () => repo.stock(),
      rollJobDemand: () => repo.jobDemand(),
      rollStockToOrder: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* repo.toOrder({ ...input, showCosts: user.can("costs.view") });
        }),
      // The PO's prices are costs: blanked without `costs.view`.
      raiseRollStockOrder: (input) => repo.raise(input).pipe(withCosts(blankOrder)),
    };
  }),
).pipe(Layer.provide(RollStockLive));
