import { useAtomSet } from "@effect/atom-react";
import type { InvoiceSummary } from "@rl-one/domain";
import { HandCoinsIcon, TriangleAlertIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { ClearHoldButton, PriceHoldDialog, PriceHoldNotice } from "@/components/app/price-hold";
import { OrderLink } from "@/components/links";
import { useAccess } from "@/lib/access";
import { dateTime } from "@/lib/format";
import { invoiceKey, invoicesKey, setInvoicePriceHoldMutation } from "@/rpc/invoices";

/**
 * What stops an invoice being issued: a price dispute, its own or its order's, and a PO its
 * customer asks for that it has not got (which a reason gets past).
 */

export const isHeld = (invoice: InvoiceSummary) =>
  invoice.status === "pending" && (invoice.priceHold !== null || invoice.heldOrderNos.length > 0);

/** Whether the invoice can be put on hold: one not issued, that isn't held already. */
export const canHold = (invoice: InvoiceSummary) =>
  invoice.status === "pending" && invoice.type !== "credit_note" && invoice.priceHold === null;

const useSetHold = (invoiceNo: number) => {
  const set = useAtomSet(setInvoicePriceHoldMutation, { mode: "promiseExit" });
  return (reason: string | null) =>
    set({
      payload: { invoiceNo, reason },
      reactivityKeys: [invoicesKey, invoiceKey(invoiceNo)],
    });
};

export function InvoiceHoldDialog({
  invoiceNo,
  open,
  onOpenChange,
}: {
  readonly invoiceNo: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const setHold = useSetHold(invoiceNo);
  return (
    <PriceHoldDialog
      title={`Hold invoice ${invoiceNo} for a price dispute`}
      open={open}
      onOpenChange={onOpenChange}
      hold={setHold}
    >
      It can't be issued until the hold is cleared. It can still be edited, to correct the price.
    </PriceHoldDialog>
  );
}

function Note({ icon, children }: { readonly icon?: ReactNode; readonly children: ReactNode }) {
  return (
    <div
      role="note"
      className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-lg px-3 py-2.5 text-sm"
    >
      {icon ?? <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <p>{children}</p>
    </div>
  );
}

/** On an invoice: what stops it being issued, or why it went out without a PO. */
export function InvoiceChecks({ invoice }: { readonly invoice: InvoiceSummary }) {
  const { canCall } = useAccess();
  const setHold = useSetHold(invoice.invoiceNo);
  const { priceHold, heldOrderNos, poMissing, poWaived } = invoice;
  return (
    <>
      {priceHold !== null && (
        <PriceHoldNotice
          hold={priceHold}
          action={canCall("setInvoicePriceHold") && <ClearHoldButton clear={() => setHold(null)} />}
        >
          It can't be issued until the hold is cleared.
        </PriceHoldNotice>
      )}
      {heldOrderNos.length > 0 && (
        <Note icon={<HandCoinsIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}>
          Order{" "}
          {heldOrderNos.map((orderNo, i) => (
            <Fragment key={orderNo}>
              {i > 0 && ", "}
              <OrderLink orderNo={orderNo} />
            </Fragment>
          ))}{" "}
          is on hold for a price dispute. This invoice can't be issued until that hold is cleared on
          the order.
        </Note>
      )}
      {poMissing && (
        <Note>
          {invoice.customerName} asks for a PO number on every order, and this invoice has goods
          without one. Add it with Edit, or give a reason when you issue it.
        </Note>
      )}
      {poWaived !== null && (
        <p className="text-muted-foreground text-sm">
          Issued without the customer's PO by {poWaived.waivedBy ?? "someone"} on{" "}
          {dateTime(poWaived.waivedAt)}: {poWaived.reason}
        </p>
      )}
    </>
  );
}
