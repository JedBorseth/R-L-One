import type { ProofOfDeliveryFile } from "@rl-one/domain";
import { pdfMaker } from "@/components/pdf/kit/maker";
import type { InvoicePdfInput } from "./invoice-pdf-file";

/** What the print page prints: the invoices, and the signed BOLs to go after theirs, by BOL no. */
export interface InvoicePrintInput extends InvoicePdfInput {
  readonly proofs: ReadonlyMap<number, ProofOfDeliveryFile>;
}

export const makeInvoicePdf = pdfMaker(
  () => import("./render-invoice-pdf").then((m) => m.invoicePrintFile),
  "There is no invoice to print",
);
