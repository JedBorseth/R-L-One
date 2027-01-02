import { type Complaint, ComplaintRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { withContacts, withoutContacts } from "../shared/Contacts.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachRowOf, withCosts } from "../stock/redact.ts";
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

const one = <E, R>(complaint: Effect.Effect<Complaint, E, R>) =>
  complaint.pipe(withCosts(withoutCosts), withContacts(maskComplaint));

/** Complaints (domain Complaint.ts). */
export const ComplaintHandlers = ComplaintRpcs.toLayer(
  Effect.gen(function* () {
    const complaints = yield* ComplaintRepo;
    return {
      createComplaint: (input) => complaints.create(input).pipe(one),
      updateComplaint: (input) => complaints.update(input).pipe(one),
      pageComplaints: (input) =>
        offsetPage(complaints.list, input).pipe(
          withCosts(eachRowOf(withoutCosts)),
          withContacts(eachRowOf(maskComplaint)),
        ),
      getComplaint: ({ complaintNo }) => complaints.get(complaintNo).pipe(one),
      linkComplaint: (input) => complaints.link(input).pipe(one),
      unlinkComplaint: ({ complaintNo, linkId }) =>
        complaints.unlink(complaintNo, linkId).pipe(one),
    };
  }),
).pipe(Layer.provide(ComplaintRepo.layer));
