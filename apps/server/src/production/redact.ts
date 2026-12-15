import {
  type DowntimeLine,
  JobLeftover,
  JobReceipt,
  MaterialIssue,
  type StaffUser,
  WorksOrder,
} from "@rl-one/domain";

/**
 * Production as `user` may see it. Jobs carry no selling prices; the unit costs of material
 * issued, of stock received and of leftovers are blanked without `costs.view`.
 */
export const redactIssue = (user: StaffUser, issue: MaterialIssue): MaterialIssue =>
  user.can("costs.view") ? issue : new MaterialIssue({ ...issue, unitCost: null });

export const redactReceipt = (user: StaffUser, receipt: JobReceipt): JobReceipt =>
  user.can("costs.view") ? receipt : new JobReceipt({ ...receipt, unitCost: null });

export const redactWorksOrder = (user: StaffUser, job: WorksOrder): WorksOrder =>
  user.can("costs.view")
    ? job
    : new WorksOrder({
        ...job,
        costs: null,
        materialIssues: job.materialIssues.map((i) => redactIssue(user, i)),
        receipts: job.receipts.map((r) => redactReceipt(user, r)),
        // A leftover's unit cost is not nullable: zero stands for "not shown".
        leftovers: job.leftovers.map((l) => new JobLeftover({ ...l, unitCost: 0 })),
      });

/** Downtime at standard rates is a cost: null without `costs.view`. */
export const redactDowntimeLine = (user: StaffUser, line: DowntimeLine): DowntimeLine =>
  user.can("costs.view") ? line : { ...line, downCost: null };
