import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { BackToInvoices, InvoicesPrint } from "@/components/invoices/invoice-print";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";

/** One invoice or credit note, ready to print, outside the invoice page's layout. */
export const Route = createFileRoute("/_staff/invoices/$invoiceNo_/print")({
  component: InvoicePrintPage,
});

function InvoicePrintPage() {
  const { invoiceNo } = Route.useParams();
  const no = Number(invoiceNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Invoice" back={<BackToInvoices invoiceNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${invoiceNo}" is not an invoice number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Invoice ${no}`} back={<BackToInvoices invoiceNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <InvoicesPrint invoiceNos={[no]} />
    </ClientOnly>
  );
}
