import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * Roll stock (Trello card 72): roll grades and truck rules in setup, the rolls in stock, the job
 * demand on them and the truck to order. Every query passes `rollStockKey` and `stockKey`, so a
 * change to setup, stock or a PO refetches them.
 */
export const rollStockKey = "roll-stock";

const keys = { reactivityKeys: [rollStockKey, stockKey, purchasingKey] };

export const rollGradesAtom = RlOneClient.query("listRollGrades", undefined, keys);
export const rollSupplierRulesAtom = RlOneClient.query("listRollSupplierRules", undefined, keys);
export const rollStockAtom = RlOneClient.query("rollStock", undefined, keys);
export const rollJobDemandAtom = RlOneClient.query("rollJobDemand", undefined, keys);
export const rollStockToOrderAtom = RlOneClient.query("rollStockToOrder", {}, keys);

export const upsertRollGradeAtom = RlOneClient.mutation("upsertRollGrade");
export const deleteRollGradeAtom = RlOneClient.mutation("deleteRollGrade");
export const setRollSupplierRuleAtom = RlOneClient.mutation("setRollSupplierRule");
export const raiseRollStockOrderAtom = RlOneClient.mutation("raiseRollStockOrder");

/** What a change to roll setup, stock or orders refetches. */
export const rollStockKeys = [rollStockKey, stockKey, purchasingKey];
