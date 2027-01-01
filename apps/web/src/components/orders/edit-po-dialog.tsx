import { useAtomSet } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { useState } from "react";
import { toast } from "sonner";
import { DuplicatePoWarning } from "@/components/orders/po-warnings";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeCause } from "@/lib/errors";
import { invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey, updateSalesOrderAtom } from "@/rpc/orders";

/**
 * Change the customer's PO on an order. The server copies it onto the open lines, so the
 * acknowledgement, job sheets, despatch notes and invoices raised from now on carry it. An
 * invoice raised before the PO came in takes it too when ticked, while it is not issued.
 */
export function EditPoDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: SalesOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Customer PO for order {order.orderNo}</DialogTitle>
          <DialogDescription>
            Their purchase order number. It is copied onto the open lines and printed on the
            acknowledgement and BOLs, and on invoices raised from now on.
          </DialogDescription>
        </DialogHeader>
        {open && <PoForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PoForm({ order, onDone }: { readonly order: SalesOrder; readonly onDone: () => void }) {
  const update = useAtomSet(updateSalesOrderAtom, { mode: "promiseExit" });
  const [value, setValue] = useState(order.customerPo);
  const [onInvoices, setOnInvoices] = useState(true);
  const [pending, setPending] = useState(false);
  const invoices = order.pendingInvoiceNos;
  const edit = useSharedEdit({
    record: order,
    valuesOf: (o) => ({ customerPo: o.customerPo }),
    values: { customerPo: value },
    onValues: (theirs) => theirs.customerPo !== undefined && setValue(theirs.customerPo),
    fields: { customerPo: { name: "Customer PO", show: (po) => po } },
  });

  const save = async () => {
    const customerPo = value.trim();
    const updatePendingInvoices = invoices.length > 0 && onInvoices;
    if (customerPo === order.customerPo && !(updatePendingInvoices && customerPo !== "")) {
      onDone();
      return;
    }
    setPending(true);
    const exit = await update({
      payload: {
        orderNo: order.orderNo,
        customerPo,
        ...(updatePendingInvoices ? { updatePendingInvoices } : {}),
        opened: edit.changes((v) => ({ customerPo: v.customerPo.trim() })).opened,
      },
      reactivityKeys: [salesOrdersKey, invoicesKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(customerPo ? `PO ${customerPo} saved` : "Customer PO cleared");
      onDone();
      return;
    }
    edit.refused();
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    toast.error("Couldn't save the PO", {
      description:
        error?._tag === "InvalidState" || error?._tag === "ValidationFailed"
          ? error.message
          : error?._tag === "NotFound"
            ? "The order no longer exists."
            : describeCause(exit.cause),
    });
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="order-customer-po">Customer PO</Label>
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
      </div>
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
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save PO"}
        </Button>
      </DialogFooter>
    </form>
  );
}
