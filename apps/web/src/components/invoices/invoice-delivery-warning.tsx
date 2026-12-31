import { type InvoiceSummary, invoiceDeliveryWarning } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { CustomerReturnLink, DespatchLink } from "@/components/links";

/**
 * Warns that the goods an invoice bills did not all arrive in order (docs/transport.md,
 * "Deliveries with a problem"), came back, or are billed a second time, until a credit note or a
 * decision deals with it. It never stops the invoice being issued or posted.
 */

function DeliveryNote({ children }: { readonly children: ReactNode }) {
  return (
    <div
      role="note"
      aria-label="Delivery warning"
      className="bg-warning-soft text-warning-ink flex gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="grid min-w-0 gap-1">{children}</div>
    </div>
  );
}

type ReturnToCredit = InvoiceSummary["returnsToCredit"][number];

function ReturnLinks({ returns }: { readonly returns: ReadonlyArray<ReturnToCredit> }) {
  return (
    <>
      {returns.length === 1 ? "return" : "returns"}{" "}
      {returns.map((r, i) => (
        <Fragment key={r.returnNo}>
          {i > 0 && ", "}
          <CustomerReturnLink returnNo={r.returnNo} />
        </Fragment>
      ))}
    </>
  );
}

export function InvoiceDeliveryWarning({ invoice }: { readonly invoice: InvoiceSummary }) {
  const warning = invoiceDeliveryWarning(invoice);
  const problem = invoice.deliveryProblem;
  const back = invoice.returnsToCredit.filter((r) => !r.billedAgain);
  const again = invoice.returnsToCredit.filter((r) => r.billedAgain);
  if (warning === null && back.length === 0 && again.length === 0) return null;
  return (
    <DeliveryNote>
      {warning !== null && (
        <p>
          {warning}.{" "}
          {back.length === 0 && problem !== null && (
            <>
              {problem.goesAgain
                ? "The customer hasn't had these goods yet."
                : "Nothing has been returned or credited yet."}{" "}
              Open{" "}
              <DespatchLink despatchNo={problem.despatchNo}>BOL {problem.despatchNo}</DespatchLink>{" "}
              to deal with it.
            </>
          )}
        </p>
      )}
      {back.length > 0 && (
        <p>
          Goods this invoice bills came back on <ReturnLinks returns={back} />, not credited yet.
        </p>
      )}
      {again.length > 0 && (
        <p>
          It bills goods a second time: they were shipped and billed before, came back on{" "}
          <ReturnLinks returns={again} /> and shipped again, and the first bill is not credited yet.
        </p>
      )}
    </DeliveryNote>
  );
}

/** On the Issue and Post dialogs: which of the invoices bill goods that need a second look. */
export function BatchDeliveryWarning({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const [only] = rows;
  if (rows.length === 1 && only) return <InvoiceDeliveryWarning invoice={only} />;
  const returned = rows.filter((r) => r.returnsToCredit.length > 0);
  const problems = rows.filter((r) => r.deliveryProblem !== null && !returned.includes(r));
  if (problems.length === 0 && returned.length === 0) return null;
  return (
    <DeliveryNote>
      {problems.length > 0 && (
        <>
          <p>
            {problems.length === 1 ? "One bills" : `${problems.length} bill`} a delivery that went
            wrong, with nothing returned or credited yet:
          </p>
          <ul className="list-disc pl-4">
            {problems.map((r) => (
              <li key={r.invoiceNo}>
                <strong className="font-semibold">{r.invoiceNo}</strong>:{" "}
                {invoiceDeliveryWarning(r)}
              </li>
            ))}
          </ul>
        </>
      )}
      {returned.length > 0 && (
        <p>
          {returned.length === 1 ? "One bills" : `${returned.length} bill`} goods that came back or
          shipped a second time, with the return not credited yet:{" "}
          <InvoiceNumbers rows={returned} />.
        </p>
      )}
    </DeliveryNote>
  );
}

const InvoiceNumbers = ({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) => (
  <strong className="font-semibold">{rows.map((r) => r.invoiceNo).join(", ")}</strong>
);
