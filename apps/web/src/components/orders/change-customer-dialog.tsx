import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CustomerCode, SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import {
  DeliveryAddressSelect,
  useDeliveryAddresses,
} from "@/components/orders/delivery-address-select";
import { DuplicatePoWarning, RequiredPoWarning } from "@/components/orders/po-warnings";
import { useWarnOfOldAddress } from "@/components/purchasing/sent-to-old-address";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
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
import { describeExit } from "@/lib/errors";
import { endOn } from "@/lib/sentence";
import { customerAtom } from "@/rpc/customers";
import { changeOrderCustomerAtom, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";

/**
 * Put an order entered for the wrong customer on the right one, while nothing has shipped or
 * been invoiced. The server checks the items are theirs (or stock items) and re-prices the
 * lines whose price came from the first customer's file.
 */
export function ChangeCustomerDialog({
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
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Change the customer on order {order.orderNo}</DialogTitle>
          <DialogDescription>
            Now for {endOn(order.customerName)} Every item must be the new customer's own or a stock
            item. Lines priced from file take the new customer's prices; typed prices stay.
          </DialogDescription>
        </DialogHeader>
        {open && <CustomerForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CustomerForm({
  order,
  onDone,
}: {
  readonly order: SalesOrder;
  readonly onDone: () => void;
}) {
  const id = useId();
  const change = useAtomSet(changeOrderCustomerAtom, { mode: "promiseExit" });
  const warnOfOldAddress = useWarnOfOldAddress();
  const [code, setCode] = useState<string | null>(null);
  /** Undefined until someone picks one: the customer's default address. */
  const [picked, setPicked] = useState<number | null | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (customerCode: string, deliveryAddressId: number | null) => {
    setPending(true);
    setError(null);
    const exit = await change({
      payload: {
        orderNo: order.orderNo,
        customerCode: customerCode as CustomerCode,
        deliveryAddressId,
      },
      reactivityKeys: [salesOrdersKey, productionKey, purchasingKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Order ${order.orderNo} is now for ${exit.value.customerName}`, {
        description: "Check the prices, then send them the acknowledgement.",
      });
      await warnOfOldAddress({ orderNos: [order.orderNo] });
      onDone();
      return;
    }
    const why = describeExit(exit);
    setError(why && `${why.charAt(0).toUpperCase()}${why.slice(1)}`);
  };

  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-customer`}>New customer</Label>
        <CustomerPicker
          id={`${id}-customer`}
          value={code}
          onChange={(next) => {
            setCode(next);
            setPicked(undefined);
            setError(null);
          }}
          allowNone={false}
          buyersOnly
          placeholder="Pick a customer"
          disabled={pending}
        />
      </div>
      {code === null ? (
        <DialogFooter>
          <Button variant="outline" onClick={onDone}>
            Keep {order.customerName}
          </Button>
          <Button disabled>Change customer</Button>
        </DialogFooter>
      ) : (
        <ForCustomer
          order={order}
          code={code}
          picked={picked}
          onPick={setPicked}
          addressFieldId={`${id}-address`}
          error={error}
          pending={pending}
          onCancel={onDone}
          onSave={(address) => void save(code, address)}
        />
      )}
    </div>
  );
}

/** Once a customer is picked: where it goes, and what to check. */
function ForCustomer({
  order,
  code,
  picked,
  onPick,
  addressFieldId,
  error,
  pending,
  onCancel,
  onSave,
}: {
  readonly order: SalesOrder;
  readonly code: string;
  readonly picked: number | null | undefined;
  readonly onPick: (id: number | null) => void;
  readonly addressFieldId: string;
  readonly error: string | null;
  readonly pending: boolean;
  readonly onCancel: () => void;
  readonly onSave: (deliveryAddressId: number | null) => void;
}) {
  const addresses = useDeliveryAddresses(code);
  const result = useAtomValue(customerAtom(code as CustomerCode));
  const customer = AsyncResult.isSuccess(result) ? result.value : null;
  const usual = addresses?.find((a) => a.isDefault && a.active)?.id ?? null;
  const address = picked === undefined ? usual : picked;
  const same = code === order.customerCode;
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor={addressFieldId}>Deliver to</Label>
        <DeliveryAddressSelect
          id={addressFieldId}
          customerCode={code}
          value={address}
          onChange={onPick}
        />
      </div>
      <RequiredPoWarning customer={customer} customerPo={order.customerPo} />
      <DuplicatePoWarning
        customerCode={code}
        customerPo={order.customerPo}
        exceptOrderNo={order.orderNo}
      />
      <p className="text-muted-foreground text-xs">
        {order.customerPo && <>The PO stays {order.customerPo}: change it if theirs is another. </>}
        The acknowledgement counts as not sent, and links the first customer has to the order's
        status stop working.
      </p>
      {same && <p className="text-muted-foreground text-sm">The order is already for them.</p>}
      <Refusal message={error} />
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={pending}>
          Keep {order.customerName}
        </Button>
        <Button
          onClick={() => onSave(address)}
          disabled={pending || same || addresses === undefined}
        >
          {pending ? "Changing…" : "Change customer"}
        </Button>
      </DialogFooter>
    </>
  );
}
