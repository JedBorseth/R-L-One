import { BriefRpcs, CurrentUser, type JobsAtRisk, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionCalendar } from "../production/Calendar.ts";
import { seesContacts } from "../shared/Contacts.ts";
import { ScheduleRepo } from "../transport/ScheduleRepo.ts";
import { BriefRepo } from "./BriefRepo.ts";

/** Whom to tell of a moved date: only the name without `contacts.view`. */
const redactAtRisk = (user: StaffUser, jobs: JobsAtRisk): JobsAtRisk =>
  jobs.moved === undefined || seesContacts(user)
    ? jobs
    : {
        ...jobs,
        moved: {
          ...jobs.moved,
          rows: jobs.moved.rows.map((r) => ({ ...r, contactPhone: "", contactEmail: "" })),
        },
      };

/** The operations brief, with the sections the caller may see. Requires `SqlClient`. */
export const BriefHandlers = BriefRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* BriefRepo;
    return {
      operationsBrief: (input) => CurrentUser.use((user) => repo.brief(user, input)),
      jobsAtRisk: (input) =>
        CurrentUser.use((user) =>
          repo.jobsAtRisk(input).pipe(Effect.map((jobs) => redactAtRisk(user, jobs))),
        ),
    };
  }),
).pipe(
  Layer.provide(BriefRepo.layer),
  Layer.provide(ScheduleRepo.layer),
  Layer.provide(ProductionCalendar.layer),
);
