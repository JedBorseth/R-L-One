import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type CustomerPrice,
  keptPriceEach,
  shownPriceEach,
} from "@rl-one/domain";
import { type AnyFieldApi, useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { MapPinIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { RaisedPricesNote } from "@/components/specs/break-price";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { afterPress } from "@/lib/after-press";
import { useCadRates } from "@/lib/cad-rates";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import {
  customerPricesKey,
  priceCurrenciesAtom,
  setCustomerPriceBandsAtom,
} from "@/rpc/customer-prices";
import { deliveryAddressesAtom } from "@/rpc/customers";

const MAX_BANDS = 10;

const BandForm = Schema.Struct({
  fromQty: Schema.Number.annotate({ message: "Enter the quantity each price starts at" }).check(
    Schema.isInt({ message: "Quantities are whole numbers" }),
    Schema.isGreaterThanOrEqualTo(0, { message: "Quantities can't be negative" }),
  ),
  priceEach: Schema.Number.annotate({ message: "Enter a price for every band" }).check(
    Schema.isGreaterThanOrEqualTo(0, { message: "Prices can't be negative" }),
  ),
});

const EditPricesForm = Schema.Struct({
  description: Schema.String,
  currencyCode: Schema.String,
  live: Schema.Boolean,
  bands: Schema.mutable(Schema.Array(BandForm)).check(
    Schema.isMinLength(1, { message: "Add at least one price band" }),
    Schema.makeFilter(
      (bands: ReadonlyArray<{ readonly fromQty: number }>) =>
        new Set(bands.map((b) => b.fromQty)).size === bands.length,
      { message: "Each band needs a different starting quantity" },
    ),
  ),
  reason: Schema.String.check(
    Schema.isTrimmed({ message: "Remove the leading or trailing spaces" }),
    Schema.isMinLength(3, { message: "Say why the prices are changing" }),
  ),
});

interface EditPricesValues {
  description: string;
  currencyCode: string;
  live: boolean;
  bands: Array<{ fromQty: number | undefined; priceEach: number | undefined }>;
  reason: string;
}

export const deliverToLabel = (price: CustomerPrice) =>
  price.deliveryAddressId === null
    ? "Default"
    : `#${price.deliveryAddressNumber ?? "?"}${price.deliveryAddressName ? ` ${price.deliveryAddressName}` : ""}`;

const formName = (isDeliverTo: boolean) => (isDeliverTo ? "Deliver-to price" : "Edit prices");

/** With `deliverTo`, a new list for one of their addresses, starting from the default's bands. */
export function EditPricesButton({
  price,
  deliverTo = false,
}: {
  readonly price: CustomerPrice;
  readonly deliverTo?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const name = formName(deliverTo);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 compact:h-6 compact:px-2 compact:text-xs"
          aria-label={`${name} for ${price.partNo}`}
        >
          {deliverTo ? <MapPinIcon /> : <PencilIcon />}
          {name}
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
        {open && (
          <EditPricesFormBody
            price={price}
            deliverTo={deliverTo ? {} : undefined}
            onDone={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function EditPricesDialog({
  price,
  onClose,
}: {
  readonly price: CustomerPrice | null;
  readonly onClose: () => void;
}) {
  return (
    <DialogFor on={price} onClose={onClose} className="gap-0 p-0 sm:max-w-[520px]">
      {(shown) => <EditPricesFormBody price={shown} onDone={onClose} />}
    </DialogFor>
  );
}

/** With `deliverTo`, saves a list for that address, or one picked here, starting from `price`. */
export function EditPricesFormBody({
  price,
  deliverTo,
  onDone,
}: {
  readonly price: CustomerPrice;
  readonly deliverTo?: { readonly addressId?: number; readonly addressLabel?: string } | undefined;
  readonly onDone: () => void;
}) {
  const save = useSave(setCustomerPriceBandsAtom, [customerPricesKey]);
  const currencies = AsyncResult.getOrElse(useAtomValue(priceCurrenciesAtom), () => []);
  const addresses = AsyncResult.getOrElse(
    useAtomValue(deliveryAddressesAtom(price.customerCode as CustomerCode)),
    () => [],
  ).filter((a) => a.active);
  const [addressId, setAddressId] = useState<number | undefined>(deliverTo?.addressId);
  const deliveryAddressId = deliverTo ? (addressId ?? null) : price.deliveryAddressId;

  const defaultValues: EditPricesValues = {
    description: price.description,
    currencyCode: price.currencyCode,
    live: deliverTo ? true : price.live,
    bands:
      price.bands.length > 0
        ? price.bands.map((b) => ({
            fromQty: b.fromQty,
            priceEach: shownPriceEach(b.priceEach, price.priceUnitPer),
          }))
        : [{ fromQty: 0, priceEach: undefined }],
    reason: "",
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(EditPricesForm) },
    onSubmit: async ({ value }) => {
      if (deliverTo && deliveryAddressId === null) {
        save.refuse("Choose the delivery address this price is for.");
        return;
      }
      const saved = await save.run({
        customerCode: price.customerCode,
        partId: price.partId,
        // Part of the list's key: send it unchanged so the same list is updated.
        customerPartNo: price.customerPartNo,
        deliveryAddressId,
        description: value.description.trim(),
        ...(value.currencyCode ? { currencyCode: value.currencyCode } : {}),
        live: value.live,
        bands: value.bands.map((b) => ({
          fromQty: b.fromQty ?? 0,
          priceEach: keptPriceEach(
            b.priceEach ?? 0,
            price.bands.map((p) => p.priceEach),
            price.priceUnitPer,
          ),
        })),
        reason: value.reason,
      });
      if (!saved) return;
      const count = saved.value.bands.length;
      toast.success(`Prices saved for ${price.partNo}`, {
        description: `${price.customerCode} · ${count} price ${count === 1 ? "band" : "bands"}`,
      });
      onDone();
    },
  });

  const { selling } = useCadRates();
  const currencyCode = useStore(form.store, (s) => s.values.currencyCode);
  const currencyOptions = [
    ...currencies.map((c) => ({
      value: c.code,
      label: c.description ? `${c.code} · ${c.description}` : c.code,
    })),
    // Keep a code that's no longer in the table selectable.
    ...(price.currencyCode && !currencies.some((c) => c.code === price.currencyCode)
      ? [{ value: price.currencyCode, label: price.currencyCode }]
      : []),
  ];

  return (
    <form noValidate onSubmit={submits(() => form.handleSubmit())}>
      <DialogHead
        framed
        title={
          <>
            {formName(deliverTo !== undefined)} for {price.partNo}
          </>
        }
      >
        {price.customerCode}
        {price.customerPartNo ? ` · Customer part ${price.customerPartNo}` : ""}
        {!deliverTo && price.deliveryAddressId !== null
          ? ` · Deliver to ${deliverToLabel(price)}`
          : ""}
        .{" "}
        {deliverTo || price.deliveryAddressId !== null
          ? "Orders delivered to this address take their price from these bands, before the customer's default prices."
          : price.startedByOrder
            ? "The first order's price, kept for reference: repeat orders take the item's quantity breaks. Save it to make it the price agreed with this customer, which goes before the breaks except at exactly a break's quantity."
            : "Repeat orders take their price from these bands while the list is live, and every change is kept in the price history."}
      </DialogHead>

      <div className="relative grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
        {deliverTo &&
          (deliverTo.addressId !== undefined ? (
            <p className="text-sm">
              Deliver to <span className="font-medium">{deliverTo.addressLabel}</span>
            </p>
          ) : (
            <div className="grid gap-1.5">
              <span className="text-sm font-medium" id="deliver-to-label">
                Deliver to
              </span>
              <Choice
                value={addressId === undefined ? "" : String(addressId)}
                onChange={(value) => setAddressId(Number(value))}
                options={addresses.map((a) => [
                  String(a.id),
                  <>
                    #{a.number} {a.name || "Unnamed address"}
                    {a.postcode ? ` · ${a.postcode}` : ""}
                  </>,
                ])}
                placeholder={addresses.length ? "Choose a delivery address" : "No addresses"}
                aria-labelledby="deliver-to-label"
                className="w-full"
              />
            </div>
          ))}
        <form.Field name="bands" mode="array">
          {(bandsField) => (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Price bands</legend>
              <RaisedPricesNote prices={price.bands} />
              <div className="text-muted-foreground grid grid-cols-[1fr_1fr_2.25rem] gap-2 text-xs">
                <span>From quantity</span>
                <span>Price each</span>
                <span />
              </div>
              {bandsField.state.value.map((_, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_2.25rem] items-start gap-2">
                  <form.Field name={`bands[${i}].fromQty`}>
                    {(f) => <BandInput field={f} label={`From quantity, band ${i + 1}`} step="1" />}
                  </form.Field>
                  <form.Field name={`bands[${i}].priceEach`}>
                    {(f) => (
                      <BandInput
                        field={f}
                        label={`Price each, band ${i + 1}`}
                        step="any"
                        placeholder="0.0000"
                        twin={cadTwin(selling({ currencyCode }))}
                      />
                    )}
                  </form.Field>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-9"
                    aria-label={`Remove band ${i + 1}`}
                    onClick={() => bandsField.removeValue(i)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={bandsField.state.value.length >= MAX_BANDS}
                  onClick={() => bandsField.pushValue({ fromQty: undefined, priceEach: undefined })}
                >
                  <PlusIcon />
                  Add band
                </Button>
              </div>
              <form.Subscribe selector={(s) => bandErrors(s.fieldMeta)}>
                {(message) =>
                  message ? (
                    <p className="text-critical-ink text-sm" role="alert">
                      {message}
                    </p>
                  ) : (
                    <p className="text-muted-foreground text-xs">
                      Each price applies from its quantity up to the next band's.
                    </p>
                  )
                }
              </form.Subscribe>
            </fieldset>
          )}
        </form.Field>

        <form.AppField name="description">
          {(f) => <f.TextField label="Description" maxLength={120} />}
        </form.AppField>

        <div className="grid gap-5 sm:grid-cols-2">
          {currencyOptions.length > 0 ? (
            <form.AppField name="currencyCode">
              {(f) => <f.SelectField label="Currency" options={currencyOptions} />}
            </form.AppField>
          ) : (
            <div />
          )}
          <form.Field name="live">
            {(f) => (
              <Field orientation="horizontal" className="self-end pb-2">
                <Checkbox
                  id="price-live"
                  checked={f.state.value}
                  onCheckedChange={(next) => f.handleChange(next === true)}
                />
                <FieldLabel htmlFor="price-live" className="font-normal">
                  Live
                </FieldLabel>
              </Field>
            )}
          </form.Field>
        </div>

        <form.AppField name="reason">
          {(f) => (
            <f.TextareaField
              label="Reason"
              description="Recorded in the price history against each band that changes."
              placeholder="e.g. Annual price review"
              rows={2}
            />
          )}
        </form.AppField>

        <Refusal message={save.error} />
      </div>

      <DialogButtons framed onCancel={onDone}>
        <form.AppForm>
          <form.SubmitButton>Save prices</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}

type FieldMetaMap = Record<
  string,
  { readonly isTouched?: boolean; readonly errors?: ReadonlyArray<unknown> } | undefined
>;

const messageOf = (e: unknown): string | null =>
  typeof e === "string"
    ? e
    : e && typeof e === "object" && "message" in e
      ? String((e as { message: unknown }).message)
      : null;

/** The list's own problem (none, or a quantity twice) at once; a box's once it has been left. */
function bandErrors(fieldMeta: FieldMetaMap): string | null {
  for (const [name, meta] of Object.entries(fieldMeta)) {
    if (!meta?.errors?.length) continue;
    if (name === "bands" || (name.startsWith("bands[") && meta.isTouched)) {
      const message = meta.errors.map(messageOf).find((m) => m);
      if (message) return message;
    }
  }
  return null;
}

function BandInput({
  field,
  label,
  ...input
}: {
  readonly field: AnyFieldApi;
  readonly label: string;
} & Partial<Pick<ComponentProps<typeof PriceInput>, "step" | "placeholder" | "twin">>) {
  const { value, meta } = field.state;
  return (
    <PriceInput
      twin={null}
      type="number"
      inputMode="decimal"
      min={0}
      aria-label={label}
      aria-invalid={(meta.isTouched && meta.errors.length > 0) || undefined}
      value={value ?? ""}
      onBlur={() => afterPress(field.handleBlur)}
      onChange={(e) =>
        field.handleChange(e.target.value === "" ? undefined : e.target.valueAsNumber)
      }
      className="tabular text-right"
      {...input}
    />
  );
}
