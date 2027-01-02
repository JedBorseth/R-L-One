import { isSharedStock, surprising } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { useDefaultLocation } from "@/components/app/use-my-defaults";
import { useListed } from "@/components/customers/code-choices";
import { FormDialog } from "@/components/customers/record-dialogs";
import { boxesFor } from "@/components/customers/record-form";
import { FieldBox } from "@/components/field-box";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { useAppForm } from "@/components/form";
import { useSure } from "@/components/sure";
import { Field, FieldLabel } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { formatNumber, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { palletTypesAtom } from "@/rpc/specs";
import {
  adjustStockAtom,
  locationCodesAtom,
  partPalletsAtom,
  reasonCodesAtom,
  stockKey,
} from "@/rpc/stock";
import {
  codeOptions,
  NO_PALLET_TYPE,
  newPalletCostPlaceholder,
  palletTypeOptions,
  placeOptions,
  type StockRow,
} from "./model";
import { PartPicker } from "./part-picker";
import { stockErrors } from "./rpc-errors";
import { movedOnPayload, STOCK_DATE_HINT, StockDate } from "./stock-date";
import { StockForm } from "./stock-form";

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
  /** A new pallet's pallet type; `NO_PALLET_TYPE` for none. */
  palletTypeCode: Schema.String,
  reference: Schema.String,
  job: Schema.String.check(Schema.isPattern(/^\d*$/, { message: "Enter a job number" })),
  movedOn: StockDate,
  /** A new pallet's cost per unit; blank takes the part's (a finished part's item's) cost. */
  unitCost: Schema.UndefinedOr(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "Enter a cost of 0 or more" })),
  ),
  confirmShared: Schema.Boolean,
  reasonCode: Schema.String,
  reasonText: Schema.String.check(
    Schema.isPattern(/\S.+\S/s, { message: "Say why the stock is changing" }),
  ),
});

interface AdjustStockValues extends Omit<typeof AdjustStockForm.Type, "quantity"> {
  readonly quantity: number | undefined;
}

const { Amount, Area, Select, Text, Tick } = boxesFor<AdjustStockValues>();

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
    <FormDialog open={open} onOpenChange={onOpenChange} className="gap-0 p-0 sm:max-w-[480px]">
      {(close) => <AdjustStockFormBody rows={rows} part={part} onDone={close} />}
    </FormDialog>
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
  const save = useSave(adjustStockAtom, [stockKey], stockErrors);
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
    const target = rows.find((r) => r.id === value.partId);
    const quantity = value.quantity ?? 0;
    const adding = value.direction === "add";
    const newPallet = value.palletId === NEW_PALLET;
    if (!adding && newPallet) return save.refuse("Choose the pallet to take the stock from.");
    const shared = target ? isSharedStock(target.kind) : false;
    if (shared && !value.confirmShared) {
      return save.refuse("Tick the box to confirm adjusting shared stock.");
    }
    save.refuse(null);
    // Taking off more than a pallet holds is refused; only adding can run away.
    const doubt = adding
      ? surprising(quantity, target?.physical ?? 0, (n) => `the ${n} in stock`)
      : null;
    if (!sure.ask(doubt)) return;
    const reference = value.reference.trim();
    const saved = await save.run({
      partId: value.partId,
      quantityDelta: adding ? quantity : -quantity,
      reasonText: value.reasonText.trim(),
      ...movedOnPayload(value.movedOn),
      ...(newPallet
        ? {
            ...(value.locationCode && { locationCode: value.locationCode }),
            ...(value.palletTypeCode !== NO_PALLET_TYPE && {
              palletTypeCode: value.palletTypeCode,
            }),
            ...(reference && { reference }),
            ...(value.job && { worksOrderNo: Number(value.job) }),
            ...(showCosts && value.unitCost !== undefined && { unitCost: value.unitCost }),
          }
        : { palletId: Number(value.palletId) }),
      ...(shared && { confirmSharedStock: true }),
      ...(value.reasonCode && { reasonCode: value.reasonCode }),
    });
    if (!saved) return;
    const pallet = saved.value;
    toast.success(
      `${adding ? "Added" : "Removed"} ${formatNumber(quantity)} ${target ? `× ${target.partNo}` : ""}`,
      {
        description: `Pallet #${pallet.id} now holds ${formatNumber(pallet.quantity)}.`,
        // Its tag still says the old count, or it has none yet.
        ...(pallet.partKind !== "board" &&
          pallet.quantity > 0 && {
            action: {
              label: "Load tag",
              onClick: () =>
                void navigate({ to: "/stock/load-tags", search: { pallets: String(pallet.id) } }),
            },
          }),
      },
    );
    onDone();
  });

  // A new pallet starts at the user's default location, else the default cost centre's,
  // once they load, unless someone has picked one already.
  const defaultLocation = useDefaultLocation();
  useEffect(() => {
    if (defaultLocation === undefined || form.getFieldValue("locationCode") !== "") return;
    form.setFieldValue("locationCode", defaultLocation, { dontUpdateMeta: true });
  }, [defaultLocation]);

  return (
    <form.AppForm>
      <StockForm
        title="Adjust stock"
        hint="Corrects the stock on a pallet. The change and its reason go into the stock audit."
        // Never wider than the dialog, however long the part's description: it is cut, whole on hover.
        formClass="min-w-0"
        className="grid grid-cols-1 gap-5 px-6 py-5"
        error={save.error}
        notice={sure.notice}
        onSave={() => form.handleSubmit()}
        onCancel={onDone}
        buttons={<form.SubmitButton>Save adjustment</form.SubmitButton>}
      >
        <form.Field name="partId">
          {(field) => (
            <FieldBox id="adjust-part" label="Part">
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
            </FieldBox>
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
              <Amount name="quantity" label="Quantity" min={0} step="any" placeholder="0" />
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
                <LocationField />
                <div className="grid gap-5 sm:grid-cols-2">
                  <Text name="reference" label="Pallet reference" placeholder="Adjustment" />
                  <Text
                    name="job"
                    reads="text"
                    label="Allocate to job"
                    placeholder="Free stock"
                    inputMode="numeric"
                  />
                  <PalletTypeField />
                  {showCosts && (
                    <Amount
                      name="unitCost"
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
                </div>
              </>
            ) : null
          }
        </form.Subscribe>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <Text
              name="movedOn"
              label="Date"
              type="date"
              max={todayIso()}
              description={STOCK_DATE_HINT}
            />
            <form.Subscribe selector={(s) => s.values.movedOn}>
              {(day) => <ClosedDateNote date={day} />}
            </form.Subscribe>
          </div>
          <ReasonCodeField />
        </div>

        <Area
          name="reasonText"
          label="Reason"
          description="Needed before you can save: it goes into the inventory audit."
          placeholder="e.g. Stock count found 40 more on the pallet"
          rows={2}
        />

        <form.Subscribe selector={(s) => s.values.partId}>
          {(partId) => {
            const target = rows.find((r) => r.id === partId);
            return target && isSharedStock(target.kind) ? (
              <Tick
                name="confirmShared"
                label="Confirm shared stock adjustment"
                description="Board and bought-in parts are shared stock: any job may be counting on it."
              />
            ) : null;
          }}
        </form.Subscribe>
      </StockForm>
    </form.AppForm>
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
  const pallets = useListed(partPalletsAtom(partId));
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
    <Select
      name="palletId"
      label="Pallet"
      placeholder={pallets.length === 0 ? "No pallets on hand" : "Choose a pallet"}
      options={options}
      description={
        direction === "remove" && pallets.length === 0
          ? "This part has no stock to remove."
          : undefined
      }
    />
  );
}

function LocationField() {
  const locations = useListed(locationCodesAtom);
  if (locations.length <= 1) return null;
  return (
    <Select
      name="locationCode"
      label="Location"
      none="Main warehouse"
      options={placeOptions(locations)}
    />
  );
}

/** A new pallet's pallet type, asked for once pallet types are set up. */
function PalletTypeField() {
  const types = useListed(palletTypesAtom);
  if (types.length === 0) return null;
  return <Select name="palletTypeCode" label="Pallet type" options={palletTypeOptions(types)} />;
}

function ReasonCodeField() {
  const reasons = useListed(reasonCodesAtom);
  if (reasons.length === 0) return null;
  return (
    <Select name="reasonCode" label="Reason code" none="None" options={codeOptions(reasons)} />
  );
}
