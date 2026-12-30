import { type InvoiceSummary, invoiceDeliveryWarning } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DespatchLink } from "@/components/links";

/**
 * Warns that the goods an invoice bills did not all arrive in order (docs/transport.md,
 * "Deliveries with a problem"), until a return, a credit note or a decision deals with it. It
 * never stops the invoice being issued or posted.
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

export function InvoiceDeliveryWarning({ invoice }: { readonly invoice: InvoiceSummary }) {
  const warning = invoiceDeliveryWarning(invoice);
  if (warning === null || invoice.deliveryProblem === null) return null;
  return (
    <DeliveryNote>
      <p>
        {warning}. Nothing has been returned or credited yet. Open{" "}
        <DespatchLink despatchNo={invoice.deliveryProblem.despatchNo}>
          BOL {invoice.deliveryProblem.despatchNo}
        </DespatchLink>{" "}
        to deal with it.
      </p>
    </DeliveryNote>
  );
}

/** On the Issue and Post dialogs: which of the invoices bill a delivery with a problem. */
export function BatchDeliveryWarning({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const [only] = rows;
  if (rows.length === 1 && only) return <InvoiceDeliveryWarning invoice={only} />;
  const warned = rows.filter((r) => r.deliveryProblem !== null);
  if (warned.length === 0) return null;
  return (
    <DeliveryNote>
      <p>
        {warned.length === 1 ? "One bills" : `${warned.length} bill`} a delivery that was short,
        damaged, refused or not delivered, with nothing returned or credited yet:{" "}
        <strong className="font-semibold">{warned.map((r) => r.invoiceNo).join(", ")}</strong>.
      </p>
    </DeliveryNote>
  );
}
