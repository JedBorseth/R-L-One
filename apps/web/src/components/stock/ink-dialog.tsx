import {
  DEFAULT_INK_UNIT,
  defaultPailSize,
  type Ink,
  type InkType,
  unitCount,
  unitPer,
} from "@rl-one/domain";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useSavingDialog } from "@/components/confirm";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { FormDialog } from "@/components/customers/record-dialogs";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { PriceInput } from "@/components/price-input";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { inkKeys, upsertInkAtom } from "@/rpc/ink";
import { inkUnitOptions } from "./ink-model";
import { useBoxes } from "./stock-form";
import { amountOf, amountText, LabelTick, TightField, TightInput } from "./tight-fields";

/**
 * Add an ink (`ink` null) or change one: its colour, whether it is stock or customer ink, the
 * supplier and price on file, the unit it is stocked in and its pail, its minimum and what a job
 * usually takes. A new ink starts as customer ink in litres, bought in 20 litre pails.
 */
export function InkDialog({
  open,
  ink,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly ink: Ink | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} className="sm:max-w-[620px]">
      {(close) => <InkForm ink={ink} onDone={close} />}
    </FormDialog>
  );
}

function InkForm({ ink, onDone }: { readonly ink: Ink | null; readonly onDone: () => void }) {
  const seesCosts = useAccess().can("costs.view");
  const upsert = useSave(upsertInkAtom, inkKeys);
  useSavingDialog(upsert.busy);
  const { values, put, box, pick } = useBoxes({
    colour: ink?.colour ?? "",
    partNo: "",
    inkType: ink?.inkType ?? ("customer" as InkType),
    customerCode: ink?.customerCode ?? (null as string | null),
    supplierCode: ink?.supplierCode ?? "",
    price: ink?.price == null ? "" : String(ink.price),
    supplierRef: ink?.supplierRef ?? "",
    unitCode: ink?.unitCode ?? (DEFAULT_INK_UNIT as string),
    pailSize: amountText(ink ? ink.pailSize : defaultPailSize(DEFAULT_INK_UNIT)),
    minStock: amountText(ink?.minStock),
    reorderLevel: amountText(ink?.reorderLevel),
    jobQty: amountText(ink?.jobQty),
    orderQty: amountText(ink?.orderQty),
    active: ink?.active ?? true,
  });
  const { supplierCode, unitCode, pailSize } = values;
  const priceIn = useSupplierCurrency(supplierCode);
  const isStock = values.inkType === "stock";
  const count = unitCount(unitCode);
  // A pail size still at the old unit's default follows the unit: 20 for litres, else none.
  const changeUnit = (next: string) =>
    put({
      unitCode: next,
      ...(pailSize === amountText(defaultPailSize(unitCode)) && {
        pailSize: amountText(defaultPailSize(next)),
      }),
    });

  const save = async () => {
    const colour = values.colour.trim();
    const partNo = values.partNo.trim();
    if (colour === "") return upsert.refuse("Enter the ink's colour, e.g. GCMI 90 Black");
    const amounts = {
      price: amountOf(values.price),
      minStock: amountOf(values.minStock),
      reorderLevel: amountOf(values.reorderLevel),
      jobQty: amountOf(values.jobQty),
      orderQty: amountOf(values.orderQty),
      pailSize: amountOf(pailSize),
    };
    if (Object.values(amounts).some(Number.isNaN)) {
      return upsert.refuse("Amounts are numbers of 0 or more, or blank");
    }
    if (amounts.price !== undefined && supplierCode === "") {
      return upsert.refuse("Choose the supplier the price is from");
    }
    const saved = await upsert.run({
      ...(ink ? { partId: ink.partId } : partNo && { partNo }),
      colour,
      inkType: values.inkType,
      customerCode: isStock ? null : values.customerCode,
      supplierCode: supplierCode || null,
      ...(seesCosts && { price: amounts.price ?? null }),
      ...(supplierCode && { supplierRef: values.supplierRef.trim() }),
      unitCode,
      ...(isStock && { minStock: amounts.minStock ?? 0 }),
      reorderLevel: isStock ? (amounts.reorderLevel ?? 0) : 0,
      jobQty: amounts.jobQty ?? 0,
      orderQty: amounts.orderQty ?? 0,
      pailSize: amounts.pailSize ?? 0,
      active: values.active,
    });
    if (!saved) return;
    toast.success(`${saved.value.colour} ${ink ? "saved" : "added"}`);
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(save)}>
      <DialogHead title={ink ? ink.colour : "New ink"}>
        {ink
          ? `Part ${ink.partNo}. Stock is received in goods in and booked against jobs.`
          : "An ink colour you buy. Link plate colours to it on Tooling, Printing plates."}
      </DialogHead>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TightInput
            label="Colour"
            hint="As staff and suppliers name it."
            autoFocus={ink === null}
            placeholder="e.g. GCMI 90 Black"
            {...box("colour")}
          />
          <TightField label="Type">
            {(id) => (
              <Choice
                {...pick("inkType")}
                options={[
                  ["stock", "Stock ink: always kept, with a minimum"],
                  ["customer", "Customer ink: ordered as jobs need it"],
                ]}
                id={id}
                className="w-full"
              />
            )}
          </TightField>
        </div>
        {!ink && (
          <TightInput
            label="Part number"
            hint="Leave blank for INK and the colour, e.g. INK GCMI 90 BLACK."
            {...box("partNo")}
          />
        )}
        {!isStock && (
          <TightField label="Customer" hint="Whose items print with it.">
            {(id) => (
              <CustomerPicker
                id={id}
                {...pick("customerCode")}
                customersOnly
                noneLabel="Not one customer's"
                placeholder="Choose a customer"
              />
            )}
          </TightField>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <TightField label="Supplier">
            {(id) => (
              <SupplierSelect id={id} {...pick("supplierCode")} anyLabel="No supplier yet" />
            )}
          </TightField>
          {seesCosts && (
            <TightField label={`Price ${unitPer(unitCode)}`} hint="On file for the supplier.">
              {(id) => (
                <PriceInput
                  twin={cadTwin(priceIn)}
                  id={id}
                  value={values.price}
                  inputMode="decimal"
                  autoComplete="off"
                  onChange={(e) => put({ price: e.target.value })}
                />
              )}
            </TightField>
          )}
          <TightInput
            label="Supplier's code"
            disabled={supplierCode === ""}
            {...box("supplierRef")}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <TightField label="Stocked in">
            {(id) => (
              <Choice
                value={unitCode}
                onChange={changeUnit}
                options={inkUnitOptions.map((u) => [u.value, u.label])}
                id={id}
                className="w-full"
              />
            )}
          </TightField>
          <TightInput
            label={`Pail size (${count})`}
            hint="Ordered in whole pails; blank if not bought in pails."
            inputMode="decimal"
            {...box("pailSize")}
          />
          <TightInput
            label={`Used per job (${count})`}
            hint="What a job usually takes; blank if not known."
            inputMode="decimal"
            {...box("jobQty")}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <TightInput
            label={`Order at least (${count})`}
            hint="The least to buy at once; blank for no least."
            inputMode="decimal"
            {...box("orderQty")}
          />
          {isStock && (
            <>
              <TightInput
                label={`Minimum (${count})`}
                hint="The least to keep, counting what is on order."
                inputMode="decimal"
                {...box("minStock")}
              />
              <TightInput
                label={`Re-order at (${count})`}
                hint="Optional: re-order at or below this."
                inputMode="decimal"
                {...box("reorderLevel")}
              />
            </>
          )}
        </div>
        <LabelTick label="In use" checked={values.active} onChange={(active) => put({ active })} />
      </div>
      <Refusal message={upsert.error} />
      <DialogButtons onCancel={onDone} save={ink ? "Save" : "Add ink"} disabled={upsert.busy} />
    </form>
  );
}
