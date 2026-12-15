import { useAtomValue } from "@effect/atom-react";
import type { Supplier, SupplierAddress } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, MailCheckIcon } from "lucide-react";
import { useState } from "react";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { MarkSentDialog } from "@/components/purchasing/po-actions";
import { PurchaseOrderDocument } from "@/components/purchasing/po-document";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { companySettingsAtom } from "@/rpc/invoices";
import { purchaseOrderAtom } from "@/rpc/purchasing";
import { supplierAddressesAtom, supplierAtom } from "@/rpc/suppliers";

/**
 * A purchase order ready to print or save as PDF for the supplier, outside the PO page's
 * layout. Printing records nothing; "Mark as sent" records how it went (like a quote's send).
 */
export const Route = createFileRoute("/_staff/purchasing/$poNo_/print")({
  component: PurchaseOrderPrintPage,
});

function BackToPo({ poNo }: { readonly poNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  return poNo === null ? (
    <Link to="/purchasing" className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Purchase orders
    </Link>
  ) : (
    <Link to="/purchasing/$poNo" params={{ poNo: String(poNo) }} className={className}>
      <ArrowLeftIcon className="size-3.5" />
      PO {poNo}
    </Link>
  );
}

function PurchaseOrderPrintPage() {
  const { poNo } = Route.useParams();
  const no = Number(poNo);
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
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const { canCall } = useAccess();
  const [marking, setMarking] = useState(false);
  const title = `Purchase order ${poNo}`;
  const back = <BackToPo poNo={poNo} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`PO ${poNo} was not found.`]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const order = result.value;
  if (order.status === "cancelled") {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`PO ${poNo} is cancelled.`]} />
      </PrintShell>
    );
  }
  const canMarkSent = canCall("recordPurchaseOrderSent");
  return (
    <PrintShell
      title={title}
      back={back}
      actions={
        <>
          {canMarkSent && (
            <Button variant="outline" onClick={() => setMarking(true)}>
              <MailCheckIcon />
              {order.sends.length > 0 ? "Mark as sent again" : "Mark as sent"}
            </Button>
          )}
          <PrintButton />
        </>
      }
    >
      <SupplierDetails supplierCode={order.supplierCode}>
        {(supplier, addresses) => (
          <PurchaseOrderDocument
            order={order}
            supplier={supplier}
            addresses={addresses}
            company={company}
          />
        )}
      </SupplierDetails>
      {canMarkSent && <MarkSentDialog order={order} open={marking} onOpenChange={setMarking} />}
    </PrintShell>
  );
}

/** The supplier and its order addresses; the document prints without them if they fail. */
function SupplierDetails({
  supplierCode,
  children,
}: {
  readonly supplierCode: string;
  readonly children: (
    supplier: Supplier | null,
    addresses: ReadonlyArray<SupplierAddress>,
  ) => React.ReactNode;
}) {
  const supplier = useAtomValue(supplierAtom(supplierCode));
  const addresses = useAtomValue(supplierAddressesAtom(supplierCode));
  if (AsyncResult.isInitial(supplier) || AsyncResult.isInitial(addresses)) {
    return <DocumentSkeleton />;
  }
  return children(
    AsyncResult.getOrElse(supplier, () => null),
    AsyncResult.getOrElse(addresses, () => [] as ReadonlyArray<SupplierAddress>),
  );
}
