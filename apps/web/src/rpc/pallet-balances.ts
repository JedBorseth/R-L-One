import { pagedQuery } from "@/lib/paged-list";
import { filled, RlOneClient } from "@/rpc-client";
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
  pagedQuery("pagePalletCollections", filled(filter), { ...keys, rowKey: (c) => c.despatchNo });

export const palletBalancesAtom = (customerCode?: string | undefined) =>
  RlOneClient.query("listPalletBalances", filled({ customerCode }), keys);

export const settlePalletCollectionAtom = RlOneClient.mutation("settlePalletCollection");
