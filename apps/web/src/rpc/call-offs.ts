import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Call-off schedules of an order's lines. A despatch changes what each instalment has left,
 * so the schedules refetch on `despatchKey` as well as on order changes.
 */
export const callOffsQuery = (orderNo: number) =>
  queriesOf(salesOrdersKey, despatchKey)("listCallOffs", { orderNo });

export const setCallOffsAtom = RlOneClient.mutation("setCallOffs");
