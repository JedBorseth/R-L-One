import { useAtomValue } from "@effect/atom-react";
import { materialOptionLabel, type SupplierMaterial } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { type ChangeEvent, useEffect, useRef } from "react";
import { toast } from "sonner";
import { ConfirmButton, useDirtyDialog } from "@/components/confirm";
import { DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { ChoiceBox, NumberBox, TextBox, TickBox } from "@/components/setup/form-parts";
import { useConfirmed } from "@/components/setup/setup-parts";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { changedFields } from "@/lib/changed-fields";
import { formatNumber } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import {
  deleteSupplierMaterialAtom,
  estimatingKey,
  materialsAtom,
  upsertSupplierMaterialAtom,
} from "@/rpc/estimating";
import { currenciesAtom, suppliersAtom } from "@/rpc/suppliers";
import { blankOrFromZero, codeOptions, refused } from "./dialog-parts";

/** At most ten area breaks per grade and supplier. */
const MAX_BANDS = 10;
/** The top band's upper limit when staff leave it open-ended. */
const OPEN_ENDED_FT2 = 9_999_999;

const Band = Schema.Struct({
  toFt2: Schema.UndefinedOr(Schema.Number),
  pricePerMsf: Schema.UndefinedOr(Schema.Number),
});

const SupplierPriceForm = Schema.Struct({
  materialId: Schema.String.check(Schema.isMinLength(1, { message: "Choose a grade" })),
  supplierCode: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, {
      message: "Supplier codes are 1–10 letters and digits",
    }),
  ),
  supplierRef: Schema.String,
  currencyCode: Schema.String,
  transportCost: blankOrFromZero("Transport can't be negative"),
  contractPrices: Schema.Boolean,
  active: Schema.Boolean,
  bands: Schema.mutable(Schema.Array(Band)),
});

type BandValue = typeof Band.Type;
interface SavedBand {
  readonly fromFt2: number;
  readonly toFt2: number;
  readonly pricePerMsf: number;
}

/** What the two number boxes of a band share. */
const typedIn = (field: {
  readonly state: { readonly value: number | undefined };
  readonly handleChange: (value: number | undefined) => void;
}) => ({
  type: "number",
  inputMode: "decimal" as const,
  min: 0,
  step: "any",
  className: "tabular",
  value: field.state.value ?? "",
  onChange: (e: ChangeEvent<HTMLInputElement>) =>
    field.handleChange(e.target.value === "" ? undefined : e.target.valueAsNumber),
});

/** Each band starts one ft² above the previous band's upper limit; the first at 0. */
const bandFrom = (bands: ReadonlyArray<Pick<BandValue, "toFt2">>, index: number) =>
  index === 0 ? 0 : (bands[index - 1]?.toFt2 ?? 0) + 1;

/**
 * The bands to save, or a sentence saying what is wrong with them. A blank upper limit on the
 * last band means "and above".
 */
export function bandsToSave(
  bands: ReadonlyArray<BandValue>,
): { readonly ok: true; readonly bands: Array<SavedBand> } | ReturnType<typeof refused> {
  const out: Array<SavedBand> = [];
  for (const [i, { toFt2: typed, pricePerMsf }] of bands.entries()) {
    const toFt2 = typed ?? (i === bands.length - 1 ? OPEN_ENDED_FT2 : undefined);
    if (toFt2 === undefined) return refused(`Band ${i + 1}: enter the area it goes up to.`);
    if (pricePerMsf === undefined || pricePerMsf < 0) {
      return refused(`Band ${i + 1}: enter a price per 1000 ft².`);
    }
    const fromFt2 = bandFrom(out, i);
    if (toFt2 < fromFt2) {
      return refused(`Band ${i + 1} must go above ${formatNumber(fromFt2 - 1)} ft².`);
    }
    out.push({ fromFt2, toFt2, pricePerMsf });
  }
  return { ok: true, bands: out };
}

/**
 * What a supplier charges for a board grade: their reference, currency, transport cost and up
 * to ten area price bands (price per 1000 ft²). `price` edits an existing one; otherwise
 * `materialId` and `supplierCode` preselect the grade or fix the supplier.
 */
export function SupplierPriceDialog({
  open,
  onOpenChange,
  price,
  materialId,
  supplierCode,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly price: SupplierMaterial | null;
  readonly materialId?: number | undefined;
  readonly supplierCode?: string | undefined;
}) {
  return (
    <DialogFor on={open || null} onClose={() => onOpenChange(false)} className="sm:max-w-[560px]">
      {() => (
        <SupplierPriceFormBody
          price={price}
          materialId={materialId}
          supplierCode={supplierCode}
          onDone={() => onOpenChange(false)}
        />
      )}
    </DialogFor>
  );
}

function SupplierPriceFormBody({
  price,
  materialId,
  supplierCode,
  onDone,
}: {
  readonly price: SupplierMaterial | null;
  readonly materialId: number | undefined;
  readonly supplierCode: string | undefined;
  readonly onDone: () => void;
}) {
  const save = useSave(upsertSupplierMaterialAtom, [estimatingKey]);
  const remove = useConfirmed(deleteSupplierMaterialAtom, [estimatingKey]);
  const canDelete = useAccess().canCall("deleteSupplierMaterial");
  const materials = AsyncResult.getOrElse(useAtomValue(materialsAtom({})), () => []);
  const currencies = AsyncResult.getOrElse(useAtomValue(currenciesAtom), () => []);
  // Transport and band prices are costs: hidden, and never sent (so they keep their saved
  // values), without costs.view.
  const seeCosts = useAccess().can("costs.view");

  const initialCurrency = price?.currencyCode ?? "CAD";
  const fixedSupplier = price?.supplierCode ?? supplierCode;

  const form = useAppForm({
    defaultValues: {
      materialId: String(price?.materialId ?? materialId ?? ""),
      supplierCode: fixedSupplier ?? "",
      supplierRef: price?.supplierRef ?? "",
      currencyCode: initialCurrency,
      transportCost: price?.transportCost ?? undefined,
      contractPrices: price?.contractPrices ?? false,
      active: price?.active ?? true,
      bands: (price?.bands.map((b) => ({
        toFt2: b.toFt2,
        pricePerMsf: b.pricePerMsf ?? undefined,
      })) ?? [{ toFt2: undefined, pricePerMsf: undefined }]) as Array<BandValue>,
    },
    validators: { onChange: Schema.toStandardSchemaV1(SupplierPriceForm) },
    onSubmit: async ({ value }) => {
      const checked = seeCosts ? bandsToSave(value.bands) : { ok: true as const, bands: [] };
      if (!checked.ok) return save.refuse(checked.message);
      const fields = {
        supplierRef: value.supplierRef.trim(),
        currencyCode: value.currencyCode,
        ...(seeCosts ? { transportCost: value.transportCost ?? 0, bands: checked.bands } : {}),
        contractPrices: value.contractPrices,
        active: value.active,
      };
      const saved = await save.run({
        materialId: Number(value.materialId),
        supplierCode: value.supplierCode,
        ...(price
          ? changedFields(fields, {
              ...price,
              transportCost: price.transportCost ?? 0,
              bands: price.bands.map((b) => ({ ...b, pricePerMsf: b.pricePerMsf ?? 0 })),
            })
          : { create: true, ...fields }),
      });
      if (!saved) return;
      toast.success(`Saved ${saved.value.grade} prices from ${saved.value.supplierCode}`);
      onDone();
    },
  });

  useDirtyDialog(useFormDirty(form));

  // A new price starts in the supplier's own currency, until another is chosen.
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []);
  const pricesIn = useStore(form.store, (s) => s.values.currencyCode);
  const typedSupplier = useStore(form.store, (s) => s.values.supplierCode);
  const theirCurrency = suppliers.find((s) => s.code === typedSupplier)?.currencyCode;
  const filledCurrency = useRef(initialCurrency);
  useEffect(() => {
    if (price !== null || theirCurrency === undefined) return;
    if (form.getFieldValue("currencyCode") === filledCurrency.current) {
      form.setFieldValue("currencyCode", theirCurrency);
    }
    filledCurrency.current = theirCurrency;
  }, [form, price, theirCurrency]);

  const twin = cadTwin(useCadRates().buying({ currencyCode: pricesIn }));

  const materialOptions = materials.map((m) => ({
    value: String(m.id),
    label: materialOptionLabel(m),
  }));
  if (price && !materials.some((m) => m.id === price.materialId)) {
    materialOptions.unshift({ value: String(price.materialId), label: price.grade });
  }
  const currencyOptions = codeOptions(currencies, initialCurrency);

  return (
    <form onSubmit={submits(() => form.handleSubmit())} className="grid gap-5">
      <DialogHead
        title={price ? `${price.grade} from ${price.supplierCode}` : "Add supplier price"}
      >
        Price per 1000 ft², by the area of board on the order.
      </DialogHead>

      <div className="grid gap-4">
        {!price && (
          <ChoiceBox
            of={form}
            name="materialId"
            label="Board grade"
            placeholder="Choose a grade"
            options={materialOptions}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {!fixedSupplier && (
            <TextBox
              of={form}
              name="supplierCode"
              label="Supplier code"
              placeholder="e.g. ZZMILL"
              autoComplete="off"
              transform={(v) => v.toUpperCase()}
            />
          )}
          <TextBox of={form} name="supplierRef" label="Supplier's reference" autoComplete="off" />
          <ChoiceBox of={form} name="currencyCode" label="Currency" options={currencyOptions} />
          {seeCosts && (
            <NumberBox
              of={form}
              name="transportCost"
              label="Transport cost"
              min={0}
              step="any"
              twin={twin}
            />
          )}
        </div>

        {seeCosts && (
          <form.Field name="bands" mode="array">
            {(bandsField) => {
              const bands = bandsField.state.value;
              return (
                <fieldset className="grid gap-2">
                  <legend className="mb-2 text-sm font-medium">Price by order area</legend>
                  {bands.length > 0 && (
                    <div className="text-muted-foreground grid grid-cols-[1fr_1fr_1.2fr_2rem] gap-2 text-xs">
                      <span>From ft²</span>
                      <span>Up to ft²</span>
                      <span>Price / 1000 ft²</span>
                      <span />
                    </div>
                  )}
                  {bands.map((_, i) => (
                    // Bands have no identity of their own: their position is what they are.
                    <div key={i} className="grid grid-cols-[1fr_1fr_1.2fr_2rem] items-center gap-2">
                      <span className="tabular text-muted-foreground px-3 text-sm">
                        {formatNumber(bandFrom(bands, i))}
                      </span>
                      <form.Field name={`bands[${i}].toFt2`}>
                        {(f) => (
                          <Input
                            aria-label={`Band ${i + 1} up to ft²`}
                            placeholder={i === bands.length - 1 ? "and above" : undefined}
                            {...typedIn(f)}
                          />
                        )}
                      </form.Field>
                      <form.Field name={`bands[${i}].pricePerMsf`}>
                        {(f) => (
                          <PriceInput
                            twin={twin}
                            aria-label={`Band ${i + 1} price per 1000 ft²`}
                            {...typedIn(f)}
                          />
                        )}
                      </form.Field>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove band ${i + 1}`}
                        onClick={() => bandsField.removeValue(i)}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  ))}
                  {bands.length === 0 && (
                    <p className="text-muted-foreground text-sm">No prices entered.</p>
                  )}
                  {bands.length < MAX_BANDS && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="justify-self-start"
                      onClick={() =>
                        bandsField.pushValue({ toFt2: undefined, pricePerMsf: undefined })
                      }
                    >
                      <PlusIcon />
                      Add band
                    </Button>
                  )}
                </fieldset>
              );
            }}
          </form.Field>
        )}

        <TickBox
          of={form}
          name="contractPrices"
          label="Contract prices"
          description="These prices are agreed on a contract with the supplier, not taken from its list."
        />
        {price && (
          <TickBox
            of={form}
            name="active"
            label="Active"
            description="Inactive prices stay on existing items but are no longer offered."
          />
        )}
      </div>

      <Refusal message={save.error} />

      <DialogFooter>
        {price && canDelete && (
          <ConfirmButton
            type="button"
            variant="ghost"
            className="text-destructive sm:mr-auto"
            title={`Delete ${price.grade} from ${price.supplierCode}?`}
            description="The price and its area bands are removed. A price an item uses can't be deleted: make it inactive instead."
            confirmLabel="Delete price"
            onConfirm={() =>
              remove(
                { id: price.id },
                `Deleted ${price.grade} prices from ${price.supplierCode}`,
                onDone,
              )
            }
          >
            <Trash2Icon />
            Delete
          </ConfirmButton>
        )}
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save prices</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
