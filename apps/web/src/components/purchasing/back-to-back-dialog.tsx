import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Customer,
  CustomerCode,
  type DeliveryAddress,
  IsoDate,
  type OrderItem,
  type OrderLinePreview,
  type PreviewOrderLineInput,
  type PriceCurrency,
  type PurchasablePart,
  type PurchaseDeliverTo,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import {
  CircleAlertIcon,
  Loader2Icon,
  MapPinPlusIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Code, StatusBadge } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { DeliveryAddressDialog } from "@/components/customers/delivery-address-dialog";
import { DeliveryAddressSelect } from "@/components/orders/delivery-address-select";
import { ItemBox, itemSize, StockItemBadge } from "@/components/orders/entry/item-picker";
import { parseNumber, parseQuantity } from "@/components/orders/entry/line-draft";
import { PriceInput } from "@/components/price-input";
import { CustomerPicker } from "@/components/quotes/quote-header";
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
import { usePriceUnits } from "@/hooks/use-price-units";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatInteger, formatMoneyIn, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { orderLinePreviewQuery } from "@/rpc/order-entry";
import { outworkKeys } from "@/rpc/outwork";
import { purchasablePartsAtom } from "@/rpc/purchasing";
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
const isCustomerCode = Schema.is(CustomerCode);
const deliverToChoices: ReadonlyArray<PurchaseDeliverTo> = ["company", "customer", "blank"];
/** Nothing to look up yet: no customer code, or staff who may not see addresses. */
const noAddresses = Atom.make(AsyncResult.initial<ReadonlyArray<DeliveryAddress>>());
const noCustomer = Atom.make(AsyncResult.initial<Customer>());
const noPreview = Atom.make(AsyncResult.initial<OrderLinePreview>());
const noParts = Atom.make(AsyncResult.initial<ReadonlyArray<PurchasablePart>>());

interface ItemDraft {
  readonly key: string;
  /** Null until one is picked. */
  readonly item: OrderItem | null;
  readonly quantity: string;
  readonly sellPrice: string;
  readonly dueOn: string;
  readonly requiredBy: string;
  readonly supplierPrice: string;
  readonly supplierRef: string;
}

const blankItem = (): ItemDraft => ({
  key: crypto.randomUUID(),
  item: null,
  quantity: "",
  sellPrice: "",
  dueOn: "",
  requiredBy: "",
  supplierPrice: "",
  supplierRef: "",
});

/** A price typed in a box ("1,250.50" too): undefined when blank, null when not a price. */
const priceOf = (text: string) => {
  if (text.trim() === "") return undefined;
  const price = parseNumber(text);
  return price !== null && price >= 0 ? price : null;
};

export function BackToBackOrderDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl">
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
  const [customerCode, setCustomerCode] = useState<string | null>(null);
  const [customerPo, setCustomerPo] = useState("");
  const [supplierCode, setSupplierCode] = useState("");
  const { buying, selling } = useCadRates();
  const buyIn = buying(suppliers.find((s) => s.code === supplierCode));
  /** Undefined until someone picks: the customer's default delivery address, else the account. */
  const [picked, setPicked] = useState<number | null | undefined>(undefined);
  const [deliverTo, setDeliverTo] = useState<PurchaseDeliverTo>("company");
  const access = useAccess();
  const canAddresses = access.canCall("listDeliveryAddresses") && access.canCall("getCustomer");
  const canAddAddress = access.canCall("createDeliveryAddress");
  const code = isCustomerCode(customerCode) && canAddresses ? customerCode : null;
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
    [customerCode ?? "", customerPo, supplierCode, notes].some((v) => v.trim() !== "") ||
      items !== opened,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** An item on a line is this customer's, at this customer's price. */
  const anyItem = items.some((i) => i.item !== null);
  const taken = new Set(items.flatMap((i) => (i.item ? [i.item.partNo] : [])));

  const setItem = (key: string, patch: Partial<ItemDraft>) => {
    setError(null);
    setItems((all) => all.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  };

  const submit = async () => {
    setError(null);
    if (customerCode === null) return setError("Pick the customer.");
    if (supplierCode === "") return setError("Choose the supplier.");
    if (!isIsoDate(orderDate)) return setError("Pick the order date.");
    // The order goes to the address shown, so wait for the customer's addresses to show.
    const addressKnown = found && AsyncResult.isSuccess(addresses);
    const failed = AsyncResult.isFailure(customer) || AsyncResult.isFailure(addresses);
    if (canAddresses && !addressKnown && !failed) {
      return setError(
        "Looking up the customer's delivery addresses. Check the address, then enter the order.",
      );
    }
    const lines = [];
    for (const [index, item] of items.entries()) {
      const n = index + 1;
      const quantity = parseQuantity(item.quantity);
      const sellPrice = priceOf(item.sellPrice);
      const supplierPrice = priceOf(item.supplierPrice);
      if (item.item === null) return setError(`Line ${n}: pick the item.`);
      if (quantity === null || quantity <= 0) return setError(`Line ${n}: enter the quantity.`);
      if (sellPrice === null) return setError(`Line ${n}: the selling price must be a number.`);
      if (supplierPrice === null) {
        return setError(`Line ${n}: the supplier's price must be a number.`);
      }
      if (!isIsoDate(item.dueOn)) return setError(`Line ${n}: pick the day the customer wants it.`);
      if (item.requiredBy !== "" && !isIsoDate(item.requiredBy)) {
        return setError(`Line ${n}: pick the day the supplier must deliver.`);
      }
      lines.push({
        specNo: item.item.specNo,
        versionNo: item.item.versionNo,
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
        customerCode,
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
          <FieldLabel htmlFor={ids.customer}>Customer</FieldLabel>
          <div title={anyItem ? "Remove the items to pick another customer" : undefined}>
            <CustomerPicker
              id={ids.customer}
              value={customerCode}
              onChange={(next) => {
                setError(null);
                setCustomerCode(next);
                // Another customer has other addresses.
                setPicked(undefined);
              }}
              allowNone={false}
              buyersOnly
              placeholder="Pick a customer"
              disabled={anyItem}
            />
          </div>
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
                    canAddresses ? "Pick the customer first" : "The customer's account address"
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

      <div className="grid gap-2">
        {items.map((item, index) => (
          <BackToBackLine
            key={item.key}
            draft={item}
            number={index + 1}
            customerCode={customerCode}
            supplierCode={supplierCode}
            deliveryAddressId={deliveryAddressId}
            orderDate={orderDate}
            otherQuantity={items.reduce(
              (sum, other) =>
                other.key !== item.key && item.item && other.item?.specNo === item.item.specNo
                  ? sum + (parseQuantity(other.quantity) ?? 0)
                  : sum,
              0,
            )}
            taken={taken}
            sellIn={sellIn}
            buyIn={buyIn}
            onChange={(patch) => setItem(item.key, patch)}
            onRemove={
              items.length === 1
                ? undefined
                : () => setItems((all) => all.filter((i) => i.key !== item.key))
            }
          />
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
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

/** What a line sells for when no price is typed: the customer's price on file for the quantity. */
function useSellingPrice(ask: PreviewOrderLineInput | null) {
  const settled = useSettled(ask);
  const result = useAtomValue(settled === null ? noPreview : orderLinePreviewQuery(settled));
  return AsyncResult.isSuccess(result) && ask !== null ? result.value : null;
}

/** The supplier's terms on file for an item; undefined while they load or with nothing to ask. */
function useSupplierTerms(supplierCode: string, item: OrderItem | null) {
  const allowed = useAccess().canCall("listPurchasableParts");
  const asks = allowed && supplierCode !== "" && item !== null && item.partId !== null;
  const result = useAtomValue(asks ? purchasablePartsAtom(supplierCode, item.partNo) : noParts);
  if (!allowed || supplierCode === "" || item === null) return undefined;
  // An item never ordered has no part yet, so no supplier has a price for it.
  if (item.partId === null) return null;
  if (!AsyncResult.isSuccess(result)) return undefined;
  const part = result.value.find((p) => p.partId === item.partId);
  return part?.hasSupplierPrice ? part : null;
}

/** One item sold and bought: what it is, then its quantity, dates and prices. */
function BackToBackLine({
  draft,
  number: n,
  customerCode,
  supplierCode,
  deliveryAddressId,
  orderDate,
  otherQuantity,
  taken,
  sellIn,
  buyIn,
  onChange,
  onRemove,
}: {
  readonly draft: ItemDraft;
  readonly number: number;
  readonly customerCode: string | null;
  readonly supplierCode: string;
  readonly deliveryAddressId: number | null;
  readonly orderDate: string;
  /** How many of the item the other lines take: they share its price break. */
  readonly otherQuantity: number;
  readonly taken: ReadonlySet<string>;
  readonly sellIn: PriceCurrency;
  readonly buyIn: PriceCurrency;
  readonly onChange: (patch: Partial<ItemDraft>) => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const units = usePriceUnits();
  const { item } = draft;
  const quantity = parseQuantity(draft.quantity);
  const typedPrice = priceOf(draft.sellPrice);
  const preview = useSellingPrice(
    item === null || customerCode === null || quantity === null || typedPrice === null
      ? null
      : {
          specNo: item.specNo,
          versionNo: item.versionNo,
          customerCode,
          quantity,
          ...(otherQuantity > 0 ? { otherQuantity } : {}),
          ...(typedPrice === undefined ? {} : { price: typedPrice }),
          deliveryAddressId,
          ...(isIsoDate(orderDate) ? { orderDate } : {}),
        },
  );
  const terms = useSupplierTerms(supplierCode, item);
  let sellNote: string | null = null;
  if (preview !== null) {
    const { price, lineValue } = preview;
    sellNote =
      price === null
        ? "No price on file: type one."
        : [
            `${units.unitPrice(price, preview.priceUnitCode, preview)}${typedPrice === undefined ? " on file" : ""}`,
            lineValue === null ? "" : `${formatMoneyIn(lineValue, preview)} for the line`,
          ]
            .filter(Boolean)
            .join(", ");
  }
  let buyNote: string | null = null;
  if (terms === null) {
    buyNote = "No price on file from this supplier: type one, or the PO says $0.00.";
  } else if (terms !== undefined) {
    buyNote =
      terms.supplierPrice === null
        ? "The supplier's price on file."
        : `${units.unitPrice(terms.supplierPrice, terms.supplierUnitCode ?? terms.unitCode, buyIn)} on file`;
  }
  if (draft.supplierPrice.trim() !== "") buyNote = null;
  return (
    <section aria-label={`Line ${n}`} className="grid gap-2 rounded-lg border p-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-muted-foreground w-4 shrink-0 text-xs font-medium tabular">{n}</span>
        {item !== null ? (
          <>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
              <Code>{item.partNo}</Code>
              {item.stockItem && <StockItemBadge />}
              {item.kit && <StatusBadge tone="info">Kit</StatusBadge>}
              {item.boughtIn && <StatusBadge tone="neutral">Bought in</StatusBadge>}
              <span className="font-medium">{item.description || "No description"}</span>
              <span className="text-muted-foreground">
                {[
                  itemSize(item),
                  item.stockItem ? "" : item.customerRef,
                  item.freeStockQty > 0 ? `${formatInteger(item.freeStockQty)} in stock` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Pick another item, line ${n}`}
              title="Pick another item"
              onClick={() => onChange({ item: null })}
            >
              <XIcon />
            </Button>
          </>
        ) : customerCode === null ? (
          <Input
            disabled
            aria-label={`Item, line ${n}`}
            placeholder="Pick the customer first"
            className="flex-1"
          />
        ) : (
          <div className="min-w-0 flex-1">
            <ItemBox
              customerCode={customerCode}
              taken={taken}
              focus={0}
              invalid={false}
              onPick={(picked) => onChange({ item: picked })}
            />
          </div>
        )}
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove line ${n}`}
            title="Remove line"
            onClick={onRemove}
          >
            <Trash2Icon />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 sm:pl-6 lg:grid-cols-6">
        <Cell label="Quantity">
          <Input
            reads="quantity"
            aria-label={`Quantity, line ${n}`}
            inputMode="numeric"
            autoComplete="off"
            value={draft.quantity}
            onChange={(e) => onChange({ quantity: e.target.value })}
            className="text-right tabular"
          />
        </Cell>
        <Cell label="Sell price" note={sellNote}>
          <PriceInput
            twin={cadTwin(sellIn)}
            stacked
            aria-label={`Selling price, line ${n}`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="On file"
            value={draft.sellPrice}
            onChange={(e) => onChange({ sellPrice: e.target.value })}
            className="text-right tabular"
          />
        </Cell>
        <Cell label="Customer due">
          <Input
            aria-label={`Customer due date, line ${n}`}
            type="date"
            value={draft.dueOn}
            onChange={(e) => onChange({ dueOn: e.target.value })}
          />
        </Cell>
        <Cell label="Buy price" note={buyNote} warn={terms === null}>
          <PriceInput
            twin={cadTwin(buyIn)}
            stacked
            aria-label={`Supplier price, line ${n}`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="On file"
            value={draft.supplierPrice}
            onChange={(e) => onChange({ supplierPrice: e.target.value })}
            className="text-right tabular"
          />
        </Cell>
        <Cell label="Supplier by">
          <Input
            aria-label={`Supplier delivery date, line ${n}`}
            type="date"
            value={draft.requiredBy}
            onChange={(e) => onChange({ requiredBy: e.target.value })}
          />
        </Cell>
        <Cell label="Supplier ref.">
          <Input
            aria-label={`Supplier part reference, line ${n}`}
            autoComplete="off"
            placeholder={terms?.supplierRef || undefined}
            value={draft.supplierRef}
            onChange={(e) => onChange({ supplierRef: e.target.value })}
          />
        </Cell>
      </div>
    </section>
  );
}

/** A small labelled box of a line, with what is on file under it. */
function Cell({
  label,
  note,
  warn = false,
  children,
}: {
  readonly label: string;
  readonly note?: string | null;
  readonly warn?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <span className="text-muted-foreground text-xs font-medium" aria-hidden>
        {label}
      </span>
      {children}
      {note && (
        <span className={warn ? "text-warning-ink text-xs" : "text-muted-foreground text-xs"}>
          {note}
        </span>
      )}
    </div>
  );
}
