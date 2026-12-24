import { RlOneClient } from "@/rpc-client";

/**
 * Setup > Supplier sheet limits (Trello card 101): each board supplier's smallest and largest
 * sheet, the order sheet to aim for and the trim a full die cut starts with. Edit item reads it
 * to check an order sheet and suggest how many press sheets to put on one.
 */
export const sheetSizesKey = "sheetSizes";

export const sheetSizeSetupAtom = RlOneClient.query("getSheetSizeSetup", undefined, {
  reactivityKeys: [sheetSizesKey],
});

export const saveSupplierSheetLimitMutation = RlOneClient.mutation("saveSupplierSheetLimit");
export const removeSupplierSheetLimitMutation = RlOneClient.mutation("removeSupplierSheetLimit");
export const saveSheetSizeSettingsMutation = RlOneClient.mutation("saveSheetSizeSettings");
