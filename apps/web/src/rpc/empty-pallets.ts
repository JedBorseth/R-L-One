import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Empty pallets (docs/empty-pallets.md). Every query refetches on `emptyPalletKeys`. */
export const emptyPalletKey = "empty-pallets";

export const emptyPalletKeys = [emptyPalletKey, stockKey, purchasingKey, productionKey];

const query = queriesOf(...emptyPalletKeys);

export const palletSizesAtom = (includeInactive = false) =>
  query("listPalletSizes", includeInactive ? { includeInactive: true } : {});
export const emptyPalletHistoryAtom = (code: string) => query("emptyPalletHistory", { code });
export const emptyPalletsToOrderAtom = query("emptyPalletsToOrder");

export const upsertPalletSizeAtom = RlOneClient.mutation("upsertPalletSize");
export const countEmptyPalletsAtom = RlOneClient.mutation("countEmptyPallets");
export const addReusedPalletsAtom = RlOneClient.mutation("addReusedPallets");
export const takeOffEmptyPalletsAtom = RlOneClient.mutation("takeOffEmptyPallets");
export const raiseEmptyPalletOrderAtom = RlOneClient.mutation("raiseEmptyPalletOrder");
