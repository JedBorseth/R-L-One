import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { BackToInvoices, InvoicesPrint } from "@/components/invoices/invoice-print";
import { CustomerCopyOnly } from "@/components/print/customer-copy";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { recordNo } from "@/lib/record-no";
import { onlyParams } from "@/lib/search-params";

/** One invoice or credit note, ready to print, outside the invoice page's layout. */
/** `?copy=1` marks it "Copy", for a reprint; `?signedBol=1` puts the signed BOL after it. */
interface InvoicePrintSearch {
  readonly copy?: boolean;
  readonly signedBol?: boolean;
}

const ticked = (value: unknown) => value === true || value === "1" || value === 1;

export const Route = createFileRoute("/_staff/invoices/$invoiceNo_/print")({
  validateSearch: onlyParams(
    (search: Record<string, unknown>): InvoicePrintSearch => ({
      ...(ticked(search.copy) ? { copy: true } : {}),
      ...(ticked(search.signedBol) ? { signedBol: true } : {}),
    }),
  ),
  component: InvoicePrintPage,
});

function InvoicePrintPage() {
  const { invoiceNo } = Route.useParams();
  const { copy = false, signedBol = false } = Route.useSearch();
  const navigate = Route.useNavigate();
  const show = (next: { readonly copy: boolean; readonly signedBol: boolean }) =>
    navigate({
      search: {
        ...(next.copy ? { copy: true } : {}),
        ...(next.signedBol ? { signedBol: true } : {}),
      },
      replace: true,
    });
  const no = recordNo(invoiceNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Invoice" back={<BackToInvoices invoiceNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${invoiceNo}" is not an invoice number.`]} />
      </PrintShell>
    );
  }
  return (
    <CustomerCopyOnly title={`Invoice ${no}`} back={<BackToInvoices invoiceNo={no} />}>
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
          onCopyChange={(next) => show({ copy: next, signedBol })}
          signedBol={signedBol}
          onSignedBolChange={(next) => show({ copy, signedBol: next })}
        />
      </ClientOnly>
    </CustomerCopyOnly>
  );
}
