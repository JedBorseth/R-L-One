import { CompanyRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CompanyRepo } from "./CompanyRepo.ts";

export const CompanyHandlers = CompanyRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* CompanyRepo;
    return {
      getCompanySettings: () => repo.get,
      updateCompanySettings: (input) => repo.update(input),
    };
  }),
).pipe(Layer.provide(CompanyRepo.layer));
