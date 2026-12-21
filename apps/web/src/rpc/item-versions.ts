import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { specsKey } from "@/rpc/specs";
import { RlOneClient } from "@/rpc-client";

/** An order line and its job switched to a newer version of their item (Trello card 60). */

/** What changing a line's item would do, and the prices and costs either side. */
export const orderLineItemChangePreviewQuery = (
  lineId: number,
  specNo: string,
  versionNo: number,
) =>
  RlOneClient.query(
    "previewOrderLineItemChange",
    { lineId, specNo, versionNo },
    { reactivityKeys: [salesOrdersKey, productionKey, specsKey] },
  );

/** Open lines on an older version of their item than its latest approved or live one. */
export const outdatedOrderLinesQuery = (
  filter: { readonly orderNo: number } | { readonly woNo: number } | { readonly specNo: string },
) =>
  RlOneClient.query("listOutdatedOrderLines", filter, {
    reactivityKeys: [salesOrdersKey, productionKey, specsKey],
  });

/** Approves or rejects a new item's price awaiting approval. */
export const decideOrderLinePriceChangeAtom = RlOneClient.mutation("decideOrderLinePriceChange");
