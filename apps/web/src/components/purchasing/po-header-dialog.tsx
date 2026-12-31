import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { HOME_CURRENCY, type PurchaseDeliverTo, type PurchaseOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useSharedEdit } from "@/components/shared-edit";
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
import { describeExit } from "@/lib/errors";
import { purchasingKey, updatePurchaseOrderAtom } from "@/rpc/purchasing";
import { suppliersAtom } from "@/rpc/suppliers";
import {
  bankRateHint,
  ORDER_NO,
  ORDER_NO_PROBLEM,
  OrderAddressField,
  OWN_ADDRESS,
  useBankRateFor,
} from "./new-po-dialog";
import { appendNote, StandardNotePicker } from "./standard-note-picker";
import { SupplierPicker } from "./supplier-picker";

const RATE = /^\s*\d+(\.\d+)?\s*$/;

/** Where the supplier delivers, as the PO page and the printed PO say it. */
export const deliverToLabel: Record<PurchaseDeliverTo, string> = {
  company: "Our works",
  customer: "Customer's delivery address",
  blank: "No address (arranged with the supplier)",
};

/**
 * Change a PO's supplier until it is first sent, its order address, delivery, exchange rate and notes (typed, or a standard note
 * added), and the sales order a sundry PO is bought for.
 */
export function EditPoHeaderDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: PurchaseOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit PO {order.poNo}</DialogTitle>
          <DialogDescription>{order.supplierName}</DialogDescription>
        </DialogHeader>
        {open && <HeaderForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function HeaderForm({
  order,
  onDone,
}: {
  readonly order: PurchaseOrder;
  readonly onDone: () => void;
}) {
  const ids = {
    supplier: useId(),
    address: useId(),
    deliverTo: useId(),
    salesOrder: useId(),
    rate: useId(),
    notes: useId(),
  };
  const update = useAtomSet(updatePurchaseOrderAtom, { mode: "promiseExit" });
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []);
  const [supplierCode, setSupplierCode] = useState(order.supplierCode);
  // Once it has gone to them the PO is theirs: cancel it and raise another.
  const mayMove = order.sends.length === 0 && order.receipts.length === 0;
  const moved = supplierCode !== order.supplierCode;
  const currencyCode = moved
    ? (suppliers.find((s) => s.code === supplierCode)?.currencyCode ?? order.currencyCode)
    : order.currencyCode;
  const foreign = currencyCode !== HOME_CURRENCY;
  const [addressId, setAddressId] = useState(
    order.supplierAddressId === null ? OWN_ADDRESS : String(order.supplierAddressId),
  );
  const [rate, setRate] = useState(order.exchangeRate === null ? "" : String(order.exchangeRate));
  // Offered, not filled in: a PO raised earlier may have been bought at another day's rate.
  const bankRate = useBankRateFor(currencyCode);
  const [notes, setNotes] = useState(order.notes);
  // A sundry PO raised for a job (outwork, kit parts) has lines that name the job, and so
  // their order: its header takes no order of its own. A sundry somebody put a job on does.
  const sundry =
    order.type === "sundry" &&
    order.lines.every(
      (l) => (l.worksOrderNo === null || l.partId === null) && l.jobOperationId === null,
    );
  const [salesOrder, setSalesOrder] = useState(
    order.salesOrderNo === null ? "" : String(order.salesOrderNo),
  );
  const [deliverTo, setDeliverTo] = useState<PurchaseDeliverTo>(order.deliverTo);
  // A back-to-back PO can go where its sales order goes; any other PO only keeps a customer
  // address it already has.
  const followsOrder = order.type === "back_to_back" && order.salesOrderNo !== null;
  const deliverToOptions: ReadonlyArray<PurchaseDeliverTo> =
    order.deliverTo === "customer" || followsOrder
      ? ["company", "customer", "blank"]
      : ["company", "blank"];
  // Only what is changed here is saved, so a colleague's note stays.
  const edit = useSharedEdit({
    record: order,
    valuesOf: (o) => ({
      supplierCode: o.supplierCode,
      addressId: o.supplierAddressId === null ? OWN_ADDRESS : String(o.supplierAddressId),
      deliverTo: o.deliverTo,
      salesOrder: o.salesOrderNo === null ? "" : String(o.salesOrderNo),
      rate: o.exchangeRate === null ? "" : String(o.exchangeRate),
      notes: o.notes,
    }),
    values: { supplierCode, addressId, deliverTo, salesOrder, rate, notes },
    onValues: (theirs) => {
      if (theirs.supplierCode !== undefined) setSupplierCode(theirs.supplierCode);
      if (theirs.addressId !== undefined) setAddressId(theirs.addressId);
      if (theirs.deliverTo !== undefined) setDeliverTo(theirs.deliverTo);
      if (theirs.salesOrder !== undefined) setSalesOrder(theirs.salesOrder);
      if (theirs.rate !== undefined) setRate(theirs.rate);
      if (theirs.notes !== undefined) setNotes(theirs.notes);
    },
    fields: {
      supplierCode: { name: "Supplier", show: (code) => code },
      addressId: { name: "Supplier address" },
      deliverTo: { name: "Deliver to", show: (to) => deliverToLabel[to] },
      salesOrder: { name: "Sales order", show: (text) => text },
      rate: { name: "Exchange rate", show: (text) => text },
      notes: { name: "Notes", show: (text) => text },
    },
  });
  useDirtyDialog(edit.dirty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (foreign && rate.trim() !== "" && !(RATE.test(rate) && Number(rate) > 0)) {
      return setError("Enter the exchange rate as a number, like 1.36, or leave it blank.");
    }
    const typedOrder = salesOrder.trim();
    if (sundry && typedOrder !== "" && !ORDER_NO.test(typedOrder)) {
      return setError(ORDER_NO_PROBLEM);
    }
    setBusy(true);
    const exit = await update({
      payload: {
        poNo: order.poNo,
        ...edit.changes((v) => ({
          supplierCode: v.supplierCode,
          notes: v.notes.trim(),
          supplierAddressId: v.addressId === OWN_ADDRESS ? null : Number(v.addressId),
          deliverTo: v.deliverTo,
          // Blank for another supplier is that supplier's own rate, not one cleared.
          ...(foreign && !moved
            ? { exchangeRate: v.rate.trim() === "" ? null : Number(v.rate) }
            : {}),
          ...(sundry
            ? { salesOrderNo: v.salesOrder.trim() === "" ? null : Number(v.salesOrder) }
            : {}),
        })),
        ...(foreign && moved && rate.trim() !== "" ? { exchangeRate: Number(rate) } : {}),
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    const message = describeExit(exit);
    if (message) {
      edit.refused();
      return setError(message);
    }
    toast.success(`PO ${order.poNo} saved`);
    onDone();
  };

  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid gap-4">
        {mayMove && (
          <Field>
            <FieldLabel htmlFor={ids.supplier}>Supplier</FieldLabel>
            <SupplierPicker
              id={ids.supplier}
              value={supplierCode}
              onChange={(code) => {
                if (code === null || code === supplierCode) return;
                const back = code === edit.base.supplierCode;
                setSupplierCode(code);
                setAddressId(back ? edit.base.addressId : OWN_ADDRESS);
                setRate(back ? edit.base.rate : "");
              }}
            />
            {moved && order.lines.length > 0 && (
              <FieldDescription>
                The lines keep their prices and part numbers: check them with this supplier.
              </FieldDescription>
            )}
          </Field>
        )}
        <OrderAddressField
          id={ids.address}
          supplierCode={supplierCode}
          value={addressId}
          onChange={setAddressId}
        />
        <Field>
          <FieldLabel htmlFor={ids.deliverTo}>Deliver to</FieldLabel>
          <Select value={deliverTo} onValueChange={(v) => setDeliverTo(v as PurchaseDeliverTo)}>
            <SelectTrigger id={ids.deliverTo}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {deliverToOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  {deliverToLabel[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            {deliverTo === "customer" && followsOrder
              ? `The supplier delivers to wherever order ${order.salesOrderNo} goes.`
              : "No address leaves the PO without a delivery address."}
          </FieldDescription>
        </Field>
        {sundry && (
          <Field>
            <FieldLabel htmlFor={ids.salesOrder}>Sales order</FieldLabel>
            <Input
              reads="text"
              id={ids.salesOrder}
              inputMode="numeric"
              autoComplete="off"
              placeholder="Optional"
              value={salesOrder}
              onChange={(e) => setSalesOrder(e.target.value)}
            />
            <FieldDescription>
              The order this is bought for, if any. Blank takes the PO off the order.
            </FieldDescription>
          </Field>
        )}
        {foreign && (
          <Field>
            <FieldLabel htmlFor={ids.rate}>
              Exchange rate ({HOME_CURRENCY} per {currencyCode})
            </FieldLabel>
            <Input
              id={ids.rate}
              inputMode="decimal"
              autoComplete="off"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
            <FieldDescription>
              Blank when not known.
              {rate.trim() === "" && bankRate && (
                <>
                  {" "}
                  {bankRateHint(bankRate)}: {bankRate.rate}.{" "}
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => setRate(String(bankRate.rate))}
                  >
                    Use it
                  </Button>
                </>
              )}
            </FieldDescription>
          </Field>
        )}
        <Field>
          <div className="flex items-end justify-between gap-2">
            <FieldLabel htmlFor={ids.notes}>Notes</FieldLabel>
            <StandardNotePicker onPick={(text) => setNotes((n) => appendNote(n, text))} />
          </div>
          <Textarea
            id={ids.notes}
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <FieldDescription>Printed on the supplier's copy of the PO.</FieldDescription>
        </Field>
      </div>
      {edit.notice}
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
          Save
        </Button>
      </DialogFooter>
    </div>
  );
}
