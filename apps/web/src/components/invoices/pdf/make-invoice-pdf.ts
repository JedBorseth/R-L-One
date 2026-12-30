import type { ProofOfDeliveryFile } from "@rl-one/domain";
import type { MadePdf } from "@/components/pdf/document-view";
import type { InvoicePdfInput } from "./invoice-pdf-file";

/** What the print page prints: the invoices, and for one alone the signed BOL to go after it. */
export interface InvoicePrintInput extends InvoicePdfInput {
  readonly proof: ProofOfDeliveryFile | null;
}

/**
 * The invoice PDF from a page (`usePdf(input, makeInvoicePdf)`). This module stays light:
 * react-pdf, the fonts and pdf-lib load only when a PDF is made (render-invoice-pdf.ts,
 * `import()`ed here).
 */
export const makeInvoicePdf = async ({ proof, ...input }: InvoicePrintInput): Promise<MadePdf> => {
  const { renderInvoicePdf, renderInvoiceWithProof } = await import("./render-invoice-pdf");
  return proof === null ? renderInvoicePdf(input) : renderInvoiceWithProof(input, proof);
};
