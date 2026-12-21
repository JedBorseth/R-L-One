import { RlOneClient } from "@/rpc-client";

/**
 * Item flags (Setup > Item flags; Trello card 70): the flags, what each quote sheet type is
 * flagged with, and the extra flags on one item. Lists carry only flag ids; `ItemFlags`
 * looks the names and colours up here.
 */
export const itemFlagsKey = "itemFlags";

const keys = { reactivityKeys: [itemFlagsKey] };

export const itemFlagsAtom = RlOneClient.query("listItemFlags", undefined, keys);

export const specFlagsAtom = (specNo: string) =>
  RlOneClient.query("getSpecFlags", { specNo }, keys);

export const saveItemFlagMutation = RlOneClient.mutation("saveItemFlag");
export const deleteItemFlagMutation = RlOneClient.mutation("deleteItemFlag");
export const setItemTypeFlagsMutation = RlOneClient.mutation("setItemTypeFlags");
export const setSpecFlagsMutation = RlOneClient.mutation("setSpecFlags");
