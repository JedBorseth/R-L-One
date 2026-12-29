import { renderPdf } from "@/components/pdf/kit/layout";
import { PurchaseOrderPdf } from "./po-pdf";
import { type PoPdfInput, poPdfTitle } from "./po-pdf-data";
import { fitPurchaseOrders, type PoFit } from "./po-pdf-fit";

/**
 * The purchase orders in `inputs` as one PDF: every order set by the page rule
 * (po-pdf-fit.tsx), each starting a new page. The fonts must be registered first. Null when
 * there is nothing to print.
 */
export const purchaseOrdersPdfFile = async (
  inputs: ReadonlyArray<PoPdfInput>,
  /** The PDF's title (what a viewer shows); `poPdfTitle` when left out. */
  title?: string,
): Promise<{
  readonly blob: Blob;
  readonly pageCount: number;
  readonly fits: ReadonlyArray<PoFit>;
} | null> => {
  if (inputs.length === 0) return null;
  const orders = await fitPurchaseOrders(inputs);
  const { blob, pages } = await renderPdf((onLayout) => (
    <PurchaseOrderPdf orders={orders} title={title ?? poPdfTitle(inputs)} onLayout={onLayout} />
  ));
  return { blob, pageCount: pages.length, fits: orders.map((o) => o.fit) };
};
