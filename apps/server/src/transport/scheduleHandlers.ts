import { DeliveryScheduleRpcs, type ScheduleRow } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { withContacts } from "../shared/Contacts.ts";
import { forViewer } from "../shared/followFilters.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf } from "../stock/redact.ts";
import { ScheduleRepo } from "./ScheduleRepo.ts";

/** Staff without `contacts.view` see who it goes to, not the town or post code. */
const hidePlace = (row: ScheduleRow): ScheduleRow => ({ ...row, city: "", postcode: "" });

export const ScheduleHandlers = DeliveryScheduleRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ScheduleRepo;
    return {
      deliverySchedule: (input) =>
        forViewer(input, repo.schedule).pipe(withContacts(eachOf(hidePlace))),
      pageDeliverySchedule: (input) =>
        forViewer(input, (mine) => offsetPage(repo.schedule, mine)).pipe(
          withContacts(eachRowOf(hidePlace)),
        ),
      deliveryScheduleByDay: (input) =>
        forViewer(input, repo.byDay).pipe(withContacts(eachOf(eachRowOf(hidePlace)))),
    };
  }),
).pipe(Layer.provide(ScheduleRepo.layer));
