import { pagedQuery } from "@/lib/paged-list";
import { RlOneClient } from "@/rpc-client";
import { despatchKey } from "./despatch";
import { invoicesKey } from "./invoices";

/** Customers' empty pallets, for accounts (docs/empty-pallets.md). */
export const palletBalancesKey = "palletBalances";

const keys = { reactivityKeys: [palletBalancesKey, despatchKey, invoicesKey] };

export interface PalletCollectionFilter {
  readonly customerCode?: string | undefined;
  readonly waiting?: boolean | undefined;
}

export const palletCollectionsList = (filter: PalletCollectionFilter) =>
  pagedQuery(
    "pagePalletCollections",
    {
      ...(filter.customerCode ? { customerCode: filter.customerCode } : {}),
      ...(filter.waiting === undefined ? {} : { waiting: filter.waiting }),
    },
    { ...keys, rowKey: (c) => c.despatchNo },
  );

export const palletBalancesAtom = (customerCode?: string | undefined) =>
  RlOneClient.query("listPalletBalances", customerCode ? { customerCode } : {}, keys);

export const settlePalletCollectionAtom = RlOneClient.mutation("settlePalletCollection");
