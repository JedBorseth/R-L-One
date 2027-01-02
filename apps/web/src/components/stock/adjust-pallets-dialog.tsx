import { isSharedStock, type StockPartDetail, surprising } from "@rl-one/domain";
import { useState } from "react";
import { toast } from "sonner";
import { useDefaultLocation } from "@/components/app/use-my-defaults";
import { Choice } from "@/components/choice";
import { useListed } from "@/components/customers/code-choices";
import { DialogFor } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { useSure } from "@/components/sure";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatNumber, stockReference, text, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { palletTypesAtom } from "@/rpc/specs";
import { adjustPalletStockAtom, locationCodesAtom, reasonCodesAtom, stockKey } from "@/rpc/stock";
import {
  codeOptions,
  NO_PALLET_TYPE,
  newPalletCostPlaceholder,
  palletTypeOptions,
  placeOptions,
} from "./model";
import { stockErrors } from "./rpc-errors";
import { movedOnPayload, stockDateProblem } from "./stock-date";
import { NoteField, StockDayField, StockForm, useBoxes } from "./stock-form";

/** A number typed in a field, or `undefined` when it is blank or not a number. */
const numberOf = (value: string) => {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
};

/**
 * Adjust Pallet Stock (`PCKt010`): a new quantity for each of the part's pallets (0 empties
 * one) and new pallets to add (number of pallets × quantity, with location, pallet type,
 * reference, job and cost), saved with one reason, all or nothing.
 */
export function AdjustPalletsDialog({
  part,
  onOpenChange,
}: {
  /** The part to adjust; `null` closes the dialog. */
  readonly part: StockPartDetail | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={part} onClose={close} className="gap-0 p-0 sm:max-w-[720px]">
      {(chosen) => <AdjustPalletsBody part={chosen} onDone={close} />}
    </DialogFor>
  );
}

function AdjustPalletsBody({
  part,
  onDone,
}: {
  readonly part: StockPartDetail;
  readonly onDone: () => void;
}) {
  const showCosts = useAccess().can("costs.view");
  const save = useSave(adjustPalletStockAtom, [stockKey], stockErrors);
  const locations = useListed(locationCodesAtom);
  const reasons = useListed(reasonCodesAtom);
  const palletTypes = useListed(palletTypesAtom);
  // The pallets' types are listed once any pallet has one or there are types to give.
  const showTypes = palletTypes.length > 0 || part.pallets.some((p) => p.palletTypeCode !== null);
  const shared = isSharedStock(part.kind);

  /**
   * The quantities typed, each with what the pallet held at the time. The others follow the
   * pallet, so stock somebody else moves while this is open is not put back.
   */
  const [quantities, setQuantities] = useState<
    Record<number, { readonly text: string; readonly was: number }>
  >({});
  const { values, box, pick, put } = useBoxes(() => ({
    count: "",
    each: "",
    location: null as string | null,
    reference: "",
    palletType: NO_PALLET_TYPE,
    job: "",
    cost: "",
    movedOn: todayIso() as string,
    reasonCode: "",
    reason: "",
    confirmed: false,
  }));
  // New pallets start at the user's default location, else the default cost centre's.
  const defaultLocation = useDefaultLocation();
  const location = values.location ?? defaultLocation ?? "";
  const sure = useSure();

  const adjust = async () => {
    const gone = Object.keys(quantities).find((id) => !part.pallets.some((p) => p.id === +id));
    if (gone !== undefined) {
      return save.refuse(
        `Pallet #${gone} has been emptied by somebody else. Check the stock and start again.`,
      );
    }
    const changes = [];
    for (const pallet of part.pallets) {
      const typed = quantities[pallet.id];
      if (typed === undefined) continue;
      const quantity = numberOf(typed.text);
      if (quantity === undefined || quantity < 0) {
        return save.refuse(`Enter a quantity of 0 or more for pallet #${pallet.id}.`);
      }
      if (quantity !== typed.was) {
        changes.push({ palletId: pallet.id, quantity, was: typed.was });
      }
    }
    const count = numberOf(values.count);
    const each = numberOf(values.each);
    const adding = count !== undefined || each !== undefined;
    if (adding && (!count || !Number.isInteger(count) || count < 1 || count > 100)) {
      return save.refuse("Enter how many pallets to add, from 1 to 100.");
    }
    if (adding && (each === undefined || each <= 0)) {
      return save.refuse("Enter the quantity on each new pallet.");
    }
    const job = values.job.trim();
    if (job !== "" && !/^\d+$/.test(job)) {
      return save.refuse("Enter a job number to allocate the new pallets to.");
    }
    const cost = numberOf(values.cost);
    if (values.cost.trim() !== "" && (cost === undefined || cost < 0)) {
      return save.refuse("Enter a cost of 0 or more.");
    }
    if (changes.length === 0 && !adding) {
      return save.refuse("Change a pallet's quantity or add pallets first.");
    }
    const dateProblem = stockDateProblem(values.movedOn);
    if (dateProblem) return save.refuse(dateProblem);
    const reasonText = values.reason.trim();
    if (reasonText === "") return save.refuse("Say why the stock is changing.");
    if (shared && !values.confirmed) {
      return save.refuse("Tick the box to confirm adjusting shared stock.");
    }
    save.refuse(null);
    const after =
      part.physical +
      changes.reduce((sum, c) => sum + c.quantity - c.was, 0) +
      (count ?? 0) * (each ?? 0);
    if (!sure.ask(surprising(after, part.physical, (n) => `the ${n} in stock`))) return;
    const reference = values.reference.trim();
    const saved = await save.run({
      partId: part.id,
      pallets: changes,
      reasonText,
      ...movedOnPayload(values.movedOn),
      ...(values.reasonCode && { reasonCode: values.reasonCode }),
      ...(shared && { confirmSharedStock: true }),
      ...(adding &&
        count &&
        each && {
          add: {
            pallets: count,
            quantity: each,
            ...(location && { locationCode: location }),
            ...(palletTypes.length > 0 &&
              values.palletType !== NO_PALLET_TYPE && { palletTypeCode: values.palletType }),
            ...(reference && { reference }),
            ...(job && { worksOrderNo: Number(job) }),
            ...(cost !== undefined && { unitCost: cost }),
          },
        }),
    });
    if (!saved) return;
    toast.success(`Adjusted ${part.partNo}`, {
      description: `Physical stock is now ${formatNumber(saved.value.physical)}.`,
    });
    onDone();
  };

  return (
    <StockForm
      title="Adjust pallet stock"
      hint={
        <>
          Set each pallet of <span className="font-mono">{part.partNo}</span> to what is on it (0
          empties it), and add new pallets. Every change goes into the stock audit with one reason,
          all together or not at all.
        </>
      }
      className="relative grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5"
      error={save.error}
      notice={sure.notice}
      onSave={adjust}
      onCancel={onDone}
      save="Save adjustment"
      disabled={save.busy}
    >
      {part.pallets.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Pallet</TableHead>
              <TableHead>Location</TableHead>
              {showTypes && <TableHead>Type</TableHead>}
              <TableHead>Reference</TableHead>
              <TableHead>Job</TableHead>
              <TableHead className="text-right">Now</TableHead>
              <TableHead className="w-32 text-right">New quantity</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {part.pallets.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="font-mono">{p.id}</TableCell>
                <TableCell>{p.locationCode}</TableCell>
                {showTypes && <TableCell>{text(p.palletTypeCode)}</TableCell>}
                <TableCell>{text(stockReference(p.reference))}</TableCell>
                <TableCell>{p.worksOrderNo ?? "Free"}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatNumber(p.quantity)}
                </TableCell>
                <TableCell>
                  <Input
                    aria-label={`New quantity for pallet ${p.id}`}
                    inputMode="decimal"
                    className="text-right"
                    value={quantities[p.id]?.text ?? String(p.quantity)}
                    onChange={(e) =>
                      setQuantities((q) => ({
                        ...q,
                        [p.id]: { text: e.target.value, was: p.quantity },
                      }))
                    }
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="text-muted-foreground text-sm">No stock on pallets: add some below.</p>
      )}

      <fieldset className="grid gap-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium">Add pallets</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <InputField
            id="add-count"
            label="Pallets"
            inputMode="numeric"
            placeholder="0"
            {...box("count")}
          />
          <InputField
            id="add-qty"
            label="Quantity on each"
            inputMode="decimal"
            placeholder="0"
            {...box("each")}
          />
          {locations.length > 1 ? (
            <FieldBox id="add-location" label="Location">
              <Choice
                value={location}
                onChange={(next) => put({ location: next })}
                options={placeOptions(locations).map((o) => [o.value, o.label])}
                none="Main warehouse"
                id="add-location"
                className="w-full"
              />
            </FieldBox>
          ) : (
            <div />
          )}
          <InputField
            id="add-reference"
            label="Reference"
            placeholder="Adjustment"
            {...box("reference")}
          />
          <InputField
            id="add-job"
            label="Allocate to job"
            reads="text"
            inputMode="numeric"
            placeholder="Free stock"
            {...box("job")}
          />
          {palletTypes.length > 0 && (
            <FieldBox id="add-pallet-type" label="Pallet type">
              <Choice
                {...pick("palletType")}
                options={palletTypeOptions(palletTypes).map((o) => [o.value, o.label])}
                id="add-pallet-type"
                className="w-full"
              />
            </FieldBox>
          )}
          {showCosts && (
            <InputField
              id="add-cost"
              label="Cost per unit"
              inputMode="decimal"
              placeholder={newPalletCostPlaceholder(part)}
              {...box("cost")}
            />
          )}
        </div>
      </fieldset>

      <StockDayField id="pallets-date" {...box("movedOn")} />

      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        {reasons.length > 0 ? (
          <FieldBox id="pallets-reason-code" label="Reason code">
            <Choice
              {...pick("reasonCode")}
              options={codeOptions(reasons).map((o) => [o.value, o.label])}
              none="None"
              id="pallets-reason-code"
              className="w-full"
            />
          </FieldBox>
        ) : null}
        <NoteField
          id="pallets-reason"
          label="Reason"
          className={reasons.length > 0 ? undefined : "sm:col-span-2"}
          placeholder="e.g. Recounted the bay"
          {...box("reason")}
        />
      </div>

      {shared && (
        <Field orientation="horizontal">
          <Checkbox
            id="pallets-confirm-shared"
            checked={values.confirmed}
            onCheckedChange={(checked) => put({ confirmed: checked === true })}
          />
          <FieldContent>
            <FieldLabel htmlFor="pallets-confirm-shared" className="font-normal">
              Confirm shared stock adjustment
            </FieldLabel>
            <FieldDescription>
              Board and bought-in parts are shared stock: any job may be counting on it.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
    </StockForm>
  );
}
