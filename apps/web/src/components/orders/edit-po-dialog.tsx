import type { SalesOrder } from "@rl-one/domain";
import { useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/customers/record-dialogs";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import type { OrderDialogProps } from "@/components/orders/parts";
import { DuplicatePoWarning } from "@/components/orders/po-warnings";
import { useSharedEdit } from "@/components/shared-edit";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { useSave } from "@/lib/use-save";
import { invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey, updateSalesOrderAtom } from "@/rpc/orders";

/**
 * Change the customer's PO on an order. The server copies it onto the open lines, so the
 * acknowledgement, job sheets, despatch notes and invoices raised from now on carry it. An
 * invoice raised before the PO came in takes it too when ticked, while it is not issued.
 */
export const EditPoDialog = ({ order, ...dialog }: OrderDialogProps) => (
  <FormDialog
    {...dialog}
    className="sm:max-w-md"
    title={<>Customer PO for order {order.orderNo}</>}
    hint="Their purchase order number. It is copied onto the open lines and printed on the acknowledgement and BOLs, and on invoices raised from now on."
  >
    {(close) => <PoForm order={order} onDone={close} />}
  </FormDialog>
);

function PoForm({ order, onDone }: { readonly order: SalesOrder; readonly onDone: () => void }) {
  const [value, setValue] = useState(order.customerPo);
  const [onInvoices, setOnInvoices] = useState(true);
  const invoices = order.pendingInvoiceNos;
  const edit = useSharedEdit({
    record: order,
    valuesOf: (o) => ({ customerPo: o.customerPo }),
    values: { customerPo: value },
    onValues: (theirs) => theirs.customerPo !== undefined && setValue(theirs.customerPo),
    fields: { customerPo: { name: "Customer PO", show: (po) => po } },
  });

  const update = useSave(updateSalesOrderAtom, [salesOrdersKey, invoicesKey], (exit) => {
    edit.refused();
    const said = (error: { readonly message: string }) => error.message;
    toast.error("Couldn't save the PO", {
      description: describeExit(exit, {
        InvalidState: said,
        ValidationFailed: said,
        NotFound: () => "The order no longer exists.",
      }),
    });
    return null;
  });

  const save = async () => {
    const customerPo = value.trim();
    const updatePendingInvoices = invoices.length > 0 && onInvoices;
    if (customerPo === order.customerPo && !(updatePendingInvoices && customerPo !== "")) {
      onDone();
      return;
    }
    const saved = await update.run({
      orderNo: order.orderNo,
      customerPo,
      ...(updatePendingInvoices ? { updatePendingInvoices } : {}),
      opened: edit.changes((v) => ({ customerPo: v.customerPo.trim() })).opened,
    });
    if (!saved) return;
    toast.success(customerPo ? `PO ${customerPo} saved` : "Customer PO cleared");
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(save)}>
      <Labelled id="order-customer-po" label="Customer PO">
        <Input
          id="order-customer-po"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoFocus
          placeholder="From their order"
          maxLength={60}
        />
        <DuplicatePoWarning
          customerCode={order.customerCode}
          customerPo={value}
          exceptOrderNo={order.orderNo}
        />
      </Labelled>
      {invoices.length > 0 && (
        <div className="grid gap-1.5">
          <div className="flex items-start gap-2.5">
            <Checkbox
              id="order-po-invoices"
              className="mt-0.5"
              checked={onInvoices}
              onCheckedChange={(checked) => setOnInvoices(checked === true)}
            />
            <Label htmlFor="order-po-invoices" className="font-normal">
              Also put it on {invoices.length === 1 ? "invoice" : "invoices"} {invoices.join(", ")},
              not issued yet
            </Label>
          </div>
          <p className="text-muted-foreground pl-6.5 text-xs">
            Where it has no PO or this order's old one. Another PO on it is left alone.
          </p>
        </div>
      )}
      {edit.notice}
      <DialogButtons
        onCancel={onDone}
        locked={update.busy}
        save={update.busy ? "Saving…" : "Save PO"}
        disabled={update.busy}
      />
    </form>
  );
}
