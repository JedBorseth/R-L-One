import type { IsoDate } from "@rl-one/domain";
import { pagedQuery } from "@/lib/paged-list";
import { filled, queriesOf, RlOneClient } from "@/rpc-client";
import { despatchKey } from "./despatch";

/** Customer returns (docs/quote-to-invoice-gaps.md 5.10). One changes what is left of a BOL. */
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

const query = queriesOf(customerReturnsKey, despatchKey);

export const customerReturnsAtom = (filter: CustomerReturnFilter) =>
  query("listCustomerReturns", { ...filled(filter), limit: 500 });

export const customerReturnsList = (filter: CustomerReturnFilter) =>
  pagedQuery("pageCustomerReturns", filled(filter), { ...keys, rowKey: (ret) => ret.returnNo });

export const customerReturnAtom = (returnNo: number) => query("getCustomerReturn", { returnNo });

export const recordCustomerReturnAtom = RlOneClient.mutation("recordCustomerReturn");
export const makeReturnReplacementsAtom = RlOneClient.mutation("makeReturnReplacements");
export const cancelCustomerReturnAtom = RlOneClient.mutation("cancelCustomerReturn");
export const creditCustomerReturnAtom = RlOneClient.mutation("creditCustomerReturn");
export const setCustomerReturnNoCreditAtom = RlOneClient.mutation("setCustomerReturnNoCredit");
export const linkCustomerReturnCreditAtom = RlOneClient.mutation("linkCustomerReturnCredit");
