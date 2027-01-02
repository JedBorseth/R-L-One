import { BriefRpcs, CurrentUser, type JobsAtRisk } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionCalendar } from "../production/Calendar.ts";
import { withContacts } from "../shared/Contacts.ts";
import { ScheduleRepo } from "../transport/ScheduleRepo.ts";
import { BriefRepo } from "./BriefRepo.ts";

/** Whom to tell of a moved date, without `contacts.view`: only the name. */
const redactAtRisk = (jobs: JobsAtRisk): JobsAtRisk =>
  jobs.moved === undefined
    ? jobs
    : {
        ...jobs,
        moved: {
          ...jobs.moved,
          rows: jobs.moved.rows.map((r) => ({ ...r, contactPhone: "", contactEmail: "" })),
        },
      };

export const BriefHandlers = BriefRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* BriefRepo;
    return {
      operationsBrief: (input) => CurrentUser.use((user) => repo.brief(user, input)),
      jobsAtRisk: (input) => repo.jobsAtRisk(input).pipe(withContacts(redactAtRisk)),
    };
  }),
).pipe(
  Layer.provide(BriefRepo.layer),
  Layer.provide(ScheduleRepo.layer),
  Layer.provide(ProductionCalendar.layer),
);
