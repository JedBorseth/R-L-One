import { type Complaint, ComplaintRpcs, CurrentUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachRowOf } from "../stock/redact.ts";
import { ComplaintRepo } from "./ComplaintRepo.ts";

/** Without `contacts.view`, no phone number or email typed in the notes. */
const maskComplaint = (c: Complaint): Complaint => ({
  ...c,
  notes: withoutContacts(c.notes),
  outcome: withoutContacts(c.outcome),
});

/** Without `costs.view`, not what the redo's material cost. */
const withoutCosts = (c: Complaint): Complaint => ({
  ...c,
  links: c.links.map((link) => ({ ...link, material: null })),
});

/** The complaint, or each of them (`each`), as the person may see it. */
const visible =
  <A>(each: (mask: (c: Complaint) => Complaint) => (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const value = yield* effect;
      const user = yield* CurrentUser;
      return each((c) => {
        const costed = user.can("costs.view") ? c : withoutCosts(c);
        return seesContacts(user) ? costed : maskComplaint(costed);
      })(value);
    });
const one = visible<Complaint>((mask) => mask);

/** Complaints (domain Complaint.ts). */
export const ComplaintHandlers = ComplaintRpcs.toLayer(
  Effect.gen(function* () {
    const complaints = yield* ComplaintRepo;
    return {
      createComplaint: (input) => complaints.create(input).pipe(one),
      updateComplaint: (input) => complaints.update(input).pipe(one),
      pageComplaints: (input) =>
        offsetPage(complaints.list, input).pipe(visible((mask) => eachRowOf(mask))),
      getComplaint: ({ complaintNo }) => complaints.get(complaintNo).pipe(one),
      linkComplaint: (input) => complaints.link(input).pipe(one),
      unlinkComplaint: ({ complaintNo, linkId }) =>
        complaints.unlink(complaintNo, linkId).pipe(one),
    };
  }),
).pipe(Layer.provide(ComplaintRepo.layer));
