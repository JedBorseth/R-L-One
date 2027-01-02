import { queriesOf, RlOneClient } from "@/rpc-client";

/** Setup > Supplier sheet limits. Edit item also reads it, to check an order sheet. */
export const sheetSizesKey = "sheetSizes";

export const sheetSizeSetupAtom = queriesOf(sheetSizesKey)("getSheetSizeSetup");

export const saveSupplierSheetLimitMutation = RlOneClient.mutation("saveSupplierSheetLimit");
export const removeSupplierSheetLimitMutation = RlOneClient.mutation("removeSupplierSheetLimit");
export const saveSheetSizeSettingsMutation = RlOneClient.mutation("saveSheetSizeSettings");
