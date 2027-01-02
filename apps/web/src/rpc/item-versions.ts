import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { specsKey } from "@/rpc/specs";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** An order line and its job switched to a newer version of their item (Trello card 60). */

/** What changing a line's item would do, and the prices and costs either side. */
export const orderLineItemChangePreviewQuery = (
  lineId: number,
  specNo: string,
  versionNo: number,
) =>
  queriesOf(
    salesOrdersKey,
    productionKey,
    specsKey,
  )("previewOrderLineItemChange", { lineId, specNo, versionNo });

/** Open lines on an older version of their item than its latest approved or live one. */
export const outdatedOrderLinesQuery = (
  filter: { readonly orderNo: number } | { readonly woNo: number } | { readonly specNo: string },
) => queriesOf(salesOrdersKey, productionKey, specsKey)("listOutdatedOrderLines", filter);

/** Approves or rejects a new item's price awaiting approval. */
export const decideOrderLinePriceChangeAtom = RlOneClient.mutation("decideOrderLinePriceChange");
