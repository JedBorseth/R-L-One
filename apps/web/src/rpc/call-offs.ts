import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { RlOneClient } from "@/rpc-client";

/**
 * Call-off schedules of an order's lines. A despatch changes what each instalment has left,
 * so the schedules refetch on `despatchKey` as well as on order changes.
 */
export const callOffsQuery = (orderNo: number) =>
  RlOneClient.query("listCallOffs", { orderNo }, { reactivityKeys: [salesOrdersKey, despatchKey] });

export const setCallOffsAtom = RlOneClient.mutation("setCallOffs");
