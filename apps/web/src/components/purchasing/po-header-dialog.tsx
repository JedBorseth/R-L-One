import { useAtomValue } from "@effect/atom-react";
import { HOME_CURRENCY, type PurchaseDeliverTo, type PurchaseOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FieldDescription } from "@/components/ui/field";
import { useSave } from "@/lib/use-save";
import { purchasingKey, updatePurchaseOrderAtom } from "@/rpc/purchasing";
import { suppliersAtom } from "@/rpc/suppliers";
import {
  bankRateHint,
  headerProblem,
  OrderAddressField,
  OWN_ADDRESS,
  PoNotesField,
  SalesOrderField,
  useBankRateFor,
} from "./new-po-dialog";
import { deliverToLabel } from "./po-meta";
import { SupplierPicker } from "./supplier-picker";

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
        <DialogHead title={<>Edit PO {order.poNo}</>}>{order.supplierName}</DialogHead>
        {open && <HeaderForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** What the form fills in from a PO. */
const valuesOf = (o: PurchaseOrder) => ({
  supplierCode: o.supplierCode as string,
  addressId: o.supplierAddressId === null ? OWN_ADDRESS : String(o.supplierAddressId),
  deliverTo: o.deliverTo,
  salesOrder: String(o.salesOrderNo ?? ""),
  rate: String(o.exchangeRate ?? ""),
  notes: o.notes,
});

function HeaderForm({
  order,
  onDone,
}: {
  readonly order: PurchaseOrder;
  readonly onDone: () => void;
}) {
  const ids = { supplier: useId(), deliverTo: useId() };
  const update = useSave(updatePurchaseOrderAtom, [purchasingKey]);
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []);
  const [supplierCode, setSupplierCode] = useState(order.supplierCode);
  // Once it has gone to them the PO is theirs: cancel it and raise another.
  const mayMove = order.sends.length === 0 && order.receipts.length === 0;
  const moved = supplierCode !== order.supplierCode;
  const currencyCode = moved
    ? (suppliers.find((s) => s.code === supplierCode)?.currencyCode ?? order.currencyCode)
    : order.currencyCode;
  const foreign = currencyCode !== HOME_CURRENCY;
  const [start] = useState(() => valuesOf(order));
  const [addressId, setAddressId] = useState(start.addressId);
  const [rate, setRate] = useState(start.rate);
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
  const [salesOrder, setSalesOrder] = useState(start.salesOrder);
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
    valuesOf,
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

  const submit = async () => {
    const problem = headerProblem(foreign ? rate : "", sundry ? salesOrder : "");
    if (problem !== null) return update.refuse(problem);
    const saved = await update.run({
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
    });
    if (!saved) return edit.refused();
    toast.success(`PO ${order.poNo} saved`);
    onDone();
  };

  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid gap-4">
        {mayMove && (
          <FieldBox id={ids.supplier} label="Supplier">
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
          </FieldBox>
        )}
        <OrderAddressField supplierCode={supplierCode} value={addressId} onChange={setAddressId} />
        <FieldBox
          id={ids.deliverTo}
          label="Deliver to"
          hint={
            deliverTo === "customer" && followsOrder
              ? `The supplier delivers to wherever order ${order.salesOrderNo} goes.`
              : "No address leaves the PO without a delivery address."
          }
        >
          <Choice
            value={deliverTo}
            onChange={setDeliverTo}
            options={deliverToOptions.map((option) => [option, deliverToLabel[option]])}
            id={ids.deliverTo}
          />
        </FieldBox>
        {sundry && (
          <SalesOrderField
            hint=" Blank takes the PO off the order."
            value={salesOrder}
            onChange={setSalesOrder}
          />
        )}
        {foreign && (
          <InputField
            label={
              <>
                Exchange rate ({HOME_CURRENCY} per {currencyCode})
              </>
            }
            hint={
              <>
                Blank when not known.
                {rate.trim() === "" && bankRate && (
                  <>
                    {" "}
                    {bankRateHint(bankRate)}: {bankRate.rate}.{" "}
                    <Button
                      variant="link"
                      size="sm"
                      className="h-auto p-0 text-xs"
                      onClick={() => setRate(String(bankRate.rate))}
                    >
                      Use it
                    </Button>
                  </>
                )}
              </>
            }
            inputMode="decimal"
            autoComplete="off"
            value={rate}
            onValue={setRate}
          />
        )}
        <PoNotesField rows={4} value={notes} onChange={setNotes} />
      </div>
      {edit.notice}
      <Refusal message={update.error} />
      <DialogButtons onCancel={onDone} save="Save" busy={update.busy} onSave={submit} />
    </div>
  );
}
