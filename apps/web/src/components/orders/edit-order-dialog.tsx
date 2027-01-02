import { useAtomSet } from "@effect/atom-react";
import type { CustomerCode, IsoDate, SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { CustomerContactSelect } from "@/components/customers/contact-select";
import { DeliveryAddressSelect } from "@/components/orders/delivery-address-select";
import { FutureOrderDateWarning } from "@/components/orders/po-warnings";
import { useWarnOfOldAddress } from "@/components/purchasing/sent-to-old-address";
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
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey, updateSalesOrderAtom } from "@/rpc/orders";
import { purchasingKey } from "@/rpc/purchasing";

/**
 * Change an order's date, where it goes, who ordered it and its special instructions. Prices stay
 * as they are unless staff ask for those of a corrected order date.
 */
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
          <DialogTitle>Edit order {order.orderNo}</DialogTitle>
          <DialogDescription>
            The address and instructions are used for what ships from now on. The lines keep their
            prices, even if the new address has its own price list.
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
  const warnOfOldAddress = useWarnOfOldAddress();
  const [addressId, setAddressId] = useState(order.deliveryAddressId);
  const [instructions, setInstructions] = useState(order.specialInstructions);
  const [contactId, setContactId] = useState(order.contactId);
  const [orderDate, setOrderDate] = useState<string>(order.orderDate);
  const [reprice, setReprice] = useState(false);
  const [pending, setPending] = useState(false);
  const shipped = order.lines.some((l) => l.despatchedQty > 0);
  const edit = useSharedEdit({
    record: order,
    valuesOf: (o) => ({
      orderDate: o.orderDate as string,
      addressId: o.deliveryAddressId,
      contactId: o.contactId,
      instructions: o.specialInstructions,
    }),
    values: { orderDate, addressId, contactId, instructions },
    onValues: (theirs) => {
      if (theirs.orderDate !== undefined) setOrderDate(theirs.orderDate);
      if (theirs.addressId !== undefined) setAddressId(theirs.addressId);
      if (theirs.contactId !== undefined) setContactId(theirs.contactId);
      if (theirs.instructions !== undefined) setInstructions(theirs.instructions);
    },
    fields: {
      orderDate: { name: "Order date", show: formatDate },
      addressId: { name: "Deliver to" },
      contactId: { name: "Ordered by" },
      instructions: { name: "Special instructions", show: (text) => text },
    },
  });
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(orderDate);
  const dateChanged = dateValid && orderDate !== edit.base.orderDate;
  const seesContacts = useAccess().canCall("listContacts");

  useDirtyDialog(edit.dirty || reprice);

  const save = async () => {
    setPending(true);
    const exit = await update({
      payload: {
        orderNo: order.orderNo,
        // Only what was changed, so a colleague's change made meanwhile stays.
        ...edit.changes((v) => ({
          orderDate: v.orderDate as IsoDate,
          deliveryAddressId: v.addressId,
          contactId: v.contactId,
          specialInstructions: v.instructions.trim(),
        })),
        ...(dateChanged && reprice ? { repriceLines: true } : {}),
      },
      reactivityKeys: [salesOrdersKey, despatchKey, purchasingKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      const before = new Map(order.lines.map((l) => [l.id, l.price]));
      const repriced = exit.value.lines.filter((l) => before.get(l.id) !== l.price).length;
      toast.success(`Order ${order.orderNo} saved`, {
        description: !(dateChanged && reprice)
          ? undefined
          : repriced === 0
            ? "No line's price changed."
            : `${repriced === 1 ? "1 line was" : `${repriced} lines were`} re-priced for the new date.`,
      });
      if (exit.value.deliveryAddressId !== order.deliveryAddressId) {
        await warnOfOldAddress({ orderNos: [order.orderNo] });
      }
      onDone();
    } else {
      edit.refused();
      toast.error("Couldn't save the order", { description: describeExit(exit) });
    }
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (dateValid) void save();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={`${id}-date`}>Order date</Label>
        <Input
          id={`${id}-date`}
          type="date"
          className="w-44"
          value={orderDate}
          disabled={shipped}
          aria-invalid={!dateValid}
          onChange={(e) => setOrderDate(e.target.value)}
        />
        {!shipped && (
          <FutureOrderDateWarning orderDate={orderDate} dueField="each line's Due date" />
        )}
        {shipped && (
          <p className="text-muted-foreground text-xs">
            Part of the order has shipped, so its date can't change.
          </p>
        )}
        {dateChanged && (
          <div className="flex items-start gap-2.5">
            <Checkbox
              id={`${id}-reprice`}
              checked={reprice}
              onCheckedChange={(checked) => setReprice(checked === true)}
            />
            <div className="grid gap-0.5">
              <Label htmlFor={`${id}-reprice`} className="font-normal">
                Re-price the lines as of {formatDate(orderDate)}
              </Label>
              <span className="text-muted-foreground text-xs">
                Prices typed by hand, rolled back or waiting for approval stay.
              </span>
            </div>
          </div>
        )}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-address`}>Deliver to</Label>
        <DeliveryAddressSelect
          id={`${id}-address`}
          customerCode={order.customerCode}
          value={addressId}
          onChange={setAddressId}
        />
      </div>
      {seesContacts && (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-contact`}>Ordered by</Label>
          <CustomerContactSelect
            id={`${id}-contact`}
            label="Ordered by"
            customerCode={order.customerCode as CustomerCode}
            value={contactId}
            onChange={setContactId}
          />
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-instructions`}>Special instructions</Label>
        <Textarea
          id={`${id}-instructions`}
          rows={4}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </div>
      {edit.notice}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !dateValid}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
