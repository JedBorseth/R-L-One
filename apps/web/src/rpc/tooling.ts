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
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Dies and printing plates. Every query and mutation passes `toolingKey`. */
export const toolingKey = "tooling";

export const toolingListAtom = (query: ListToolingQuery) =>
  queriesOf(toolingKey, purchasingKey)("listTooling", query);

export const createToolingAtom = RlOneClient.mutation("createTooling");
export const updateToolingAtom = RlOneClient.mutation("updateTooling");
export const retireToolingAtom = RlOneClient.mutation("retireTooling");

/** New dies and plates won quotes need. Raising or cancelling the PO moves them. */
export const toolingNeedsAtom = (query: ListToolingNeedsQuery) =>
  queriesOf(toolingKey, purchasingKey)("listToolingNeeds", query);

export const dismissToolingNeedAtom = RlOneClient.mutation("dismissToolingNeed");
export const restoreToolingNeedAtom = RlOneClient.mutation("restoreToolingNeed");

/**
 * Dies and plates needing repair. Receiving a repair or replacement PO line clears a flag, and a
 * new order or job can make a flagged die needed, so these follow all three.
 */
export const flagToolingRepairAtom = RlOneClient.mutation("flagToolingRepair");
export const markToolingRepairedAtom = RlOneClient.mutation("markToolingRepaired");
export const toolingRepairsAtom = (query: ListToolingRepairsQuery) =>
  queriesOf(toolingKey, purchasingKey, salesOrdersKey, productionKey)("listToolingRepairs", query);

export const toolingGapsAtom = (kind: ToolingKind) =>
  queriesOf(toolingKey, specsKey)("listToolingGaps", { kind });

/** How long an unused die or plate is kept (Setup > Die types): what the disposal list holds. */
export const toolingSettingsKey = "toolingSettings";
export const toolingSettingsAtom = queriesOf(toolingSettingsKey)("getToolingSettings");
export const setToolingSettingsAtom = RlOneClient.mutation("setToolingSettings");

export const linkToolingSpecAtom = RlOneClient.mutation("linkToolingSpec");

/** Die types (Setup > Die types). Retired ones show only on the dies that have them. */
export const dieTypesKey = "dieTypes";
export const dieTypesAtom = queriesOf(dieTypesKey)("listDieTypes");
export const saveDieTypeAtom = RlOneClient.mutation("saveDieType");
export const setDieTypeRetiredAtom = RlOneClient.mutation("setDieTypeRetired");
export const reorderDieTypesAtom = RlOneClient.mutation("reorderDieTypes");
