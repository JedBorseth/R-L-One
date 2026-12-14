import { useAtomSet } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { salesOrdersKey, updateSalesOrderAtom } from "@/rpc/orders";

/**
 * Change the customer's PO on an order. The server copies it onto the open lines, so the
 * acknowledgement, job sheets, despatch notes and invoices raised from now on carry it.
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
            acknowledgement, despatch notes and invoices from now on.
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
  const [pending, setPending] = useState(false);

  const save = async () => {
    const customerPo = value.trim();
    if (customerPo === order.customerPo) {
      onDone();
      return;
    }
    setPending(true);
    const exit = await update({
      payload: { orderNo: order.orderNo, customerPo },
      reactivityKeys: [salesOrdersKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(customerPo ? `PO ${customerPo} saved` : "Customer PO cleared");
      onDone();
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    toast.error("Couldn't save the PO", {
      description:
        error?._tag === "InvalidState" || error?._tag === "ValidationFailed"
          ? error.message
          : error?._tag === "NotFound"
            ? "The order no longer exists."
            : "The server did not answer.",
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
      </div>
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
