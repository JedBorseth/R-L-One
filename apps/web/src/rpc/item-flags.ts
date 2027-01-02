import { queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Item flags (Setup > Item flags; Trello card 70): the flags, what each quote sheet type is
 * flagged with, and the extra flags on one item. Lists carry only flag ids; `ItemFlags`
 * looks the names and colours up here.
 */
export const itemFlagsKey = "itemFlags";

const query = queriesOf(itemFlagsKey);

export const itemFlagsAtom = query("listItemFlags", undefined);

export const specFlagsAtom = (specNo: string) => query("getSpecFlags", { specNo });

export const saveItemFlagMutation = RlOneClient.mutation("saveItemFlag");
export const deleteItemFlagMutation = RlOneClient.mutation("deleteItemFlag");
export const setItemTypeFlagsMutation = RlOneClient.mutation("setItemTypeFlags");
export const setSpecFlagsMutation = RlOneClient.mutation("setSpecFlags");
