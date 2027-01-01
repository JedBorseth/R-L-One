import { type InvoiceSummary, invoiceTaxWarning, provinceLabel } from "@rl-one/domain";
import { invoiceProblemText, invoiceTaxText, TaxNote } from "@/components/customers/tax-warning";

/** What to check about a pending invoice's tax before it is issued; null when nothing. */
const taxToCheck = ({ taxCheck, taxProblem }: InvoiceSummary): string | null => {
  const warning = invoiceTaxWarning(taxCheck);
  if (taxCheck !== null && warning !== null) return invoiceTaxText(taxCheck, warning);
  return taxProblem === null ? null : invoiceProblemText(taxProblem);
};

/**
 * On a pending invoice: its goods went to another province but are taxed at the customer's code,
 * or its tax code has no rate or does not fit the province or country it is charged in.
 */
export function InvoiceTaxWarning({ invoice }: { readonly invoice: InvoiceSummary }) {
  const text = taxToCheck(invoice);
  return text === null ? null : (
    <TaxNote>
      <p>{text}</p>
    </TaxNote>
  );
}

/** On the Issue dialog: which of the invoices about to be issued need their tax looked at. */
export function BatchTaxWarning({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const [only] = rows;
  if (rows.length === 1 && only) return <InvoiceTaxWarning invoice={only} />;
  const warned = rows.filter((r) => taxToCheck(r) !== null);
  if (warned.length === 0) return null;
  // PST the delivery province adds is right unless the customer is exempt: that is the question.
  const pst = warned.filter((r) => invoiceTaxWarning(r.taxCheck) === "pst_added");
  const other = warned.filter((r) => !pst.includes(r));
  return (
    <TaxNote>
      {pst.map((r) => (
        <p key={r.invoiceNo}>
          PST was added to <strong className="font-semibold">{r.invoiceNo}</strong> because its
          goods went to {r.taxCheck ? provinceLabel(r.taxCheck.address) : "another province"}. Is{" "}
          {r.customerName} PST exempt? If so, open it and change the tax code before issuing.
        </p>
      ))}
      {other.length > 0 && <OtherTaxToCheck rows={other} />}
    </TaxNote>
  );
}

function OtherTaxToCheck({ rows: warned }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  return (
    <p>
      The tax code on {warned.length === 1 ? "one of these" : `${warned.length} of these`} may be
      wrong for where the goods went:{" "}
      <strong className="font-semibold">{warned.map((r) => r.invoiceNo).join(", ")}</strong>. Open{" "}
      {warned.length === 1 ? "it" : "them"} and check the tax before issuing.
    </p>
  );
}
