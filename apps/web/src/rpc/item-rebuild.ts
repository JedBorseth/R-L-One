import type { ApplyItemRebuildInput } from "@rl-one/domain";
import { estimatingKey } from "@/rpc/estimating";
import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { quoteKey, quoteKeys, quotesKey } from "@/rpc/quotes";
import { specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/** "Rebuild from quote" (docs/quoting.md, "Rebuild an item from a quote"). */

/**
 * What a rebuild would start from, and one already begun: the version named, else the one orders
 * use.
 */
export const itemRebuildQuery = (specNo: string, versionNo?: number) =>
  RlOneClient.query(
    "getItemRebuild",
    { specNo, ...(versionNo === undefined ? {} : { versionNo }) },
    { reactivityKeys: [specsKey, quotesKey] },
  );

export const startItemRebuildAtom = RlOneClient.mutation("startItemRebuild");

/** Old against new, for the choices made so far. */
export const itemRebuildPreviewQuery = (payload: ApplyItemRebuildInput) =>
  RlOneClient.query("previewItemRebuild", payload, {
    reactivityKeys: [quoteKey(payload.quoteNo), specsKey, estimatingKey],
  });

export const applyItemRebuildAtom = RlOneClient.mutation("applyItemRebuild");
export const applyItemRebuildKeys = (quoteNo: number) => [
  ...quoteKeys(quoteNo),
  specsKey,
  salesOrdersKey,
  productionKey,
  stockKey,
];
