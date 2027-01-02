import { useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { PriceInput } from "@/components/price-input";
import { useCustomerCurrency, useStandardUsdPallet } from "@/lib/customer-currency";
import { formatMoney } from "@/lib/format";
import { readPalletPrice } from "@/lib/pallet-charge";
import { foreignTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { setSpecPalletPriceMutation, specsKey } from "@/rpc/specs";
import { type SpecFormProps, specDialog } from "./spec-dialog";

/**
 * What each pallet of the item costs the customer. Set in place at any status, like the minimum
 * order values: orders already entered keep the price they took.
 */
export const PalletPriceDialog = specDialog(PalletPriceForm, {
  className: "sm:max-w-md",
  title: "Price per pallet",
  hint: "Charged on its own, not in the item's price. New orders take it; orders already entered keep theirs. Each invoice bills the pallets that really shipped.",
});

function PalletPriceForm({ spec, onDone }: SpecFormProps) {
  const id = useId();
  const currency = useCustomerCurrency(spec.customerCode);
  const standard = useStandardUsdPallet(currency);
  const { run, busy, error } = useSave(setSpecPalletPriceMutation, [specsKey]);
  const [text, setText] = useState(spec.palletPrice === null ? "" : String(spec.palletPrice));
  const palletPrice = readPalletPrice(text);

  const submit = async () => {
    if (palletPrice === undefined) return;
    const { specNo, versionNo } = spec;
    if (!(await run({ specNo, versionNo, palletPrice }))) return;
    toast.success("Price per pallet saved");
    onDone();
  };

  return (
    <form noValidate className="grid gap-4" onSubmit={submits(submit)}>
      <Labelled id={id} label="Price per pallet ($)">
        <PriceInput
          twin={standard === null ? foreignTwin(currency) : null}
          decimals={2}
          id={id}
          inputMode="decimal"
          autoComplete="off"
          className="w-36 text-right"
          aria-invalid={palletPrice === undefined || undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <p className="text-muted-foreground text-xs">
          0 for free pallets. Blank for no pallet charge.
          {standard !== null &&
            ` A US$ order charges the standard ${formatMoney(standard)} USD a pallet instead.`}
        </p>
      </Labelled>
      {error && <p className="text-critical-ink text-sm">{error}</p>}
      <DialogButtons
        quiet
        onCancel={onDone}
        locked={busy}
        save={busy ? "Saving…" : "Save"}
        disabled={busy || palletPrice === undefined}
      />
    </form>
  );
}
