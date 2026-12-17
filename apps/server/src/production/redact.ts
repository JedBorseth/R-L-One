import {
  type DowntimeLine,
  JobLeftover,
  JobReceipt,
  JobSheet,
  MaterialIssue,
  type StaffUser,
  WorksOrder,
} from "@rl-one/domain";
import { nameOnly, seesContacts, withoutContacts } from "../shared/Contacts.ts";

/**
 * Production as `user` may see it. Jobs carry no selling prices; the unit costs of material
 * issued, of stock received and of leftovers are blanked without `costs.view`.
 */
export const redactIssue = (user: StaffUser, issue: MaterialIssue): MaterialIssue =>
  user.can("costs.view") ? issue : new MaterialIssue({ ...issue, unitCost: null });

export const redactReceipt = (user: StaffUser, receipt: JobReceipt): JobReceipt =>
  user.can("costs.view") ? receipt : new JobReceipt({ ...receipt, unitCost: null });

export const redactWorksOrder = (user: StaffUser, shown: WorksOrder): WorksOrder => {
  // A sample request's notes are masked here as they are on the Samples list.
  const job =
    shown.sampleNotes === "" || seesContacts(user)
      ? shown
      : new WorksOrder({ ...shown, sampleNotes: withoutContacts(shown.sampleNotes) });
  return user.can("costs.view")
    ? job
    : new WorksOrder({
        ...job,
        costs: null,
        materialIssues: job.materialIssues.map((i) => redactIssue(user, i)),
        receipts: job.receipts.map((r) => redactReceipt(user, r)),
        // A leftover's unit cost is not nullable: zero stands for "not shown".
        leftovers: job.leftovers.map((l) => new JobLeftover({ ...l, unitCost: 0 })),
      });
};

/** Downtime at standard rates is a cost: null without `costs.view`. */
export const redactDowntimeLine = (user: StaffUser, line: DowntimeLine): DowntimeLine =>
  user.can("costs.view") ? line : { ...line, downCost: null };

/**
 * The job sheet without the customer's addresses (their names stay: the pallet labels print
 * the delivery address's name) and without phone numbers or emails in the order's
 * instructions, for staff without `contacts.view`. The printed sheet shows no address.
 */
export const redactJobSheet = (user: StaffUser, sheet: JobSheet): JobSheet =>
  seesContacts(user)
    ? sheet
    : new JobSheet({
        ...sheet,
        invoiceAddress: sheet.invoiceAddress && nameOnly(sheet.invoiceAddress),
        deliveryAddress: sheet.deliveryAddress && nameOnly(sheet.deliveryAddress),
        orderInstructions: withoutContacts(sheet.orderInstructions),
        sampleNotes: withoutContacts(sheet.sampleNotes),
      });
