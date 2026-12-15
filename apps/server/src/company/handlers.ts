import { CompanyRpcs, type CompanySettings, CurrentUser, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CompanyRepo } from "./CompanyRepo.ts";

/** The revenue target is a money figure: null for staff without `prices.view`. */
const redact = (user: StaffUser, settings: CompanySettings): CompanySettings =>
  user.can("prices.view") ? settings : { ...settings, revenuePerLabourHourTarget: null };

export const CompanyHandlers = CompanyRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* CompanyRepo;
    return {
      getCompanySettings: () =>
        Effect.gen(function* () {
          return redact(yield* CurrentUser, yield* repo.get);
        }),
      updateCompanySettings: (input) =>
        Effect.gen(function* () {
          return redact(yield* CurrentUser, yield* repo.update(input));
        }),
    };
  }),
).pipe(Layer.provide(CompanyRepo.layer));
