import type {
  ListToolingNeedsQuery,
  ListToolingQuery,
  ListToolingRepairsQuery,
  ToolingKind,
} from "@rl-one/domain";
import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { specsKey } from "@/rpc/specs";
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

/**
 * Dies and plates needing repair (Trello card 105): flag one, mark it repaired, and the ones
 * open orders and jobs need. Receiving a repair or replacement PO line clears a flag, so the
 * list refreshes with purchasing too; a new order or job can make a flagged die needed, so with
 * orders and production as well.
 */
export const flagToolingRepairAtom = RlOneClient.mutation("flagToolingRepair");
export const markToolingRepairedAtom = RlOneClient.mutation("markToolingRepaired");
export const toolingRepairsAtom = (query: ListToolingRepairsQuery) =>
  RlOneClient.query("listToolingRepairs", query, {
    reactivityKeys: [toolingKey, purchasingKey, salesOrdersKey, productionKey],
  });

/** Die or plate numbers items name that the register doesn't have. */
export const toolingGapsAtom = (kind: ToolingKind) =>
  RlOneClient.query("listToolingGaps", { kind }, { reactivityKeys: [toolingKey, specsKey] });

/** How long an unused die or plate is kept (Setup > Die types): what the disposal list holds. */
export const toolingSettingsKey = "toolingSettings";
export const toolingSettingsAtom = RlOneClient.query("getToolingSettings", undefined, {
  reactivityKeys: [toolingSettingsKey],
});
export const setToolingSettingsAtom = RlOneClient.mutation("setToolingSettings");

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
