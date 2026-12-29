import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import type { PoPdfInput } from "./po-pdf-data";
import { purchaseOrdersPdfFile } from "./po-pdf-file";

/**
 * The browser's way in to the purchase order PDF, loaded only when a page asks for one
 * (use-po-pdf.ts `import()`s it), so react-pdf stays out of every other page.
 */
export const renderPurchaseOrdersPdf = async (inputs: ReadonlyArray<PoPdfInput>) => {
  registerBrowserPdfFonts();
  return purchaseOrdersPdfFile(inputs);
};
