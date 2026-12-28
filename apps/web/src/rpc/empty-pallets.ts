import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * Empty pallets (docs/empty-pallets.md): the pallet sizes and their stock, a size's history and
 * the pallets to order. Every query refetches on `emptyPalletKeys`, so a count, a PO, goods in
 * or a booking onto pallets refetches them.
 */
export const emptyPalletKey = "empty-pallets";

/** What a change to pallet sizes, their stock or their orders refetches. */
export const emptyPalletKeys = [emptyPalletKey, stockKey, purchasingKey, productionKey];

const keys = { reactivityKeys: emptyPalletKeys };

export const palletSizesAtom = (includeInactive = false) =>
  RlOneClient.query("listPalletSizes", includeInactive ? { includeInactive: true } : {}, keys);
export const emptyPalletHistoryAtom = (code: string) =>
  RlOneClient.query("emptyPalletHistory", { code }, keys);
export const emptyPalletsToOrderAtom = RlOneClient.query("emptyPalletsToOrder", undefined, keys);

export const upsertPalletSizeAtom = RlOneClient.mutation("upsertPalletSize");
export const countEmptyPalletsAtom = RlOneClient.mutation("countEmptyPallets");
export const addReusedPalletsAtom = RlOneClient.mutation("addReusedPallets");
export const takeOffEmptyPalletsAtom = RlOneClient.mutation("takeOffEmptyPallets");
export const raiseEmptyPalletOrderAtom = RlOneClient.mutation("raiseEmptyPalletOrder");
