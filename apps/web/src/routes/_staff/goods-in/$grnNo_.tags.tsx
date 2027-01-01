import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { BackToReceipt, ReceiptTagsPrint } from "@/components/purchasing/receipt-tags";
import { recordNo } from "@/lib/record-no";

/** The load tags of a goods receipt's pallets, one to a letter page, outside its page's layout. */
export const Route = createFileRoute("/_staff/goods-in/$grnNo_/tags")({
  component: ReceiptTagsPage,
});

function ReceiptTagsPage() {
  const { grnNo } = Route.useParams();
  const no = recordNo(grnNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Load tags" back={<BackToReceipt grnNo={null} />}>
        <PrintNotice
          title="Can't print"
          reasons={[`"${grnNo}" is not a goods received note number.`]}
        />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell
          title={`Load tags for goods received note ${no}`}
          back={<BackToReceipt grnNo={no} />}
        >
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <ReceiptTagsPrint grnNo={no} />
    </ClientOnly>
  );
}
