import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { isSharedStock } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useDefaultLocation } from "@/components/app/use-my-defaults";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { useAppForm } from "@/components/form";
import { useSure } from "@/components/sure";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { formatNumber, todayIso } from "@/lib/format";
import { surprising } from "@/lib/surprising";
import { palletTypesAtom } from "@/rpc/specs";
import {
  adjustStockAtom,
  locationCodesAtom,
  partPalletsAtom,
  reasonCodesAtom,
  stockKey,
} from "@/rpc/stock";
import { FormAlert } from "./form-alert";
import {
  NO_PALLET_TYPE,
  newPalletCostPlaceholder,
  palletTypeOptions,
  type StockRow,
} from "./model";
import { PartPicker } from "./part-picker";
import { mutationErrorMessage } from "./rpc-errors";
import { movedOnPayload, STOCK_DATE_HINT, StockDate } from "./stock-date";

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
  palletTypeCode: Schema.String,
  reference: Schema.String,
  job: Schema.String.check(Schema.isPattern(/^\d*$/, { message: "Enter a job number" })),
  movedOn: StockDate,
  unitCost: Schema.UndefinedOr(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "Enter a cost of 0 or more" })),
  ),
  confirmShared: Schema.Boolean,
  reasonCode: Schema.String,
  reasonText: Schema.String.check(
    Schema.isPattern(/\S.+\S/s, { message: "Say why the stock is changing" }),
  ),
});

interface AdjustStockValues {
  partId: number;
  direction: "add" | "remove";
  quantity: number | undefined;
  palletId: string;
  locationCode: string;
  /** A new pallet's pallet type; `NO_PALLET_TYPE` for none. */
  palletTypeCode: string;
  reference: string;
  job: string;
  movedOn: string;
  /** A new pallet's cost per unit; blank takes the part's (a finished part's item's) cost. */
  unitCost: number | undefined;
  confirmShared: boolean;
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
  const showCosts = useAccess().can("costs.view");
  const navigate = useNavigate();
  const adjust = useAtomSet(adjustStockAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const sure = useSure();

  const defaultValues: AdjustStockValues = {
    partId: part?.id ?? 0,
    direction: "add",
    quantity: undefined,
    palletId: NEW_PALLET,
    locationCode: "",
    palletTypeCode: NO_PALLET_TYPE,
    reference: "",
    job: "",
    movedOn: todayIso(),
    unitCost: undefined,
    confirmShared: false,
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
    const shared = target ? isSharedStock(target.kind) : false;
    if (shared && !value.confirmShared) {
      setServerError("Tick the box to confirm adjusting shared stock.");
      return;
    }
    // Taking off more than a pallet holds is refused; only adding can run away.
    const doubt =
      value.direction === "add"
        ? surprising(quantity, target?.physical ?? 0, (n) => `the ${n} in stock`)
        : null;
    if (!sure.ask(doubt)) return;
    const reference = value.reference.trim();
    const exit = await adjust({
      payload: {
        partId: value.partId,
        quantityDelta: value.direction === "add" ? quantity : -quantity,
        reasonText: value.reasonText.trim(),
        ...movedOnPayload(value.movedOn),
        ...(newPallet ? {} : { palletId: Number(value.palletId) }),
        ...(newPallet && value.locationCode ? { locationCode: value.locationCode } : {}),
        ...(newPallet && value.palletTypeCode !== NO_PALLET_TYPE
          ? { palletTypeCode: value.palletTypeCode }
          : {}),
        ...(newPallet && reference ? { reference } : {}),
        ...(newPallet && value.job ? { worksOrderNo: Number(value.job) } : {}),
        ...(newPallet && showCosts && value.unitCost !== undefined
          ? { unitCost: value.unitCost }
          : {}),
        ...(shared ? { confirmSharedStock: true } : {}),
        ...(value.reasonCode ? { reasonCode: value.reasonCode } : {}),
      },
      reactivityKeys: [stockKey],
    });
    if (Exit.isSuccess(exit)) {
      const verb = value.direction === "add" ? "Added" : "Removed";
      toast.success(`${verb} ${formatNumber(quantity)} ${target ? `× ${target.partNo}` : ""}`, {
        description: `Pallet #${exit.value.id} now holds ${formatNumber(exit.value.quantity)}.`,
        // Its tag still says the old count, or it has none yet.
        ...(exit.value.partKind !== "board" && exit.value.quantity > 0
          ? {
              action: {
                label: "Load tag",
                onClick: () =>
                  void navigate({
                    to: "/stock/load-tags",
                    search: { pallets: String(exit.value.id) },
                  }),
              },
            }
          : {}),
      });
      onDone();
    } else {
      setServerError(mutationErrorMessage(exit.cause));
    }
  });

  // A new pallet starts at the user's default location, else the default cost centre's,
  // once they load, unless someone has picked one already.
  const defaultLocation = useDefaultLocation();
  useEffect(() => {
    if (defaultLocation === undefined || form.getFieldValue("locationCode") !== "") return;
    form.setFieldValue("locationCode", defaultLocation, { dontUpdateMeta: true });
  }, [defaultLocation]);

  return (
    // Never wider than the dialog, however long the part's description: it is cut, whole on hover.
    <form
      className="min-w-0"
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

      <div className="grid grid-cols-1 gap-5 px-6 py-5">
        <form.Field name="partId">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="adjust-part">Part</FieldLabel>
              <PartPicker
                id="adjust-part"
                parts={rows}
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

        <form.Subscribe
          selector={(s) => [s.values.palletId === NEW_PALLET, s.values.partId] as const}
        >
          {([newPallet, partId]) =>
            newPallet ? (
              <>
                <LocationField form={form} />
                <div className="grid gap-5 sm:grid-cols-2">
                  <form.AppField name="reference">
                    {(f) => <f.TextField label="Pallet reference" placeholder="Adjustment" />}
                  </form.AppField>
                  <form.AppField name="job">
                    {(f) => (
                      <f.TextField
                        reads="text"
                        label="Allocate to job"
                        placeholder="Free stock"
                        inputMode="numeric"
                      />
                    )}
                  </form.AppField>
                  <PalletTypeField form={form} />
                  {showCosts && (
                    <form.AppField name="unitCost">
                      {(f) => (
                        <f.NumberField
                          label="Cost per unit"
                          min={0}
                          step="any"
                          placeholder={newPalletCostPlaceholder(
                            rows.find((r) => r.id === partId)?.part ?? {
                              specVersionId: null,
                              sheetCost: null,
                            },
                          )}
                        />
                      )}
                    </form.AppField>
                  )}
                </div>
              </>
            ) : null
          }
        </form.Subscribe>

        <div className="grid gap-5 sm:grid-cols-2">
          <form.AppField name="movedOn">
            {(f) => (
              <div className="grid content-start gap-1.5">
                <f.TextField
                  label="Date"
                  type="date"
                  max={todayIso()}
                  description={STOCK_DATE_HINT}
                />
                <form.Subscribe selector={(s) => s.values.movedOn}>
                  {(day) => <ClosedDateNote date={day} />}
                </form.Subscribe>
              </div>
            )}
          </form.AppField>
          <ReasonCodeField form={form} />
        </div>

        <form.AppField name="reasonText">
          {(f) => (
            <f.TextareaField
              label="Reason"
              description="Needed before you can save: it goes into the inventory audit."
              placeholder="e.g. Stock count found 40 more on the pallet"
              rows={2}
            />
          )}
        </form.AppField>

        <form.Subscribe selector={(s) => s.values.partId}>
          {(partId) => {
            const target = rows.find((r) => r.id === partId);
            return target && isSharedStock(target.kind) ? (
              <form.AppField name="confirmShared">
                {(f) => (
                  <f.CheckboxField
                    label="Confirm shared stock adjustment"
                    description="Board and bought-in parts are shared stock: any job may be counting on it."
                  />
                )}
              </form.AppField>
            ) : null;
          }}
        </form.Subscribe>

        <FormAlert message={serverError} />
        {sure.notice}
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
      label: `#${p.id} · ${formatNumber(p.quantity)} · ${p.locationCode}${p.worksOrderNo ? ` · Job ${p.worksOrderNo}` : ""}`,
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

/** A new pallet's pallet type, asked for once pallet types are set up. */
function PalletTypeField({ form }: { readonly form: AdjustForm }) {
  const types = AsyncResult.getOrElse(useAtomValue(palletTypesAtom), () => []);
  if (types.length === 0) return null;
  return (
    <form.AppField name="palletTypeCode">
      {(f) => <f.SelectField label="Pallet type" options={palletTypeOptions(types)} />}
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
