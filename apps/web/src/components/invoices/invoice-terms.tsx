import type { InvoiceSummary } from "@rl-one/domain";
import { CustomerLink } from "@/components/links";

/*
 * Invoices whose customer has no payment terms (`InvoiceSummary.noTerms`): they print no terms and
 * no due date. It only warns, since terms are for accounts to agree with the customer.
 */

const NOTE = "bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm";

/** On an invoice not posted yet: what it prints without, and where to put it right. */
export function InvoiceTermsNote({ invoice }: { readonly invoice: InvoiceSummary }) {
  if (!invoice.noTerms || (invoice.status !== "pending" && invoice.status !== "issued"))
    return null;
  return (
    <p role="note" className={NOTE}>
      <CustomerLink code={invoice.customerCode}>{invoice.customerName}</CustomerLink> has no payment
      terms, so this invoice prints no terms and no due date. Add them with Edit on the customer
      {invoice.status === "issued" &&
        ", then amend this invoice and tick to take the customer's details again"}
      .
    </p>
  );
}

/** On the Issue dialog: which of the batch print without terms. */
export function BatchTermsWarning({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const bare = rows.filter((r) => r.noTerms);
  if (bare.length === 0) return null;
  const customers = [...new Set(bare.map((r) => r.customerName))];
  return (
    <p role="note" className={NOTE}>
      No payment terms are set for {customers.slice(0, 5).join(", ")}
      {customers.length > 5 && ` and ${customers.length - 5} more customers`}, so{" "}
      {rows.length === 1 ? "it prints" : `${bare.length} of these print`} no terms and no due date.
      Add them on the customer first, or issue without.
    </p>
  );
}
