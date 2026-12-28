import type { IsoDate } from "@rl-one/domain";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { toolingKey } from "@/rpc/tooling";
import { RlOneClient } from "@/rpc-client";

/**
 * Ink (docs/ink.md): the inks and their stock, the plate colours linked to them, a job's inks
 * and the inks to order. Every query refetches on `inkKeys`, so a change to an ink, its stock,
 * a PO, a plate or a job's bookings refetches them.
 */
export const inkKey = "ink";

/** What a change to ink, its stock or its orders refetches. */
export const inkKeys = [inkKey, stockKey, purchasingKey, productionKey, toolingKey];

const keys = { reactivityKeys: inkKeys };

export const inksAtom = (includeInactive = false) =>
  RlOneClient.query("listInks", includeInactive ? { includeInactive: true } : {}, keys);
export const plateInksAtom = (toolingId: number) =>
  RlOneClient.query("listPlateInks", { toolingId }, keys);
export const jobInksAtom = (woNo: number, asOf: string) =>
  RlOneClient.query("jobInks", { woNo, asOf: asOf as IsoDate }, keys);
export const inkToOrderAtom = RlOneClient.query("inkToOrder", undefined, keys);

export const upsertInkAtom = RlOneClient.mutation("upsertInk");
export const setPlateInksAtom = RlOneClient.mutation("setPlateInks");
export const raiseInkOrderAtom = RlOneClient.mutation("raiseInkOrder");
export const countInkAtom = RlOneClient.mutation("countInk");
