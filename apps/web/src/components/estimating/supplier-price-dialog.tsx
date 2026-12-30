import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { materialOptionLabel, type SupplierMaterial } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmButton, useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { PriceInput } from "@/components/price-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import { formatNumber } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import {
  deleteSupplierMaterialAtom,
  estimatingKey,
  materialsAtom,
  upsertSupplierMaterialAtom,
} from "@/rpc/estimating";
import { currenciesAtom, suppliersAtom } from "@/rpc/suppliers";
import { ServerError } from "./dialog-parts";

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
  transportCost: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isGreaterThanOrEqualTo(0, { message: "Transport can't be negative" }),
    ),
  ),
  contractPrices: Schema.Boolean,
  active: Schema.Boolean,
  bands: Schema.mutable(Schema.Array(Band)),
});

type BandValue = typeof Band.Type;

/** Each band starts one ft² above the previous band's upper limit; the first at 0. */
const bandFrom = (bands: ReadonlyArray<BandValue>, index: number) =>
  index === 0 ? 0 : (bands[index - 1]?.toFt2 ?? 0) + 1;

/**
 * The bands to save, or a sentence saying what is wrong with them. A blank upper limit on the
 * last band means "and above".
 */
export function bandsToSave(bands: ReadonlyArray<BandValue>):
  | {
      readonly ok: true;
      readonly bands: Array<{ fromFt2: number; toFt2: number; pricePerMsf: number }>;
    }
  | { readonly ok: false; readonly message: string } {
  const out: Array<{ fromFt2: number; toFt2: number; pricePerMsf: number }> = [];
  for (const [i, band] of bands.entries()) {
    const last = i === bands.length - 1;
    const toFt2 = band.toFt2 ?? (last ? OPEN_ENDED_FT2 : undefined);
    if (toFt2 === undefined) {
      return { ok: false, message: `Band ${i + 1}: enter the area it goes up to.` };
    }
    if (band.pricePerMsf === undefined || band.pricePerMsf < 0) {
      return { ok: false, message: `Band ${i + 1}: enter a price per 1000 ft².` };
    }
    const fromFt2 = i === 0 ? 0 : (out[i - 1]?.toFt2 ?? 0) + 1;
    if (toFt2 < fromFt2) {
      return {
        ok: false,
        message: `Band ${i + 1} must go above ${formatNumber(fromFt2 - 1)} ft².`,
      };
    }
    out.push({ fromFt2, toFt2, pricePerMsf: band.pricePerMsf });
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        {open && (
          <SupplierPriceFormBody
            price={price}
            materialId={materialId}
            supplierCode={supplierCode}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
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
  const upsert = useAtomSet(upsertSupplierMaterialAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteSupplierMaterialAtom, { mode: "promiseExit" });
  const canDelete = useAccess().canCall("deleteSupplierMaterial");
  const materials = AsyncResult.getOrElse(useAtomValue(materialsAtom({})), () => []);
  const currencies = AsyncResult.getOrElse(useAtomValue(currenciesAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  // Transport and band prices are costs: hidden, and never sent (so they keep their saved
  // values), without costs.view.
  const seeCosts = useAccess().can("costs.view");

  const initialCurrency = price?.currencyCode ?? "CAD";
  const fixedSupplier = price?.supplierCode ?? supplierCode;
  const fixedMaterial = price !== null;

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
      setServerError(null);
      const checked = seeCosts ? bandsToSave(value.bands) : { ok: true as const, bands: [] };
      if (!checked.ok) {
        setServerError(checked.message);
        return;
      }
      const fields = {
        supplierRef: value.supplierRef.trim(),
        currencyCode: value.currencyCode,
        ...(seeCosts ? { transportCost: value.transportCost ?? 0, bands: checked.bands } : {}),
        contractPrices: value.contractPrices,
        active: value.active,
      };
      const exit = await upsert({
        payload: {
          materialId: Number(value.materialId),
          supplierCode: value.supplierCode,
          ...(price
            ? changedFields(fields, {
                ...price,
                transportCost: price.transportCost ?? 0,
                bands: price.bands.map((b) => ({ ...b, pricePerMsf: b.pricePerMsf ?? 0 })),
              })
            : { create: true, ...fields }),
        },
        reactivityKeys: [estimatingKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Saved ${exit.value.grade} prices from ${exit.value.supplierCode}`);
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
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
  const currencyOptions = currencies.map((c) => ({
    value: c.code,
    label: c.description ? `${c.code} · ${c.description}` : c.code,
  }));
  if (!currencies.some((c) => c.code === initialCurrency)) {
    currencyOptions.unshift({ value: initialCurrency, label: initialCurrency });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>
          {price ? `${price.grade} from ${price.supplierCode}` : "Add supplier price"}
        </DialogTitle>
        <DialogDescription>
          Price per 1000 ft², by the area of board on the order.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        {!fixedMaterial && (
          <form.AppField name="materialId">
            {(f) => (
              <f.SelectField
                label="Board grade"
                placeholder="Choose a grade"
                options={materialOptions}
              />
            )}
          </form.AppField>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {!fixedSupplier && (
            <form.AppField name="supplierCode">
              {(f) => (
                <f.TextField
                  label="Supplier code"
                  placeholder="e.g. ZZMILL"
                  autoComplete="off"
                  transform={(v) => v.toUpperCase()}
                />
              )}
            </form.AppField>
          )}
          <form.AppField name="supplierRef">
            {(f) => <f.TextField label="Supplier's reference" autoComplete="off" />}
          </form.AppField>
          <form.AppField name="currencyCode">
            {(f) => <f.SelectField label="Currency" options={currencyOptions} />}
          </form.AppField>
          {seeCosts && (
            <form.AppField name="transportCost">
              {(f) => <f.NumberField label="Transport cost" min={0} step="any" twin={twin} />}
            </form.AppField>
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
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            className="tabular"
                            aria-label={`Band ${i + 1} up to ft²`}
                            placeholder={i === bands.length - 1 ? "and above" : undefined}
                            value={f.state.value ?? ""}
                            onChange={(e) =>
                              f.handleChange(
                                e.target.value === "" ? undefined : e.target.valueAsNumber,
                              )
                            }
                          />
                        )}
                      </form.Field>
                      <form.Field name={`bands[${i}].pricePerMsf`}>
                        {(f) => (
                          <PriceInput
                            twin={twin}
                            stacked
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            className="tabular"
                            aria-label={`Band ${i + 1} price per 1000 ft²`}
                            value={f.state.value ?? ""}
                            onChange={(e) =>
                              f.handleChange(
                                e.target.value === "" ? undefined : e.target.valueAsNumber,
                              )
                            }
                          />
                        )}
                      </form.Field>
                      <Button
                        type="button"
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
                      type="button"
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

        <form.AppField name="contractPrices">
          {(f) => (
            <f.CheckboxField
              label="Contract prices"
              description="These prices are agreed on a contract with the supplier, not taken from its list."
            />
          )}
        </form.AppField>
        {price && (
          <form.AppField name="active">
            {(f) => (
              <f.CheckboxField
                label="Active"
                description="Inactive prices stay on existing items but are no longer offered."
              />
            )}
          </form.AppField>
        )}
      </div>

      <ServerError message={serverError} />

      <DialogFooter>
        {price && canDelete && (
          <ConfirmButton
            type="button"
            variant="ghost"
            className="text-destructive sm:mr-auto"
            title={`Delete ${price.grade} from ${price.supplierCode}?`}
            description="The price and its area bands are removed. A price an item uses can't be deleted: make it inactive instead."
            confirmLabel="Delete price"
            onConfirm={async () => {
              const exit = await remove({
                payload: { id: price.id },
                reactivityKeys: [estimatingKey],
              });
              if (Exit.isSuccess(exit)) {
                toast.success(`Deleted ${price.grade} prices from ${price.supplierCode}`);
                onDone();
              }
              return exit;
            }}
          >
            <Trash2Icon />
            Delete
          </ConfirmButton>
        )}
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save prices</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
