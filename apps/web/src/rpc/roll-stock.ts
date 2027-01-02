import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Roll stock (Trello card 72). Every query passes `rollStockKey` and `stockKey`. */
export const rollStockKey = "roll-stock";

export const rollStockKeys = [rollStockKey, stockKey, purchasingKey];

const query = queriesOf(...rollStockKeys);

export const rollGradesAtom = query("listRollGrades");
export const rollSupplierRulesAtom = query("listRollSupplierRules");
export const rollStockAtom = query("rollStock");
export const rollJobDemandAtom = query("rollJobDemand");
export const rollStockToOrderAtom = query("rollStockToOrder", {});

/** A job's rolls (card 99): refetched by a change to roll stock or to the job's bookings. */
export const jobRollsAtom = (woNo: number) =>
  queriesOf(...rollStockKeys, productionKey)("jobRolls", { woNo });
export const planJobRollAtom = RlOneClient.mutation("planJobRoll");
export const removeJobRollAtom = RlOneClient.mutation("removeJobRoll");
export const setJobRollWasteAtom = RlOneClient.mutation("setJobRollWaste");

export const upsertRollGradeAtom = RlOneClient.mutation("upsertRollGrade");
export const deleteRollGradeAtom = RlOneClient.mutation("deleteRollGrade");
export const setRollSupplierRuleAtom = RlOneClient.mutation("setRollSupplierRule");
export const raiseRollStockOrderAtom = RlOneClient.mutation("raiseRollStockOrder");

/** What planning a job's roll refetches: roll stock and the job. */
export const jobRollKeys = [rollStockKey, stockKey, productionKey];
