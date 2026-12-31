import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Customer,
  CustomerCode,
  type DeliveryAddress,
  IsoDate,
  ItemNo,
  type PurchaseDeliverTo,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon, MapPinPlusIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DeliveryAddressDialog } from "@/components/customers/delivery-address-dialog";
import { condensedTable } from "@/components/data-table/condensed";
import { DeliveryAddressSelect } from "@/components/orders/delivery-address-select";
import { PriceInput } from "@/components/price-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { outworkKeys } from "@/rpc/outwork";
import { suppliersAtom } from "@/rpc/suppliers";
import { RlOneClient } from "@/rpc-client";
import { deliverToLabel } from "./po-header-dialog";
import { appendNote, StandardNotePicker } from "./standard-note-picker";

/**
 * A back-to-back order (OrderlineBOX `PCKt018`): the customer's sales order and the supplier's
 * PO for the same items, entered together. Each item is sold on sales line n and bought on PO
 * line n; nothing is saved unless both are. The order goes to one of the customer's delivery
 * addresses or the account's own, and the supplier delivers to our works, to that address
 * (OrderlineBOX `podeladdress` D), or as arranged.
 */

const enterBackToBackOrderAtom = RlOneClient.mutation("enterBackToBackOrder");
const isIsoDate = Schema.is(IsoDate);
const isItemNo = Schema.is(ItemNo);
const isCustomerCode = Schema.is(CustomerCode);
const deliverToChoices: ReadonlyArray<PurchaseDeliverTo> = ["company", "customer", "blank"];
/** Nothing to look up yet: no customer code, or staff who may not see addresses. */
const noAddresses = Atom.make(AsyncResult.initial<ReadonlyArray<DeliveryAddress>>());
const noCustomer = Atom.make(AsyncResult.initial<Customer>());

interface ItemDraft {
  readonly key: string;
  readonly specNo: string;
  readonly quantity: string;
  readonly sellPrice: string;
  readonly dueOn: string;
  readonly requiredBy: string;
  readonly supplierPrice: string;
  readonly supplierRef: string;
}

const blankItem = (): ItemDraft => ({
  key: crypto.randomUUID(),
  specNo: "",
  quantity: "",
  sellPrice: "",
  dueOn: "",
  requiredBy: "",
  supplierPrice: "",
  supplierRef: "",
});

/** A number typed in a box: undefined when blank, NaN when not a number. */
const numberOf = (text: string) => (text.trim() === "" ? undefined : Number(text));

export function BackToBackOrderDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>New back-to-back order</DialogTitle>
          <DialogDescription>
            Sell bought-in items to a customer and order them from the supplier in one go: the sales
            order and its PO are made together.
          </DialogDescription>
        </DialogHeader>
        {open && <BackToBackForm onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function BackToBackForm({ onDone }: { readonly onDone: () => void }) {
  const navigate = useNavigate();
  const ids = {
    customer: useId(),
    customerPo: useId(),
    orderDate: useId(),
    address: useId(),
    supplier: useId(),
    deliverTo: useId(),
    notes: useId(),
  };
  const enter = useAtomSet(enterBackToBackOrderAtom, { mode: "promiseExit" });
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => [])
    .filter((s) => !s.inactive)
    .sort((a, b) => a.name.localeCompare(b.name));
  const [customerCode, setCustomerCode] = useState("");
  const [customerPo, setCustomerPo] = useState("");
  const [supplierCode, setSupplierCode] = useState("");
  const { buying, selling } = useCadRates();
  const buyIn = buying(suppliers.find((s) => s.code === supplierCode));
  /** The code as it was when the box was last left: the customer whose addresses are offered. */
  const [lookedUp, setLookedUp] = useState("");
  /** Undefined until someone picks: the customer's default delivery address, else the account. */
  const [picked, setPicked] = useState<number | null | undefined>(undefined);
  const [deliverTo, setDeliverTo] = useState<PurchaseDeliverTo>("company");
  const access = useAccess();
  const canAddresses = access.canCall("listDeliveryAddresses") && access.canCall("getCustomer");
  const canAddAddress = access.canCall("createDeliveryAddress");
  const code = isCustomerCode(lookedUp) && canAddresses ? lookedUp : null;
  const customer = useAtomValue(code ? customerAtom(code) : noCustomer);
  const addresses = useAtomValue(code ? deliveryAddressesAtom(code) : noAddresses);
  const found = code !== null && AsyncResult.isSuccess(customer);
  /** The order is in the customer's currency, its PO in the supplier's. */
  const sellIn = selling(AsyncResult.isSuccess(customer) ? customer.value : null);
  const usual = AsyncResult.isSuccess(addresses)
    ? (addresses.value.find((a) => a.isDefault && a.active)?.id ?? null)
    : null;
  const deliveryAddressId = picked === undefined ? usual : picked;
  // The day the order was placed, on the sales order and its PO alike.
  const [orderDate, setOrderDate] = useState(todayIso());
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<ReadonlyArray<ItemDraft>>([blankItem()]);
  const [opened] = useState(items);
  useDirtyDialog(
    [customerCode, customerPo, supplierCode, notes].some((v) => v.trim() !== "") ||
      items !== opened,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setItem = (key: string, patch: Partial<ItemDraft>) => {
    setError(null);
    setItems((all) => all.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  };

  const submit = async () => {
    setError(null);
    const typed = customerCode.trim().toUpperCase();
    if (typed === "") return setError("Enter the customer's account code.");
    if (supplierCode === "") return setError("Choose the supplier.");
    if (!isIsoDate(orderDate)) return setError("Pick the order date.");
    // The order goes to the address shown, so wait for the customer's addresses to show.
    const addressKnown = typed === lookedUp && found && AsyncResult.isSuccess(addresses);
    const lookingUp =
      typed !== lookedUp || !(AsyncResult.isFailure(customer) || AsyncResult.isFailure(addresses));
    if (canAddresses && isCustomerCode(typed) && !addressKnown && lookingUp) {
      if (typed !== lookedUp) {
        setLookedUp(typed);
        setPicked(undefined);
      }
      return setError(
        "Looking up the customer's delivery addresses. Check the address, then enter the order.",
      );
    }
    const lines = [];
    for (const [index, item] of items.entries()) {
      const n = index + 1;
      const specNo = item.specNo.trim().toUpperCase();
      const quantity = numberOf(item.quantity);
      const sellPrice = numberOf(item.sellPrice);
      const supplierPrice = numberOf(item.supplierPrice);
      if (!isItemNo(specNo)) return setError(`Line ${n}: enter the item number.`);
      if (quantity === undefined || !(quantity > 0)) {
        return setError(`Line ${n}: enter the quantity.`);
      }
      if (sellPrice !== undefined && !(sellPrice >= 0)) {
        return setError(`Line ${n}: the selling price must be a number.`);
      }
      if (supplierPrice !== undefined && !(supplierPrice >= 0)) {
        return setError(`Line ${n}: the supplier's price must be a number.`);
      }
      if (!isIsoDate(item.dueOn)) return setError(`Line ${n}: pick the day the customer wants it.`);
      if (item.requiredBy !== "" && !isIsoDate(item.requiredBy)) {
        return setError(`Line ${n}: pick the day the supplier must deliver.`);
      }
      lines.push({
        specNo,
        quantity,
        dueOn: item.dueOn,
        ...(sellPrice === undefined ? {} : { sellPrice }),
        ...(supplierPrice === undefined ? {} : { supplierPrice }),
        ...(isIsoDate(item.requiredBy) ? { requiredBy: item.requiredBy } : {}),
        ...(item.supplierRef.trim() ? { supplierRef: item.supplierRef.trim() } : {}),
      });
    }
    const [first, ...rest] = lines;
    if (!first) return setError("Add at least one item.");
    setBusy(true);
    const exit = await enter({
      payload: {
        customerCode: typed,
        supplierCode,
        deliverTo,
        orderDate,
        ...(addressKnown ? { deliveryAddressId } : {}),
        lines: [first, ...rest],
        ...(customerPo.trim() ? { customerPo: customerPo.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: outworkKeys,
    });
    setBusy(false);
    const message = describeExit(exit);
    if (message || exit._tag !== "Success") return setError(message ?? "Something went wrong.");
    const { salesOrderNo, purchaseOrder } = exit.value;
    toast.success(`Order ${salesOrderNo} and PO ${purchaseOrder.poNo} entered`, {
      description: `${lines.length} ${lines.length === 1 ? "item" : "items"} from ${purchaseOrder.supplierName}`,
    });
    onDone();
    navigate({ to: "/purchasing/$poNo", params: { poNo: String(purchaseOrder.poNo) } });
  };

  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={ids.customer}>Customer code</FieldLabel>
          <Input
            id={ids.customer}
            autoComplete="off"
            value={customerCode}
            onChange={(e) => setCustomerCode(e.target.value)}
            onBlur={() => {
              const next = customerCode.trim().toUpperCase();
              if (next === lookedUp) return;
              setLookedUp(next);
              // Another customer has other addresses.
              setPicked(undefined);
            }}
          />
          {code !== null && AsyncResult.isFailure(customer) && (
            <FieldDescription>No customer with that code.</FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.customerPo}>Customer's PO</FieldLabel>
          <Input
            id={ids.customerPo}
            autoComplete="off"
            value={customerPo}
            onChange={(e) => setCustomerPo(e.target.value)}
          />
        </Field>
        <Field className="sm:col-span-2">
          <FieldLabel htmlFor={ids.address}>Delivery address</FieldLabel>
          {found && code !== null ? (
            <div className="flex min-w-0 gap-1.5">
              <div className="min-w-0 flex-1">
                <DeliveryAddressSelect
                  id={ids.address}
                  customerCode={code}
                  value={deliveryAddressId}
                  onChange={setPicked}
                />
              </div>
              {canAddAddress && (
                <DeliveryAddressDialog
                  customerCode={code}
                  trigger={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="shrink-0"
                      aria-label="New address"
                      title="New address"
                    >
                      <MapPinPlusIcon />
                    </Button>
                  }
                  onSaved={(address) => setPicked(address.id)}
                />
              )}
            </div>
          ) : (
            <Select disabled>
              <SelectTrigger id={ids.address}>
                <SelectValue
                  placeholder={
                    canAddresses ? "Enter the customer first" : "The customer's account address"
                  }
                />
              </SelectTrigger>
              <SelectContent />
            </Select>
          )}
          <FieldDescription>Where the customer's order goes.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.supplier}>Supplier</FieldLabel>
          <Select value={supplierCode} onValueChange={setSupplierCode}>
            <SelectTrigger id={ids.supplier}>
              <SelectValue placeholder="Choose a supplier" />
            </SelectTrigger>
            <SelectContent>
              {suppliers.map((s) => (
                <SelectItem key={s.code} value={s.code}>
                  {s.name} ({s.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.deliverTo}>Supplier delivers to</FieldLabel>
          <Select value={deliverTo} onValueChange={(v) => setDeliverTo(v as PurchaseDeliverTo)}>
            <SelectTrigger id={ids.deliverTo}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {deliverToChoices.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {deliverToLabel[choice]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {deliverTo === "customer" && (
            <FieldDescription>
              The PO prints the delivery address above, and the line can ship direct from the
              supplier.
            </FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.orderDate}>Order date</FieldLabel>
          <Input
            id={ids.orderDate}
            type="date"
            value={orderDate}
            aria-invalid={!isIsoDate(orderDate)}
            onChange={(e) => setOrderDate(e.target.value)}
          />
          <FieldDescription>On the sales order and its PO.</FieldDescription>
        </Field>
      </div>

      <div className="-mx-1 overflow-x-auto px-1">
        <table className={cn("w-full min-w-[760px] text-sm", condensedTable)}>
          <thead className="text-muted-foreground text-xs">
            <tr className="text-left">
              <th className="pb-1.5 font-medium">Item no.</th>
              <th className="pb-1.5 font-medium">Quantity</th>
              <th className="pb-1.5 font-medium">Sell price</th>
              <th className="pb-1.5 font-medium">Customer due</th>
              <th className="pb-1.5 font-medium">Supplier by</th>
              <th className="pb-1.5 font-medium">Buy price</th>
              <th className="pb-1.5 font-medium">Supplier ref.</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => {
              const n = index + 1;
              return (
                <tr key={item.key} className="align-top">
                  <td className="py-1 pr-2">
                    <Input
                      aria-label={`Item number, line ${n}`}
                      value={item.specNo}
                      onChange={(e) => setItem(item.key, { specNo: e.target.value })}
                      className="h-8 w-28 font-mono"
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      aria-label={`Quantity, line ${n}`}
                      inputMode="decimal"
                      value={item.quantity}
                      onChange={(e) => setItem(item.key, { quantity: e.target.value })}
                      className="h-8 w-24 text-right tabular"
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <PriceInput
                      twin={cadTwin(sellIn)}
                      stacked
                      aria-label={`Selling price, line ${n}`}
                      inputMode="decimal"
                      placeholder="On file"
                      value={item.sellPrice}
                      onChange={(e) => setItem(item.key, { sellPrice: e.target.value })}
                      className="h-8 w-24 text-right tabular"
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      aria-label={`Customer due date, line ${n}`}
                      type="date"
                      value={item.dueOn}
                      onChange={(e) => setItem(item.key, { dueOn: e.target.value })}
                      className="h-8 w-36"
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      aria-label={`Supplier delivery date, line ${n}`}
                      type="date"
                      value={item.requiredBy}
                      onChange={(e) => setItem(item.key, { requiredBy: e.target.value })}
                      className="h-8 w-36"
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <PriceInput
                      twin={cadTwin(buyIn)}
                      stacked
                      aria-label={`Supplier price, line ${n}`}
                      inputMode="decimal"
                      placeholder="On file"
                      value={item.supplierPrice}
                      onChange={(e) => setItem(item.key, { supplierPrice: e.target.value })}
                      className="h-8 w-24 text-right tabular"
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      aria-label={`Supplier part reference, line ${n}`}
                      value={item.supplierRef}
                      onChange={(e) => setItem(item.key, { supplierRef: e.target.value })}
                      className="h-8 w-32"
                    />
                  </td>
                  <td className="py-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove line ${n}`}
                      disabled={items.length === 1}
                      onClick={() => setItems((all) => all.filter((i) => i.key !== item.key))}
                    >
                      <Trash2Icon />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          disabled={items.length >= 99}
          onClick={() => setItems((all) => [...all, blankItem()])}
        >
          <PlusIcon />
          Add item
        </Button>
      </div>

      <Field>
        <div className="flex items-end justify-between gap-2">
          <FieldLabel htmlFor={ids.notes}>PO notes</FieldLabel>
          <StandardNotePicker onPick={(text) => setNotes((n) => appendNote(n, text))} />
        </div>
        <Textarea
          id={ids.notes}
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <FieldDescription>Printed on the supplier's copy of the PO.</FieldDescription>
      </Field>

      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={submit}>
          {busy && <Loader2Icon className="animate-spin" />}
          Enter order and PO
        </Button>
      </DialogFooter>
    </div>
  );
}
