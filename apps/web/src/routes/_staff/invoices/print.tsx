import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import {
  BackToInvoices,
  InvoicesPrint,
  parseInvoiceNos,
} from "@/components/invoices/invoice-print";
import { DocumentSkeleton, PrintShell } from "@/components/print/print-page";

/**
 * Several invoices and credit notes in one print run (`?nos=500001,500002`), one a page: a
 * batch to post, or reprints.
 */
interface InvoicesPrintSearch {
  readonly nos?: string;
}

export const Route = createFileRoute("/_staff/invoices/print")({
  validateSearch: (search: Record<string, unknown>): InvoicesPrintSearch =>
    search.nos === undefined ? {} : { nos: String(search.nos) },
  component: InvoicesPrintPage,
});

function InvoicesPrintPage() {
  const { nos } = Route.useSearch();
  const invoiceNos = parseInvoiceNos(nos);
  return (
    <ClientOnly
      fallback={
        <PrintShell title="Invoices" back={<BackToInvoices invoiceNo={null} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <InvoicesPrint invoiceNos={invoiceNos} />
    </ClientOnly>
  );
}
