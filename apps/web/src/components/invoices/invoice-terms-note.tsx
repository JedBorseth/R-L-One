import type { InvoiceDetail, InvoiceSummary } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { ReportWarning } from "@/components/report/valuation-notes";
import { fullStop } from "@/lib/sentence";

/** Which of the invoices will print no payment terms and no due date: their customers have none. */
export function TermsMissing({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const missing = rows.filter((r) => r.termsMissing);
  const customers = [...new Map(missing.map((r) => [r.customerCode, r.customerName]))];
  if (customers.length === 0) return null;
  return (
    <ReportWarning>
      No payment terms, so {rows.length === 1 ? "this prints" : "their invoices print"} no terms and
      no due date. Set them on{" "}
      {customers.slice(0, 3).map(([code, name], i) => (
        <span key={code}>
          {i > 0 && ", "}
          <Link
            to="/customers/$code"
            params={{ code }}
            search={{ tab: "details" }}
            className="font-medium underline underline-offset-2"
          >
            {name}
          </Link>
        </span>
      ))}
      {customers.length > 3
        ? ` and ${customers.length - 3} more.`
        : fullStop(customers.at(-1)?.[1])}
    </ReportWarning>
  );
}

/** On an invoice still to issue: it will print no due date, for want of terms that name one. */
export function InvoiceTermsNote({ invoice }: { readonly invoice: InvoiceDetail }) {
  if (invoice.termsMissing) return <TermsMissing rows={[invoice]} />;
  if (invoice.status !== "pending" || invoice.type === "credit_note" || invoice.dueOn !== null) {
    return null;
  }
  return (
    <ReportWarning>
      The terms, {invoice.paymentTerms}, name no number of days, so this prints no due date.
    </ReportWarning>
  );
}
