import type { InvoiceSummary } from "@rl-one/domain";
import { DespatchLink } from "@/components/links";

/*
 * Customers who want the signed BOL with each invoice (`Customer.signedBolRequired`): the
 * server refuses to issue a shipment's invoice until the BOL has its proof of delivery.
 */

const NOTE = "bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm";

/** The invoice can't be issued yet: its customer wants the signed BOL, which isn't in. */
export const waitsForSignedBol = (invoice: InvoiceSummary) => invoice.signedBol === "required";

/** On a pending invoice that waits: why, with the BOL to upload the proof of delivery on. */
export function SignedBolNote({ invoice }: { readonly invoice: InvoiceSummary }) {
  if (!waitsForSignedBol(invoice) || invoice.despatchNo === null) return null;
  return (
    <p className={NOTE}>
      This customer wants the signed BOL with the invoice, so it can't be issued yet. Upload the
      proof of delivery on BOL <DespatchLink despatchNo={invoice.despatchNo} />.
    </p>
  );
}

/** On the Issue dialog: the selected invoices left out of the batch because they wait. */
export function LeftOutForSignedBol({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  if (rows.length === 0) return null;
  return (
    <p className={NOTE}>
      Left out, waiting for the signed BOL:{" "}
      <strong className="font-semibold">{rows.map((r) => r.invoiceNo).join(", ")}</strong>.
    </p>
  );
}
