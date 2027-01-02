import type { ListOutworkInput } from "@rl-one/domain";
import { editedCodesQuery, queriesOf, RlOneClient } from "@/rpc-client";
import { salesOrdersKey } from "./orders";
import { productionKey } from "./production";
import { purchasingKey } from "./purchasing";

/** Outwork: job steps and whole items with suppliers. Its POs, jobs and orders all show it. */
export const outworkKeys = [productionKey, purchasingKey, salesOrdersKey];

export const outworkQuery = (input: ListOutworkInput) =>
  queriesOf(...outworkKeys)("listOutwork", input);

export const outsideProcessesAtom = editedCodesQuery("outside_process");

/** Who does each outside process, at what cost (Setup › Code tables › Outside processes). */
export const contractsKey = "outsideProcessContracts";
export const outsideProcessContractsAtom = queriesOf(contractsKey)(
  "listOutsideProcessContracts",
  {},
);
export const upsertContractAtom = RlOneClient.mutation("upsertOutsideProcessContract");
export const deleteContractAtom = RlOneClient.mutation("deleteOutsideProcessContract");

export const raiseOutworkOrderAtom = RlOneClient.mutation("raiseOutworkOrder");
export const raiseLineOrderAtom = RlOneClient.mutation("raiseLineOrder");
export const recordOutworkSendAtom = RlOneClient.mutation("recordOutworkSend");
