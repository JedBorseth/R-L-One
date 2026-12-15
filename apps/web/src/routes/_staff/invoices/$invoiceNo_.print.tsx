import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { BackToInvoices, InvoicesPrint } from "@/components/invoices/invoice-print";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";

/** One invoice or credit note, ready to print, outside the invoice page's layout. */
/** `?copy=1` marks it "Copy", for a reprint. */
interface InvoicePrintSearch {
  readonly copy?: boolean;
}

export const Route = createFileRoute("/_staff/invoices/$invoiceNo_/print")({
  validateSearch: (search: Record<string, unknown>): InvoicePrintSearch =>
    search.copy === true || search.copy === "1" || search.copy === 1 ? { copy: true } : {},
  component: InvoicePrintPage,
});

function InvoicePrintPage() {
  const { invoiceNo } = Route.useParams();
  const { copy = false } = Route.useSearch();
  const navigate = Route.useNavigate();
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
      <InvoicesPrint
        invoiceNos={[no]}
        copy={copy}
        onCopyChange={(next) => navigate({ search: next ? { copy: true } : {}, replace: true })}
      />
    </ClientOnly>
  );
}
