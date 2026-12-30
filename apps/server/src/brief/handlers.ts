import { BriefRpcs, CurrentUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionCalendar } from "../production/Calendar.ts";
import { ScheduleRepo } from "../transport/ScheduleRepo.ts";
import { BriefRepo } from "./BriefRepo.ts";

/** The operations brief, with the sections the caller may see. Requires `SqlClient`. */
export const BriefHandlers = BriefRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* BriefRepo;
    return {
      operationsBrief: (input) => CurrentUser.use((user) => repo.brief(user, input)),
      jobsAtRisk: (input) => repo.jobsAtRisk(input),
    };
  }),
).pipe(
  Layer.provide(BriefRepo.layer),
  Layer.provide(ScheduleRepo.layer),
  Layer.provide(ProductionCalendar.layer),
);
