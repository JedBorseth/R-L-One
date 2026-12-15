import { useAtomSet } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { DeliveryAddressSelect } from "@/components/orders/delivery-address-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey, updateSalesOrderAtom } from "@/rpc/orders";

/** Change where an order is delivered and its special instructions. Prices stay as they are. */
export function EditOrderDialog({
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
          <DialogTitle>Delivery for order {order.orderNo}</DialogTitle>
          <DialogDescription>
            Used for what ships from now on. The lines keep their prices, even if the new address
            has its own price list.
          </DialogDescription>
        </DialogHeader>
        {open && <OrderForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function OrderForm({ order, onDone }: { readonly order: SalesOrder; readonly onDone: () => void }) {
  const id = useId();
  const update = useAtomSet(updateSalesOrderAtom, { mode: "promiseExit" });
  const [addressId, setAddressId] = useState(order.deliveryAddressId);
  const [instructions, setInstructions] = useState(order.specialInstructions);
  const [pending, setPending] = useState(false);

  const save = async () => {
    setPending(true);
    const exit = await update({
      payload: {
        orderNo: order.orderNo,
        deliveryAddressId: addressId,
        specialInstructions: instructions.trim(),
      },
      reactivityKeys: [salesOrdersKey, despatchKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Order ${order.orderNo} saved`);
      onDone();
    } else {
      toast.error("Couldn't save the order", { description: describeExit(exit) });
    }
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
        <Label htmlFor={`${id}-address`}>Deliver to</Label>
        <DeliveryAddressSelect
          id={`${id}-address`}
          customerCode={order.customerCode}
          value={addressId}
          onChange={setAddressId}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-instructions`}>Special instructions</Label>
        <Textarea
          id={`${id}-instructions`}
          rows={4}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
