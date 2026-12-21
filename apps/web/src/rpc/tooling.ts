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
