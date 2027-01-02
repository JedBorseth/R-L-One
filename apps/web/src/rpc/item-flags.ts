import { queriesOf, RlOneClient } from "@/rpc-client";

/** Item flags (Setup > Item flags). Lists carry flag ids only; `ItemFlags` looks them up here. */
export const itemFlagsKey = "itemFlags";

const query = queriesOf(itemFlagsKey);

export const itemFlagsAtom = query("listItemFlags");

export const specFlagsAtom = (specNo: string) => query("getSpecFlags", { specNo });

export const saveItemFlagMutation = RlOneClient.mutation("saveItemFlag");
export const deleteItemFlagMutation = RlOneClient.mutation("deleteItemFlag");
export const setItemTypeFlagsMutation = RlOneClient.mutation("setItemTypeFlags");
export const setSpecFlagsMutation = RlOneClient.mutation("setSpecFlags");
