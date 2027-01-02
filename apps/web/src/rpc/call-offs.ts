import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** A despatch changes what each instalment has left, so these refetch on `despatchKey` too. */
export const callOffsQuery = (orderNo: number) =>
  queriesOf(salesOrdersKey, despatchKey)("listCallOffs", { orderNo });

export const setCallOffsAtom = RlOneClient.mutation("setCallOffs");
