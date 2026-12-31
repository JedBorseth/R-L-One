import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type CustomerPrice,
  keptPriceEach,
  shownPriceEach,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, MapPinIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { PriceInput } from "@/components/price-input";
import { RaisedPricesNote } from "@/components/specs/break-price";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { cadTwin, type PriceTwin } from "@/lib/price-twin";
import {
  customerPricesKey,
  priceCurrenciesAtom,
  setCustomerPriceBandsAtom,
} from "@/rpc/customer-prices";
import { deliveryAddressesAtom } from "@/rpc/customers";

/** The most bands one price list holds. */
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

interface BandValues {
  fromQty: number | undefined;
  priceEach: number | undefined;
}

interface EditPricesValues {
  description: string;
  currencyCode: string;
  live: boolean;
  bands: Array<BandValues>;
  reason: string;
}

/** "Label" for a deliver-to list's address: "#2 Main depot". */
export const deliverToLabel = (price: CustomerPrice) =>
  price.deliveryAddressId === null
    ? "Default"
    : `#${price.deliveryAddressNumber ?? "?"}${price.deliveryAddressName ? ` ${price.deliveryAddressName}` : ""}`;

/**
 * "Deliver-to price…" on a customer's default list: a new list for one of the customer's
 * delivery addresses, starting from the default bands. Orders delivered there take their
 * price from it.
 */
export function DeliverToPriceButton({ price }: { readonly price: CustomerPrice }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 compact:h-6 compact:px-2 compact:text-xs"
          aria-label={`Deliver-to price for ${price.partNo}`}
        >
          <MapPinIcon />
          Deliver-to price
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
        {open && <EditPricesFormBody price={price} deliverTo={{}} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** "Edit prices" on a customer price list: its bands, description, currency and live flag. */
export function EditPricesButton({ price }: { readonly price: CustomerPrice }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 compact:h-6 compact:px-2 compact:text-xs"
          aria-label={`Edit prices for ${price.partNo}`}
        >
          <PencilIcon />
          Edit prices
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
        {open && <EditPricesFormBody price={price} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** The same Edit prices dialog, opened by its owner: from a click on the price's row. */
export function EditPricesDialog({
  price,
  onClose,
}: {
  readonly price: CustomerPrice | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={price !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
        {price && <EditPricesFormBody price={price} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The price list form. With `deliverTo`, `price` is the default list to start from and the
 * form saves a deliver-to list for an address: the one given, or one picked here.
 */
export function EditPricesFormBody({
  price,
  deliverTo,
  onDone,
}: {
  readonly price: CustomerPrice;
  readonly deliverTo?: { readonly addressId?: number; readonly addressLabel?: string };
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setCustomerPriceBandsAtom, { mode: "promiseExit" });
  const currencies = AsyncResult.getOrElse(useAtomValue(priceCurrenciesAtom), () => []);
  const addresses = AsyncResult.getOrElse(
    useAtomValue(deliveryAddressesAtom(price.customerCode as CustomerCode)),
    () => [],
  ).filter((a) => a.active);
  const [addressId, setAddressId] = useState<number | undefined>(deliverTo?.addressId);
  const [serverError, setServerError] = useState<string | null>(null);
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
      setServerError(null);
      if (deliverTo && deliveryAddressId === null) {
        setServerError("Choose the delivery address this price is for.");
        return;
      }
      const exit = await save({
        payload: {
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
        },
        reactivityKeys: [customerPricesKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Prices saved for ${price.partNo}`, {
          description: `${price.customerCode} · ${exit.value.bands.length} price ${
            exit.value.bands.length === 1 ? "band" : "bands"
          }`,
        });
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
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
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>
          {deliverTo ? "Deliver-to price" : "Edit prices"} for {price.partNo}
        </DialogTitle>
        <DialogDescription>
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
        </DialogDescription>
      </DialogHeader>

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
              <Select
                value={addressId === undefined ? "" : String(addressId)}
                onValueChange={(value) => setAddressId(Number(value))}
              >
                <SelectTrigger aria-labelledby="deliver-to-label" className="w-full">
                  <SelectValue
                    placeholder={addresses.length ? "Choose a delivery address" : "No addresses"}
                  />
                </SelectTrigger>
                <SelectContent>
                  {addresses.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      #{a.number} {a.name || "Unnamed address"}
                      {a.postcode ? ` · ${a.postcode}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
                // Bands have no id of their own; the row index is their identity while editing.
                <div key={i} className="grid grid-cols-[1fr_1fr_2.25rem] items-start gap-2">
                  <form.Field name={`bands[${i}].fromQty`}>
                    {(f) => (
                      <NumberInput
                        label={`From quantity, band ${i + 1}`}
                        value={f.state.value}
                        invalid={f.state.meta.isTouched && f.state.meta.errors.length > 0}
                        onBlur={f.handleBlur}
                        onChange={f.handleChange}
                        step="1"
                      />
                    )}
                  </form.Field>
                  <form.Field name={`bands[${i}].priceEach`}>
                    {(f) => (
                      <NumberInput
                        label={`Price each, band ${i + 1}`}
                        value={f.state.value}
                        invalid={f.state.meta.isTouched && f.state.meta.errors.length > 0}
                        onBlur={f.handleBlur}
                        onChange={f.handleChange}
                        step="any"
                        placeholder="0.0000"
                        twin={cadTwin(selling({ currencyCode }))}
                      />
                    )}
                  </form.Field>
                  <Button
                    type="button"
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
                  type="button"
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
          <form.SubmitButton>Save prices</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** Error messages of the form's fields, as TanStack Form keeps them. */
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

/**
 * The first problem with the bands: one about the list as a whole (none, or a quantity used
 * twice) at once, one about a single box once it has been left.
 */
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

function NumberInput({
  label,
  value,
  invalid,
  onBlur,
  onChange,
  step,
  placeholder,
  twin = null,
}: {
  readonly label: string;
  readonly value: number | undefined;
  readonly invalid: boolean;
  readonly onBlur: () => void;
  readonly onChange: (value: number | undefined) => void;
  readonly step: string;
  readonly placeholder?: string;
  /** For a price in another currency: its Canadian box. */
  readonly twin?: PriceTwin | null;
}) {
  return (
    <PriceInput
      twin={twin}
      stacked
      type="number"
      inputMode="decimal"
      min={0}
      step={step}
      aria-label={label}
      aria-invalid={invalid || undefined}
      placeholder={placeholder}
      value={value ?? ""}
      onBlur={onBlur}
      onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.valueAsNumber)}
      className="tabular text-right"
    />
  );
}
