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

const withContacts =
  <A>(mask: (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const value = yield* effect;
      return seesContacts(yield* CurrentUser) ? value : mask(value);
    });

/** Complaints (domain Complaint.ts). */
export const ComplaintHandlers = ComplaintRpcs.toLayer(
  Effect.gen(function* () {
    const complaints = yield* ComplaintRepo;
    return {
      createComplaint: (input) => complaints.create(input).pipe(withContacts(maskComplaint)),
      updateComplaint: (input) => complaints.update(input).pipe(withContacts(maskComplaint)),
      pageComplaints: (input) =>
        offsetPage(complaints.list, input).pipe(withContacts(eachRowOf(maskComplaint))),
      getComplaint: ({ complaintNo }) =>
        complaints.get(complaintNo).pipe(withContacts(maskComplaint)),
      linkComplaint: (input) => complaints.link(input).pipe(withContacts(maskComplaint)),
      unlinkComplaint: ({ complaintNo, linkId }) =>
        complaints.unlink(complaintNo, linkId).pipe(withContacts(maskComplaint)),
    };
  }),
).pipe(Layer.provide(ComplaintRepo.layer));
