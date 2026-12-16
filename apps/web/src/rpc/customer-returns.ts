import type { IsoDate } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";
import { despatchKey } from "./despatch";

/**
 * Customer returns against a despatch (docs/quote-to-invoice-gaps.md 5.10). They refetch with
 * the despatch screens too: a return changes what is left of a BOL to return.
 */
export const customerReturnsKey = "customerReturns";

const keys = { reactivityKeys: [customerReturnsKey, despatchKey] };

export interface CustomerReturnFilter {
  readonly customerCode?: string | undefined;
  readonly despatchNo?: number | undefined;
  readonly orderNo?: number | undefined;
  readonly creditNoteNo?: number | undefined;
  readonly credited?: boolean | undefined;
  readonly returnedFrom?: IsoDate | undefined;
  readonly returnedTo?: IsoDate | undefined;
}

export const customerReturnsAtom = (filter: CustomerReturnFilter, limit = 500) =>
  RlOneClient.query(
    "listCustomerReturns",
    {
      ...(filter.customerCode ? { customerCode: filter.customerCode } : {}),
      ...(filter.despatchNo ? { despatchNo: filter.despatchNo } : {}),
      ...(filter.orderNo ? { orderNo: filter.orderNo } : {}),
      ...(filter.creditNoteNo ? { creditNoteNo: filter.creditNoteNo } : {}),
      ...(filter.credited !== undefined ? { credited: filter.credited } : {}),
      ...(filter.returnedFrom ? { returnedFrom: filter.returnedFrom } : {}),
      ...(filter.returnedTo ? { returnedTo: filter.returnedTo } : {}),
      limit,
    },
    keys,
  );

export const customerReturnAtom = (returnNo: number) =>
  RlOneClient.query("getCustomerReturn", { returnNo }, keys);

export const recordCustomerReturnAtom = RlOneClient.mutation("recordCustomerReturn");
export const creditCustomerReturnAtom = RlOneClient.mutation("creditCustomerReturn");
export const linkCustomerReturnCreditAtom = RlOneClient.mutation("linkCustomerReturnCredit");
