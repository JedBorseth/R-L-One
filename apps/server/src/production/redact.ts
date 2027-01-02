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
 * Unit costs are blanked without `costs.view`; what the job sells for against its cost needs
 * `prices.view` too.
 */
export const redactIssue = (user: StaffUser, issue: MaterialIssue): MaterialIssue =>
  user.can("costs.view") ? issue : new MaterialIssue({ ...issue, unitCost: null });

export const redactReceipt = (user: StaffUser, receipt: JobReceipt): JobReceipt =>
  user.can("costs.view") ? receipt : new JobReceipt({ ...receipt, unitCost: null });

/** Shown only to staff who see customers' details. */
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
  // As they are on the Samples list.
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
        // Not nullable: zero stands for "not shown".
        leftovers: job.leftovers.map((l) => new JobLeftover({ ...l, unitCost: 0 })),
      });
};

export const redactJobProfit = (user: StaffUser, line: JobProfitLine): JobProfitLine =>
  user.can("prices.view") ? line : { ...line, sales: null };

export const redactDowntimeLine = (user: StaffUser, line: DowntimeLine): DowntimeLine =>
  user.can("costs.view") ? line : { ...line, downCost: null };

/**
 * Without `contacts.view`: no addresses (names stay, for the pallet labels), and no phone numbers
 * or emails in the order's instructions.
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
