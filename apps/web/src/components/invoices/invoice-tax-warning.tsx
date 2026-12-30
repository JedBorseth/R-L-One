import { type InvoiceSummary, invoiceTaxWarning } from "@rl-one/domain";
import { invoiceTaxText, TaxNote } from "@/components/customers/tax-warning";

/** On a pending invoice: its goods went to another province, but are taxed at the customer's code. */
export function InvoiceTaxWarning({ invoice }: { readonly invoice: InvoiceSummary }) {
  const { taxCheck } = invoice;
  const warning = invoiceTaxWarning(taxCheck);
  if (taxCheck === null || warning === null) return null;
  return (
    <TaxNote>
      <p>{invoiceTaxText(taxCheck, warning)}</p>
    </TaxNote>
  );
}

/** On the Issue dialog: which of the invoices about to be issued need their tax looked at. */
export function BatchTaxWarning({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const [only] = rows;
  if (rows.length === 1 && only) return <InvoiceTaxWarning invoice={only} />;
  const warned = rows.filter((r) => invoiceTaxWarning(r.taxCheck) !== null);
  if (warned.length === 0) return null;
  return (
    <TaxNote>
      <p>
        {warned.length === 1 ? "One went" : `${warned.length} went`} to another province but{" "}
        {warned.length === 1 ? "is" : "are"} taxed at the customer's code:{" "}
        <strong className="font-semibold">{warned.map((r) => r.invoiceNo).join(", ")}</strong>. Open{" "}
        {warned.length === 1 ? "it" : "them"} and check the tax before issuing.
      </p>
    </TaxNote>
  );
}
