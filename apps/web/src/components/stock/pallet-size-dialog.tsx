import { type EmptyPalletSize, kgToLb, lbToKg } from "@rl-one/domain";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { FormDialog } from "@/components/customers/record-dialogs";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { PriceInput } from "@/components/price-input";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { emptyPalletKeys, upsertPalletSizeAtom } from "@/rpc/empty-pallets";
import { useBoxes } from "./stock-form";
import { amountOf, amountText, HintedTick, TightField, TightInput } from "./tight-fields";

/** A code made from a size as typed: "40 x 48" stays "40 x 48". */
const codeFrom = (description: string) =>
  description
    .trim()
    .replace(/×/g, "x")
    .replace(/[^A-Za-z0-9 _./-]+/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 20)
    .trim();

/**
 * Add a pallet size (`size` null) or change one: its size, whether RL stocks it, the supplier
 * and price on file, the minimum and the usual order quantity. Unticking In use retires it.
 */
export function PalletSizeDialog({
  open,
  size,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly size: EmptyPalletSize | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} className="sm:max-w-[560px]">
      {(close) => <PalletSizeForm size={size} onDone={close} />}
    </FormDialog>
  );
}

function PalletSizeForm({
  size,
  onDone,
}: {
  readonly size: EmptyPalletSize | null;
  readonly onDone: () => void;
}) {
  const seesCosts = useAccess().can("costs.view");
  const upsert = useSave(upsertPalletSizeAtom, emptyPalletKeys);
  useSavingDialog(upsert.busy);
  const { values, put, box, pick } = useBoxes({
    description: size?.description ?? "",
    /** Null until it is typed: it follows the size. */
    code: null as string | null,
    stocked: size?.stocked ?? true,
    supplierCode: size?.supplierCode ?? "",
    price: size?.price == null ? "" : String(size.price),
    minStock: amountText(size?.minStock),
    orderQty: amountText(size?.orderQty),
    weightLb: amountText(size?.weightKg == null ? null : kgToLb(size.weightKg)),
    active: size?.active ?? true,
  });
  const { stocked, supplierCode } = values;
  const currency = useSupplierCurrency(supplierCode);
  const code = size?.code ?? values.code ?? codeFrom(values.description);

  const save = async () => {
    const description = values.description.trim();
    if (description === "") return upsert.refuse("Enter the size, e.g. 40 x 48");
    if (code === "") return upsert.refuse("Enter a code for the size");
    const price = amountOf(values.price);
    const minStock = amountOf(values.minStock);
    const orderQty = amountOf(values.orderQty);
    const weightLb = amountOf(values.weightLb);
    if ([price, minStock, orderQty, weightLb].some(Number.isNaN)) {
      return upsert.refuse("Amounts are numbers of 0 or more, or blank");
    }
    if (![minStock ?? 0, orderQty ?? 0].every(Number.isInteger)) {
      return upsert.refuse("The minimum and order quantity are whole pallets");
    }
    if (price !== undefined && supplierCode === "") {
      return upsert.refuse("Choose the supplier the price is from");
    }
    const saved = await upsert.run({
      code,
      ...(size === null && { create: true }),
      description,
      stocked,
      active: values.active,
      weightKg: weightLb === undefined ? null : lbToKg(weightLb),
      ...(stocked && {
        supplierCode: supplierCode || null,
        ...(seesCosts && { price: price ?? null }),
        minStock: minStock ?? 0,
        orderQty: orderQty ?? 0,
      }),
    });
    if (!saved) return;
    toast.success(`${saved.value.description} ${size ? "saved" : "added"}`);
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(save)}>
      <DialogHead title={size ? `Pallet size ${size.description}` : "New pallet size"}>
        {size
          ? `Code ${size.code}${size.partNo ? `, stock part ${size.partNo}` : ""}. Items pick it as their pallet.`
          : "A pallet size items can be packed on. Stocked sizes are counted, used up and ordered."}
      </DialogHead>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <TightInput
            label="Size"
            hint="Width x length in inches, e.g. 40 x 48."
            autoFocus={size === null}
            placeholder="e.g. 40 x 48"
            {...box("description")}
          />
          <TightInput
            label="Code"
            hint={size ? "Set when the size was added." : "Items show this code."}
            disabled={size !== null}
            {...box("code")}
            value={code}
          />
          <TightInput
            label="Weight (lb)"
            hint="Of one empty pallet."
            inputMode="decimal"
            {...box("weightLb")}
          />
        </div>
        <HintedTick
          label="Stocked"
          hint="RL keeps its own stock of it. Leave unticked for Any, Own, CHEP and custom sizes."
          checked={stocked}
          onChange={(next) => put({ stocked: next })}
        />
        {stocked && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <TightField label="Supplier">
                {(id) => (
                  <SupplierSelect id={id} {...pick("supplierCode")} anyLabel="No supplier yet" />
                )}
              </TightField>
              {seesCosts && (
                <TightField label="Cost per pallet" hint="On file for the supplier.">
                  {(id) => (
                    <PriceInput
                      twin={cadTwin(currency)}
                      id={id}
                      value={values.price}
                      inputMode="decimal"
                      autoComplete="off"
                      onChange={(e) => put({ price: e.target.value })}
                    />
                  )}
                </TightField>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <TightInput
                label="Minimum"
                hint="On hand plus on order."
                inputMode="numeric"
                {...box("minStock")}
              />
              <TightInput
                label="Usual order"
                hint="Pallets bought at once."
                inputMode="numeric"
                {...box("orderQty")}
              />
            </div>
          </>
        )}
        {size && (
          <HintedTick
            label="In use"
            hint="Untick to retire the size: items can no longer pick it. Items that have it keep it."
            checked={values.active}
            onChange={(active) => put({ active })}
          />
        )}
      </div>
      <Refusal message={upsert.error} />
      <DialogButtons
        quiet
        onCancel={onDone}
        save={size ? "Save" : "Add size"}
        disabled={upsert.busy}
      />
    </form>
  );
}
