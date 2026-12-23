import type { ListToolingNeedsQuery, ListToolingQuery } from "@rl-one/domain";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

/**
 * The die and printing plate register. Every query registers `toolingKey` and every mutation
 * passes it, so the list refreshes after an add, edit or retire.
 */
export const toolingKey = "tooling";

export const toolingListAtom = (query: ListToolingQuery) =>
  RlOneClient.query("listTooling", query, { reactivityKeys: [toolingKey, purchasingKey] });

export const createToolingAtom = RlOneClient.mutation("createTooling");
export const updateToolingAtom = RlOneClient.mutation("updateTooling");
export const retireToolingAtom = RlOneClient.mutation("retireTooling");

/**
 * Tooling to order (Trello card 69): new dies and plates won quotes need. Raising the PO and
 * cancelling its line move them, so they refresh with purchasing too.
 */
export const toolingNeedsAtom = (query: ListToolingNeedsQuery) =>
  RlOneClient.query("listToolingNeeds", query, { reactivityKeys: [toolingKey, purchasingKey] });

export const dismissToolingNeedAtom = RlOneClient.mutation("dismissToolingNeed");
export const restoreToolingNeedAtom = RlOneClient.mutation("restoreToolingNeed");

/** Names a die or plate on an item, or takes it off. */
export const linkToolingSpecAtom = RlOneClient.mutation("linkToolingSpec");

/**
 * Die types (Setup > Die types; Trello card 88): the die form and tooling PO lines pick from
 * them, retired ones only shown on the dies that have them.
 */
export const dieTypesKey = "dieTypes";
export const dieTypesAtom = RlOneClient.query("listDieTypes", undefined, {
  reactivityKeys: [dieTypesKey],
});
export const saveDieTypeAtom = RlOneClient.mutation("saveDieType");
export const setDieTypeRetiredAtom = RlOneClient.mutation("setDieTypeRetired");
export const reorderDieTypesAtom = RlOneClient.mutation("reorderDieTypes");
