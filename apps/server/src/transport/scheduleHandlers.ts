import {
  CurrentUser,
  DeliveryScheduleRpcs,
  type ScheduleRow,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { seesContacts } from "../shared/Contacts.ts";
import { ScheduleRepo } from "./ScheduleRepo.ts";

/** Staff without `contacts.view` see who it goes to, not the town or post code. */
const rowsFor = (user: StaffUser, rows: ReadonlyArray<ScheduleRow>): ReadonlyArray<ScheduleRow> =>
  seesContacts(user) ? rows : rows.map((r) => ({ ...r, city: "", postcode: "" }));

export const ScheduleHandlers = DeliveryScheduleRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ScheduleRepo;
    return {
      deliverySchedule: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return rowsFor(user, yield* repo.schedule({ ...input, viewerId: user.id }));
        }),
      deliveryScheduleByDay: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const days = yield* repo.byDay({ ...input, viewerId: user.id });
          return days.map((d) => ({ ...d, rows: rowsFor(user, d.rows) }));
        }),
    };
  }),
).pipe(Layer.provide(ScheduleRepo.layer));
