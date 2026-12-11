import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, CheckIcon, ChevronsUpDownIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  adjustStockAtom,
  locationCodesAtom,
  partPalletsAtom,
  reasonCodesAtom,
  stockKey,
} from "@/rpc/stock";
import type { StockRow } from "./model";
import { mutationErrorMessage } from "./rpc-errors";

const NEW_PALLET = "new";

const AdjustStockForm = Schema.Struct({
  partId: Schema.Number.annotate({ message: "Choose a part" }).check(
    Schema.isGreaterThan(0, { message: "Choose a part" }),
  ),
  direction: Schema.Literals(["add", "remove"]),
  quantity: Schema.Number.annotate({ message: "Enter a quantity" }).check(
    Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
  ),
  palletId: Schema.String,
  locationCode: Schema.String,
  reasonCode: Schema.String,
  reasonText: Schema.String.check(
    Schema.isTrimmed({ message: "Remove the leading or trailing spaces" }),
    Schema.isMinLength(3, { message: "Say why the stock is changing" }),
  ),
});

interface AdjustStockValues {
  partId: number;
  direction: "add" | "remove";
  quantity: number | undefined;
  palletId: string;
  locationCode: string;
  reasonCode: string;
  reasonText: string;
}

/**
 * Add stock (onto a pallet or a new one) or take it off a pallet, with a reason that goes
 * into the stock audit. `part` preselects the part when opened from its sheet.
 */
export function AdjustStockDialog({
  open,
  onOpenChange,
  rows,
  part,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly rows: ReadonlyArray<StockRow>;
  readonly part: StockRow | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[480px]">
        {open && <AdjustStockFormBody rows={rows} part={part} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AdjustStockFormBody({
  rows,
  part,
  onDone,
}: {
  readonly rows: ReadonlyArray<StockRow>;
  readonly part: StockRow | null;
  readonly onDone: () => void;
}) {
  const adjust = useAtomSet(adjustStockAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);

  const defaultValues: AdjustStockValues = {
    partId: part?.id ?? 0,
    direction: "add",
    quantity: undefined,
    palletId: NEW_PALLET,
    locationCode: "",
    reasonCode: "",
    reasonText: "",
  };

  const form = useAdjustStockForm(defaultValues, async (value) => {
    setServerError(null);
    const target = rows.find((r) => r.id === value.partId);
    const quantity = value.quantity ?? 0;
    const newPallet = value.palletId === NEW_PALLET;
    if (value.direction === "remove" && newPallet) {
      setServerError("Choose the pallet to take the stock from.");
      return;
    }
    const exit = await adjust({
      payload: {
        partId: value.partId,
        quantityDelta: value.direction === "add" ? quantity : -quantity,
        reasonText: value.reasonText,
        ...(newPallet ? {} : { palletId: Number(value.palletId) }),
        ...(newPallet && value.locationCode ? { locationCode: value.locationCode } : {}),
        ...(value.reasonCode ? { reasonCode: value.reasonCode } : {}),
      },
      reactivityKeys: [stockKey],
    });
    if (Exit.isSuccess(exit)) {
      const verb = value.direction === "add" ? "Added" : "Removed";
      toast.success(`${verb} ${formatNumber(quantity)} ${target ? `× ${target.partNo}` : ""}`, {
        description: `Pallet #${exit.value.id} now holds ${formatNumber(exit.value.quantity)}.`,
      });
      onDone();
    } else {
      setServerError(mutationErrorMessage(exit.cause));
    }
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Adjust stock</DialogTitle>
        <DialogDescription>
          Corrects the stock on a pallet. The change and its reason go into the stock audit.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
        <form.Field name="partId">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="adjust-part">Part</FieldLabel>
              <PartPicker
                rows={rows}
                value={field.state.value}
                onChange={(id) => {
                  field.handleChange(id);
                  form.setFieldValue("palletId", NEW_PALLET);
                  form.setFieldValue("direction", "add");
                }}
              />
            </Field>
          )}
        </form.Field>

        <form.Field name="direction">
          {(field) => (
            <Field>
              <FieldLabel>Change</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                className="w-full"
                value={field.state.value}
                onValueChange={(v) => {
                  if (v !== "add" && v !== "remove") return;
                  field.handleChange(v);
                  if (v === "add") form.setFieldValue("palletId", NEW_PALLET);
                }}
              >
                <ToggleGroupItem value="add" className="flex-1" aria-label="Add stock">
                  <PlusIcon />
                  Add stock
                </ToggleGroupItem>
                <ToggleGroupItem value="remove" className="flex-1" aria-label="Remove stock">
                  <MinusIcon />
                  Remove stock
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>
          )}
        </form.Field>

        <form.Subscribe selector={(s) => [s.values.partId, s.values.direction] as const}>
          {([partId, direction]) => (
            <div className="grid gap-5 sm:grid-cols-2">
              <form.AppField name="quantity">
                {(f) => <f.NumberField label="Quantity" min={0} step="any" placeholder="0" />}
              </form.AppField>
              {partId > 0 ? (
                <PalletField partId={partId} direction={direction} form={form} />
              ) : (
                <div />
              )}
            </div>
          )}
        </form.Subscribe>

        <form.Subscribe selector={(s) => s.values.palletId === NEW_PALLET}>
          {(newPallet) => (newPallet ? <LocationField form={form} /> : null)}
        </form.Subscribe>

        <ReasonCodeField form={form} />

        <form.AppField name="reasonText">
          {(f) => (
            <f.TextareaField
              label="Reason"
              placeholder="e.g. Stock count found 40 more on the pallet"
              rows={2}
            />
          )}
        </form.AppField>

        {serverError && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {serverError}
          </div>
        )}
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save adjustment</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

function useAdjustStockForm(
  defaultValues: AdjustStockValues,
  onSubmit: (value: AdjustStockValues) => Promise<void>,
) {
  return useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(AdjustStockForm) },
    onSubmit: ({ value }) => onSubmit(value),
  });
}

type AdjustForm = ReturnType<typeof useAdjustStockForm>;

function PalletField({
  partId,
  direction,
  form,
}: {
  readonly partId: number;
  readonly direction: "add" | "remove";
  readonly form: AdjustForm;
}) {
  const pallets = AsyncResult.getOrElse(useAtomValue(partPalletsAtom(partId)), () => []);
  const firstPallet = pallets[0]?.id;
  // Removing stock needs a pallet: preselect the first one instead of "New pallet".
  useEffect(() => {
    if (direction !== "remove" || firstPallet === undefined) return;
    if (form.getFieldValue("palletId") === NEW_PALLET) {
      form.setFieldValue("palletId", String(firstPallet));
    }
  }, [direction, firstPallet, form]);
  const options = [
    ...(direction === "add" ? [{ value: NEW_PALLET, label: "New pallet" }] : []),
    ...pallets.map((p) => ({
      value: String(p.id),
      label: `#${p.id} · ${formatNumber(p.quantity)}${p.worksOrderNo ? ` · Job ${p.worksOrderNo}` : ""}`,
    })),
  ];
  return (
    <form.AppField name="palletId">
      {(f) => (
        <f.SelectField
          label="Pallet"
          placeholder={pallets.length === 0 ? "No pallets on hand" : "Choose a pallet"}
          options={options}
          description={
            direction === "remove" && pallets.length === 0
              ? "This part has no stock to remove."
              : undefined
          }
        />
      )}
    </form.AppField>
  );
}

function LocationField({ form }: { readonly form: AdjustForm }) {
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  if (locations.length <= 1) return null;
  return (
    <form.AppField name="locationCode">
      {(f) => (
        <f.SelectField
          label="Location"
          placeholder="Main warehouse"
          options={locations.map((l) => ({ value: l.code, label: l.description || l.code }))}
        />
      )}
    </form.AppField>
  );
}

function ReasonCodeField({ form }: { readonly form: AdjustForm }) {
  const reasons = AsyncResult.getOrElse(useAtomValue(reasonCodesAtom), () => []);
  if (reasons.length === 0) return null;
  return (
    <form.AppField name="reasonCode">
      {(f) => (
        <f.SelectField
          label="Reason code"
          placeholder="None"
          options={reasons.map((r) => ({
            value: r.code,
            label: r.description ? `${r.code} · ${r.description}` : r.code,
          }))}
        />
      )}
    </form.AppField>
  );
}

/** A searchable part chooser. */
function PartPicker({
  rows,
  value,
  onChange,
}: {
  readonly rows: ReadonlyArray<StockRow>;
  readonly value: number;
  readonly onChange: (id: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = rows.find((r) => r.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id="adjust-part"
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-auto min-h-9 w-full justify-between px-3 py-1.5 font-normal"
        >
          {selected ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="font-mono text-[12.5px] font-medium">{selected.partNo}</span>
              <span className="text-muted-foreground truncate text-sm">{selected.description}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">Choose a part…</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command>
          <CommandInput placeholder="Search part no. or description…" />
          <CommandList>
            <CommandEmpty>No parts match.</CommandEmpty>
            <CommandGroup>
              {rows.map((r) => (
                <CommandItem
                  key={r.id}
                  value={`${r.partNo} ${r.description}`}
                  onSelect={() => {
                    onChange(r.id);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", r.id === value ? "opacity-100" : "opacity-0")}
                  />
                  <span className="font-mono text-[12.5px] font-medium">{r.partNo}</span>
                  <span className="text-muted-foreground truncate">{r.description}</span>
                  <span className="text-muted-foreground ml-auto text-xs tabular">
                    {formatNumber(r.physical)}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
