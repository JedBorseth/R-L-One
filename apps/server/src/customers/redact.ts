import {
  CrmTask,
  CrmTaskCompletion,
  Customer,
  LoggedActivity,
  type StaffUser,
} from "@rl-one/domain";

/*
 * Potential values (a spec's estimated business a year, and an account's total) are selling
 * values: staff without `prices.view` get them blanked, zero where the field is not nullable.
 */

export const redactCustomer = (user: StaffUser, customer: Customer): Customer =>
  user.can("prices.view")
    ? customer
    : new Customer({ ...customer, sales: { ...customer.sales, potentialValue: 0 } });

export const redactCrmTask = (user: StaffUser, task: CrmTask): CrmTask =>
  user.can("prices.view") ? task : new CrmTask({ ...task, potentialValue: null });

export const redactCrmTaskCompletion = (
  user: StaffUser,
  result: CrmTaskCompletion,
): CrmTaskCompletion =>
  new CrmTaskCompletion({
    completed: redactCrmTask(user, result.completed),
    followUp: result.followUp && redactCrmTask(user, result.followUp),
    specStatus: result.specStatus,
    quoteStatus: result.quoteStatus,
  });

export const redactLoggedActivity = (user: StaffUser, result: LoggedActivity): LoggedActivity =>
  new LoggedActivity({
    ...result,
    followUp: result.followUp && redactCrmTask(user, result.followUp),
  });
