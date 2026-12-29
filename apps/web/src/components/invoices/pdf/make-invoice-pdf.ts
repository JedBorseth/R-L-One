import type { MadePdf } from "@/components/pdf/document-view";
import type { InvoicePdfInput } from "./invoice-pdf-file";

/**
 * The invoice PDF from a page (`usePdf(input, makeInvoicePdf)`). This module stays light:
 * react-pdf and the fonts load only when a PDF is made (render-invoice-pdf.ts, `import()`ed
 * here).
 */
export const makeInvoicePdf = async (input: InvoicePdfInput): Promise<MadePdf> => {
  const { renderInvoicePdf } = await import("./render-invoice-pdf");
  return renderInvoicePdf(input);
};
