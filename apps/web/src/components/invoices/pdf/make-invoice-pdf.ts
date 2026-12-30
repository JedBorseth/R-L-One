import type { ProofOfDeliveryFile } from "@rl-one/domain";
import type { MadePdf } from "@/components/pdf/document-view";
import type { InvoicePdfInput } from "./invoice-pdf-file";

/** What the print page prints: the invoices, and the signed BOLs to go after theirs, by BOL no. */
export interface InvoicePrintInput extends InvoicePdfInput {
  readonly proofs: ReadonlyMap<number, ProofOfDeliveryFile>;
}

/**
 * The invoice PDF from a page (`usePdf(input, makeInvoicePdf)`). This module stays light:
 * react-pdf, the fonts and pdf-lib load only when a PDF is made (render-invoice-pdf.ts,
 * `import()`ed here).
 */
export const makeInvoicePdf = async ({ proofs, ...input }: InvoicePrintInput): Promise<MadePdf> => {
  const { renderInvoicePdf, renderInvoicesWithProofs } = await import("./render-invoice-pdf");
  return proofs.size === 0 ? renderInvoicePdf(input) : renderInvoicesWithProofs(input, proofs);
};
