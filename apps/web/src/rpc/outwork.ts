import type { ListOutworkInput } from "@rl-one/domain";
import { keys, RlOneClient } from "@/rpc-client";
import { salesOrdersKey } from "./orders";
import { productionKey } from "./production";
import { purchasingKey } from "./purchasing";

/**
 * Outwork atoms: job steps and whole items with suppliers. Their purchase orders, the jobs
 * and the orders all show them, so every outwork mutation passes `outworkKeys`.
 */
export const outworkKeys = [productionKey, purchasingKey, salesOrdersKey];

export const outworkQuery = (input: ListOutworkInput) =>
  RlOneClient.query("listOutwork", input, { reactivityKeys: outworkKeys });

/** What suppliers do for us: printing, gluing, ... */
export const outsideProcessesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "outside_process", limit: 500 },
  { reactivityKeys: [keys.referenceCodes] },
);

/** Who does each outside process, at what cost (Setup › Code tables › Outside processes). */
export const contractsKey = "outsideProcessContracts";
export const outsideProcessContractsAtom = RlOneClient.query(
  "listOutsideProcessContracts",
  {},
  { reactivityKeys: [contractsKey] },
);
export const upsertContractAtom = RlOneClient.mutation("upsertOutsideProcessContract");
export const deleteContractAtom = RlOneClient.mutation("deleteOutsideProcessContract");

export const raiseOutworkOrderAtom = RlOneClient.mutation("raiseOutworkOrder");
export const raiseLineOrderAtom = RlOneClient.mutation("raiseLineOrder");
export const recordOutworkSendAtom = RlOneClient.mutation("recordOutworkSend");
