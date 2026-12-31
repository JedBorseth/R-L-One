import {
  type ArrearsMoved,
  type DowntimeLine,
  JobLeftover,
  type JobProfitLine,
  JobReceipt,
  JobSheet,
  MachineSchedule,
  MaterialIssue,
  PlanWhatIf,
  ScheduledOperation,
  type StaffUser,
  UnplannedOperation,
  WorksOrder,
} from "@rl-one/domain";
import { nameOnly, seesContacts, withoutContacts } from "../shared/Contacts.ts";

/**
 * Production as `user` may see it. The unit costs of material issued, of stock received and of
 * leftovers are blanked without `costs.view`; what the job sells for against its cost needs
 * `prices.view` too.
 */
export const redactIssue = (user: StaffUser, issue: MaterialIssue): MaterialIssue =>
  user.can("costs.view") ? issue : new MaterialIssue({ ...issue, unitCost: null });

export const redactReceipt = (user: StaffUser, receipt: JobReceipt): JobReceipt =>
  user.can("costs.view") ? receipt : new JobReceipt({ ...receipt, unitCost: null });

/** Whether a customer is on stop is shown only to staff who see customers' details. */
const onStopFor = (user: StaffUser, shown: { readonly customerOnStop?: boolean | undefined }) =>
  seesContacts(user) || shown.customerOnStop === undefined ? {} : { customerOnStop: false };

export const redactScheduled = (
  user: StaffUser,
  rows: ReadonlyArray<ScheduledOperation>,
): ReadonlyArray<ScheduledOperation> =>
  rows.map((row) => new ScheduledOperation({ ...row, ...onStopFor(user, row) }));

export const redactArrearsMoved = (user: StaffUser, shown: ArrearsMoved): ArrearsMoved => ({
  ...shown,
  moved: redactScheduled(user, shown.moved),
});

export const redactUnplanned = (
  user: StaffUser,
  rows: ReadonlyArray<UnplannedOperation>,
): ReadonlyArray<UnplannedOperation> =>
  rows.map((row) => new UnplannedOperation({ ...row, ...onStopFor(user, row) }));

export const redactSchedule = (user: StaffUser, shown: MachineSchedule): MachineSchedule =>
  new MachineSchedule({ ...shown, operations: redactScheduled(user, shown.operations) });

export const redactWhatIf = (user: StaffUser, shown: PlanWhatIf): PlanWhatIf =>
  new PlanWhatIf({
    schedule: redactSchedule(user, shown.schedule),
    unplanned: redactUnplanned(user, shown.unplanned),
  });

export const redactWorksOrder = (user: StaffUser, shown: WorksOrder): WorksOrder => {
  // A sample request's notes are masked here as they are on the Samples list.
  const job = new WorksOrder({
    ...shown,
    sampleNotes: seesContacts(user) ? shown.sampleNotes : withoutContacts(shown.sampleNotes),
    ...onStopFor(user, shown),
    margin: user.can("costs.view") && user.can("prices.view") ? (shown.margin ?? null) : null,
  });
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

/** What a job sold for is a selling price: null without `prices.view`. */
export const redactJobProfit = (user: StaffUser, line: JobProfitLine): JobProfitLine =>
  user.can("prices.view") ? line : { ...line, sales: null };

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
