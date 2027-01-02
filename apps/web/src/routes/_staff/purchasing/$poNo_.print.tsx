import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrder } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MailCheckIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useMadePdf, usePdfViewer } from "@/components/pdf/kit/pdf-frame";
import { BackLink } from "@/components/print/back-link";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { EmailPosButton } from "@/components/purchasing/email-po";
import { UnpricedLines } from "@/components/purchasing/no-price-notice";
import { makePurchaseOrdersPdf, usePoPdfInputs } from "@/components/purchasing/pdf/use-po-pdf";

import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { purchaseOrderAtom } from "@/rpc/purchasing";

const MarkSentDialog = openedLater(() =>
  import("@/components/purchasing/po-actions").then((m) => m.MarkSentDialog),
);

/**
 * A purchase order as the supplier gets it: a PDF made in the browser
 * (components/purchasing/pdf/), shown in the browser's viewer, to print or download and send.
 * Printing records nothing; "Email supplier" sends it from orders@ and "Mark as sent" records how it went (like a quote's send).
 */
export const Route = createFileRoute("/_staff/purchasing/$poNo_/print")({
  component: PurchaseOrderPrintPage,
});

function BackToPo({ poNo }: { readonly poNo: number | null }) {
  return poNo === null ? (
    <BackLink to="/purchasing">Purchase orders</BackLink>
  ) : (
    <BackLink to="/purchasing/$poNo" params={{ poNo: String(poNo) }}>
      PO {poNo}
    </BackLink>
  );
}

function PurchaseOrderPrintPage() {
  const { poNo } = Route.useParams();
  const no = recordNo(poNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Purchase order" back={<BackToPo poNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${poNo}" is not a purchase order number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Purchase order ${no}`} back={<BackToPo poNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <PurchaseOrderPrint poNo={no} />
    </ClientOnly>
  );
}

function PurchaseOrderPrint({ poNo }: { readonly poNo: number }) {
  const result = useAtomValue(purchaseOrderAtom(poNo));
  const title = `Purchase order ${poNo}`;
  const back = <BackToPo poNo={poNo} />;
  const order = AsyncResult.isSuccess(result) ? result.value : null;
  if (order && order.status !== "cancelled") {
    return <OrderPdf order={order} title={title} back={back} />;
  }
  return (
    <PrintShell title={title} back={back}>
      {order || AsyncResult.isFailure(result) ? (
        <PrintNotice
          title="Can't print"
          reasons={[order ? `PO ${poNo} is cancelled.` : `PO ${poNo} was not found.`]}
        />
      ) : (
        <DocumentSkeleton />
      )}
    </PrintShell>
  );
}

function OrderPdf({
  order,
  title,
  back,
}: {
  readonly order: PurchaseOrder;
  readonly title: string;
  readonly back: ReactNode;
}) {
  const { canCall } = useAccess();
  const [marking, setMarking] = useState(false);
  const orders = useMemo(() => [order], [order]);
  const inputs = usePoPdfInputs(orders);
  const pdf = useMadePdf(inputs, makePurchaseOrdersPdf);
  const view = usePdfViewer(pdf, { fileName: title, title: `${title} PDF` });
  const canMarkSent = canCall("recordPurchaseOrderSent");
  return (
    <PrintShell
      title={title}
      fileName={title}
      back={back}
      actions={
        <>
          <EmailPosButton orders={[order]} />
          {canMarkSent && (
            <Button variant="outline" onClick={() => setMarking(true)}>
              <MailCheckIcon />
              {order.sends.length > 0 ? "Mark as sent again" : "Mark as sent"}
            </Button>
          )}
          {view.download}
          {view.print}
        </>
      }
    >
      <UnpricedLines orders={orders} />
      {view.frame}
      {canMarkSent && <MarkSentDialog order={order} open={marking} onOpenChange={setMarking} />}
    </PrintShell>
  );
}
