import { CompanyRpcs, type CompanySettings } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { needs } from "../shared/refusals.ts";
import { withPrices } from "../stock/redact.ts";
import { CompanyRepo } from "./CompanyRepo.ts";

/** The revenue target is a money figure: null for staff without `prices.view`. */
const hideTarget = (settings: CompanySettings): CompanySettings => ({
  ...settings,
  revenuePerLabourHourTarget: null,
});

export const CompanyHandlers = CompanyRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* CompanyRepo;
    return {
      getCompanySettings: () => repo.get.pipe(withPrices(hideTarget)),
      updateCompanySettings: (input) => {
        // Accounting keeps the tax numbers; the rest, how to pay included, is an admin's.
        const others = Object.entries(input).some(
          ([field, value]) => field !== "taxRegistrations" && value !== undefined,
        );
        return (others ? needs("users.manage") : Effect.void).pipe(
          Effect.andThen(repo.update(input)),
          withPrices(hideTarget),
        );
      },
    };
  }),
).pipe(Layer.provide(CompanyRepo.layer));
