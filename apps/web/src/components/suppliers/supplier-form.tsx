import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  knowsRegionsOf,
  MAX_NAME,
  type ReferenceCode,
  regionCountryMismatch,
  regionToSave,
  type Supplier,
} from "@rl-one/domain";
import type * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
  movedPin,
} from "@/components/delivery/location-field";
import { useAppForm, useFormDirty, withForm } from "@/components/form";
import { RegionField, regionCheck } from "@/components/region-field";
import { useSharedForm } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import {
  FormColumn,
  type FormHelp,
  FormSection,
  PAIRS,
  THIRDS,
  WIDE_FORM,
  WideFormBody,
  WideFormContent,
  WideFormFooter,
  WideFormHeader,
} from "@/components/wide-form";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeCause } from "@/lib/errors";
import { cadTwin } from "@/lib/price-twin";
import { termsHint } from "@/lib/terms-hint";
import {
  buyersAtom,
  createSupplierAtom,
  currenciesAtom,
  suppliersKey,
  taxCodesAtom,
  updateSupplierAtom,
} from "@/rpc/suppliers";

/* -------------------------------------------------------------------------------------------- */
/* Schema                                                                                        */
/* -------------------------------------------------------------------------------------------- */

const optionalEmail = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email address" }),
  ),
);

const DECIMAL = /^\s*\d+(\.\d+)?\s*$/;
const OPTIONAL_DECIMAL = /^\s*(\d+(\.\d+)?)?\s*$/;
/** Says a figure is too much, rather than saving another one in its place. */
const atMost = (most: number, unit: string) =>
  Schema.makeFilter((text: string) => !(Number(text) > most), {
    message: `At most ${most}${unit}`,
  });
const OPTIONAL_WHOLE = /^\s*\d*\s*$/;

/**
 * Why a province or state cannot go with the country typed, when that country is Canada or
 * the US. A supplier abroad keeps its region as typed: we keep no list of other countries'.
 */
export const placeMismatch = (region: string, country: string) =>
  knowsRegionsOf(country) ? (regionCountryMismatch(region, country) ?? undefined) : undefined;

/** What the supplier form edits; strings throughout so every input stays controlled. */
const SupplierFormValues = Schema.Struct({
  code: Schema.String.pipe(
    Schema.check(
      Schema.isPattern(/^[A-Z0-9]{1,10}$/, { message: "1–10 capital letters or digits" }),
    ),
  ),
  name: Schema.String.pipe(
    Schema.check(Schema.isPattern(/\S/, { message: "Enter the supplier's name" })),
    Schema.check(Schema.isMaxLength(MAX_NAME, { message: `At most ${MAX_NAME} characters` })),
  ),
  kind: Schema.Literals(["supplier", "outworker"]),
  status: Schema.Literals(["active", "inactive"]),
  currencyCode: Schema.String.pipe(
    Schema.check(Schema.isPattern(/\S/, { message: "Choose a currency" })),
  ),
  taxCode: Schema.String,
  buyerCode: Schema.String,
  homeImport: Schema.Literals(["home", "import"]),
  defaultNominal: Schema.String,
  paymentTerms: Schema.String.pipe(
    Schema.check(Schema.isMaxLength(60, { message: "At most 60 characters" })),
  ),
  phone: Schema.String,
  fax: Schema.String,
  email: optionalEmail,
  poEmail: optionalEmail,
  address: Schema.String.pipe(
    Schema.check(
      Schema.isPattern(/^(?:[^\n]*\n){0,5}[^\n]*$/, { message: "At most 6 address lines" }),
    ),
  ),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String.pipe(
    Schema.check(Schema.isPattern(/^[A-Za-z]{2}$/, { message: "Two letters, like CA or US" })),
  ),
  location: LocationText,
  boardMinMsf: Schema.String.pipe(
    Schema.check(Schema.isPattern(DECIMAL, { message: "A number of MSF, like 5" })),
  ),
  boardSmallOrderPremium: Schema.String.pipe(
    Schema.check(Schema.isPattern(OPTIONAL_DECIMAL, { message: "A dollar amount, or blank" })),
  ),
  boardTolerancePct: Schema.String.pipe(
    Schema.check(Schema.isPattern(DECIMAL, { message: "A percentage, like 10" }), atMost(100, "%")),
  ),
  boardLeadDays: Schema.String.pipe(
    Schema.check(
      Schema.isPattern(OPTIONAL_WHOLE, { message: "Whole days, or blank" }),
      atMost(365, " days"),
    ),
  ),
  boardCoverWeeks: Schema.String.pipe(
    Schema.check(
      Schema.isPattern(OPTIONAL_DECIMAL, { message: "A number of weeks, or blank" }),
      atMost(104, " weeks"),
    ),
  ),
  boardMaxCoverWeeks: Schema.String.pipe(
    Schema.check(
      Schema.isPattern(OPTIONAL_DECIMAL, { message: "A number of weeks, or blank" }),
      atMost(104, " weeks"),
    ),
  ),
  boardBreaks: Schema.Literals(["line", "order"]),
  notes: Schema.String,
});
type SupplierFormValues = typeof SupplierFormValues.Type;

const validator = Schema.toStandardSchemaV1(SupplierFormValues);

const NO_TAX = "__none__";
const NO_BUYER = "__none__";

const emptyValues: SupplierFormValues = {
  code: "",
  name: "",
  kind: "supplier",
  status: "active",
  currencyCode: "CAD",
  taxCode: NO_TAX,
  buyerCode: NO_BUYER,
  homeImport: "home",
  defaultNominal: "",
  paymentTerms: "",
  phone: "",
  fax: "",
  email: "",
  poEmail: "",
  address: "",
  city: "",
  region: "",
  postcode: "",
  country: "CA",
  location: "",
  boardMinMsf: "5",
  boardSmallOrderPremium: "",
  boardTolerancePct: "10",
  boardLeadDays: "",
  boardCoverWeeks: "",
  boardMaxCoverWeeks: "",
  boardBreaks: "line",
  notes: "",
};

const valuesOf = (s: Supplier): SupplierFormValues => ({
  code: s.code,
  name: s.name,
  kind: s.isOutworker ? "outworker" : "supplier",
  status: s.inactive ? "inactive" : "active",
  currencyCode: s.currencyCode,
  taxCode: s.taxCode ?? NO_TAX,
  buyerCode: s.buyerCode ?? NO_BUYER,
  homeImport: s.homeImport,
  defaultNominal: s.defaultNominal,
  paymentTerms: s.paymentTerms,
  phone: s.phone,
  fax: s.fax,
  email: s.email,
  poEmail: s.poEmail,
  address: s.addressLines.join("\n"),
  city: s.city,
  region: s.region,
  postcode: s.postcode,
  country: s.country,
  location: locationText(s.location),
  boardMinMsf: String(s.boardMinMsf),
  boardSmallOrderPremium: s.boardSmallOrderPremium === null ? "" : String(s.boardSmallOrderPremium),
  boardTolerancePct: String(s.boardTolerancePct),
  boardLeadDays: s.boardLeadDays === null ? "" : String(s.boardLeadDays),
  boardCoverWeeks: s.boardCoverWeeks === null ? "" : String(s.boardCoverWeeks),
  boardMaxCoverWeeks: s.boardMaxCoverWeeks === null ? "" : String(s.boardMaxCoverWeeks),
  boardBreaks: s.boardBreaksPerOrder ? "order" : "line",
  notes: s.notes,
});

const formValuesOf = (supplier: Supplier | undefined): SupplierFormValues =>
  supplier === undefined ? emptyValues : valuesOf(supplier);

const fieldsOf = (v: SupplierFormValues) => ({
  name: v.name.trim(),
  isOutworker: v.kind === "outworker",
  inactive: v.status === "inactive",
  currencyCode: v.currencyCode,
  taxCode: v.taxCode === NO_TAX ? null : v.taxCode,
  buyerCode: v.buyerCode === NO_BUYER ? null : v.buyerCode,
  homeImport: v.homeImport,
  defaultNominal: v.defaultNominal.trim(),
  paymentTerms: v.paymentTerms.trim(),
  phone: v.phone.trim(),
  fax: v.fax.trim(),
  email: v.email.trim(),
  poEmail: v.poEmail.trim(),
  addressLines: v.address
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean),
  city: v.city.trim(),
  region: regionToSave(v.region, v.country),
  postcode: v.postcode.trim().toUpperCase(),
  country: v.country.trim().toUpperCase(),
  location: locationOf(v.location),
  boardMinMsf: Number(v.boardMinMsf),
  boardSmallOrderPremium:
    v.boardSmallOrderPremium.trim() === "" ? null : Number(v.boardSmallOrderPremium),
  boardTolerancePct: Number(v.boardTolerancePct),
  boardLeadDays: v.boardLeadDays.trim() === "" ? null : Number(v.boardLeadDays),
  boardCoverWeeks: v.boardCoverWeeks.trim() === "" ? null : Number(v.boardCoverWeeks),
  boardMaxCoverWeeks: v.boardMaxCoverWeeks.trim() === "" ? null : Number(v.boardMaxCoverWeeks),
  boardBreaksPerOrder: v.boardBreaks === "order",
  notes: v.notes.trim(),
});

/** A friendly sentence for a tagged failure from the supplier RPCs. */
const failureMessage = (cause: Cause.Cause<unknown>, code: string) =>
  describeCause(cause, {
    AlreadyExists: () => `A supplier with code ${code} already exists. Pick another code.`,
    UnknownReference: (e) =>
      `${e.value} isn't a valid ${
        e.field === "taxCode" ? "tax code" : e.field === "buyerCode" ? "buyer" : "currency"
      }.`,
    NotFound: () => `Supplier ${code} no longer exists.`,
    unknown: () => "Something went wrong saving the supplier. Try again.",
  });

const codeOptions = (result: AsyncResult.AsyncResult<ReadonlyArray<ReferenceCode>, unknown>) =>
  AsyncResult.isSuccess(result)
    ? result.value.map((c) => ({
        value: c.code,
        label: c.description ? `${c.code} · ${c.description}` : c.code,
      }))
    : [];

/* -------------------------------------------------------------------------------------------- */
/* The form body                                                                                 */
/* -------------------------------------------------------------------------------------------- */

function useSupplierForm({
  supplier,
  onSaved,
}: {
  /** The supplier to change; omit to add one. */
  readonly supplier?: Supplier;
  readonly onSaved: (supplier: Supplier) => void;
}) {
  const createSupplier = useAtomSet(createSupplierAtom, { mode: "promiseExit" });
  const updateSupplier = useAtomSet(updateSupplierAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const [defaultValues] = useState(() => formValuesOf(supplier));

  const form = useAppForm({
    defaultValues,
    validators: { onChange: validator },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const reactivityKeys = [suppliersKey];
      const exit: Exit.Exit<Supplier, unknown> = supplier
        ? await updateSupplier({
            payload: {
              code: supplier.code,
              ...shared.changes(fieldsOf),
              ...movedPin(value, shared.base),
            },
            reactivityKeys,
          })
        : await createSupplier({
            payload: { code: value.code, ...fieldsOf(value) },
            reactivityKeys,
          });
      if (Exit.isSuccess(exit)) {
        onSaved(exit.value);
      } else {
        shared.refused();
        setServerError(failureMessage(exit.cause, value.code));
      }
    },
  });
  const shared = useSharedForm(form, {
    record: supplier,
    valuesOf: formValuesOf,
    names: {
      kind: "Type",
      buyerCode: "Buyer",
      currencyCode: "Currency",
      homeImport: "Home or import",
      poEmail: "PO email",
      boardMinMsf: "Board minimum",
      boardSmallOrderPremium: "Small-order premium",
      boardTolerancePct: "Shipping tolerance",
      boardBreaks: "Price breaks count",
    },
  });
  useDirtyDialog(useFormDirty(form));
  return { form, serverError, setServerError, notice: shared.notice };
}

const HELP_SUPPLIER: FormHelp = [
  ["Buyer", "buyers are kept on Setup > Codes."],
  [
    "Default nominal code",
    "the expense account its invoices' lines start with, unless the PO line has its own.",
  ],
  ["Payment terms", "set the due date of its invoices, e.g. Net 30."],
];
const HELP_CONTACT: FormHelp = [
  ["PO email", "where purchase orders are sent."],
  ["Province", "its name or two letters, like ON. It sets the country, in Canada and the US."],
  ["Location on the map", "used to plan trips that stop there to collect."],
];
const HELP_BOARD: FormHelp = [
  ["Board minimum", "the smallest board order without a premium."],
  ["Small-order premium", "charged per order under the minimum. Leave it blank if not known."],
  ["Shipping tolerance", "how far a delivery may be over or under before goods-in queries it."],
  ["Board lead time", "ordering to delivery. Blank takes the company's purchase lead time."],
  ["Stock sheets: weeks to order", "weeks of usage on top of the lead time. Blank is 4."],
  ["Stock sheets: most weeks", "of cover: an order past this is flagged. Blank is 8."],
  ["Price breaks count", "whether a price break goes by each line's area or by the whole order's."],
];

const SupplierFields = withForm({
  defaultValues: emptyValues,
  props: { mode: "create" as "create" | "edit" },
  render: function SupplierFieldsRender({ form, mode }) {
    const currencies = codeOptions(useAtomValue(currenciesAtom));
    const taxCodes = codeOptions(useAtomValue(taxCodesAtom));
    // A retired code the supplier still carries shows as what it is, not as nothing chosen.
    const carried = form.options.defaultValues?.taxCode ?? NO_TAX;
    const retired =
      carried !== NO_TAX && taxCodes.length > 0 && taxCodes.every((c) => c.value !== carried);
    const buyers = codeOptions(useAtomValue(buyersAtom));
    const AppField = form.AppField;
    const { buying } = useCadRates();
    const seesCosts = useAccess().can("costs.view");

    return (
      <WideFormBody>
        <FormColumn>
          <FormSection
            title="Supplier"
            help={mode === "edit" ? HELP_SUPPLIER : HELP_SUPPLIER.slice(1)}
          >
            <div className={THIRDS}>
              <AppField name="code">
                {(f) => (
                  <f.TextField
                    label="Code"
                    autoComplete="off"
                    placeholder="ACME01"
                    className="font-mono"
                    disabled={mode === "edit"}
                    transform={(v) => v.toUpperCase().replace(/\s/g, "")}
                    autoFocus={mode === "create"}
                  />
                )}
              </AppField>
              <div className="@[22rem]:col-span-2">
                <AppField name="name">
                  {(f) => (
                    <f.TextField label="Name" autoComplete="off" autoFocus={mode === "edit"} />
                  )}
                </AppField>
              </div>
            </div>
            <div className={PAIRS}>
              <AppField name="kind">
                {(f) => (
                  <f.SelectField
                    label="Type"
                    options={[
                      { value: "supplier", label: "Supplier" },
                      { value: "outworker", label: "Outworker" },
                    ]}
                  />
                )}
              </AppField>
              {mode === "edit" && (
                <AppField name="status">
                  {(f) => (
                    <f.SelectField
                      label="Status"
                      options={[
                        { value: "active", label: "Active" },
                        { value: "inactive", label: "Inactive" },
                      ]}
                    />
                  )}
                </AppField>
              )}
              <AppField name="currencyCode">
                {(f) => (
                  <f.SelectField
                    label="Currency"
                    placeholder="Choose…"
                    options={currencies.length > 0 ? currencies : [{ value: "CAD", label: "CAD" }]}
                  />
                )}
              </AppField>
              <AppField name="taxCode">
                {(f) => (
                  <f.SelectField
                    label="Purchase tax code"
                    options={[
                      { value: NO_TAX, label: "None" },
                      ...(retired
                        ? [
                            {
                              value: carried,
                              label: `${carried} · no longer used, pick another`,
                            },
                          ]
                        : []),
                      ...taxCodes,
                    ]}
                  />
                )}
              </AppField>
              {mode === "edit" && (
                <>
                  <AppField name="homeImport">
                    {(f) => (
                      <f.SelectField
                        label="Home or import"
                        options={[
                          { value: "home", label: "Home" },
                          { value: "import", label: "Import" },
                        ]}
                      />
                    )}
                  </AppField>
                  <AppField name="buyerCode">
                    {(f) => (
                      <f.SelectField
                        label="Buyer"
                        options={[{ value: NO_BUYER, label: "None" }, ...buyers]}
                      />
                    )}
                  </AppField>
                </>
              )}
              <AppField name="defaultNominal">
                {(f) => <f.TextField label="Default nominal code" autoComplete="off" />}
              </AppField>
              <AppField name="paymentTerms">
                {(f) => (
                  <f.TextField
                    label="Payment terms"
                    autoComplete="off"
                    placeholder="e.g. Net 30"
                    description={termsHint(f.state.value)}
                  />
                )}
              </AppField>
            </div>
            {mode === "edit" && (
              <AppField name="notes">{(f) => <f.TextareaField label="Notes" />}</AppField>
            )}
          </FormSection>
        </FormColumn>
        <FormColumn>
          <FormSection title="Contact and address" help={HELP_CONTACT}>
            <div className={PAIRS}>
              <AppField name="phone">
                {(f) => <f.TextField label="Phone" type="tel" autoComplete="off" />}
              </AppField>
              <AppField name="fax">
                {(f) => <f.TextField label="Fax" type="tel" autoComplete="off" />}
              </AppField>
              <AppField name="email">
                {(f) => <f.TextField label="Email" type="email" autoComplete="off" />}
              </AppField>
              <AppField name="poEmail">
                {(f) => <f.TextField label="PO email" type="email" autoComplete="off" />}
              </AppField>
            </div>
            <AppField name="address">
              {(f) => <f.TextareaField label="Address" placeholder="One line per row" />}
            </AppField>
            <div className={PAIRS}>
              <AppField name="city">
                {(f) => <f.TextField label="City" autoComplete="off" />}
              </AppField>
              <AppField name="region" validators={regionCheck("country")}>
                {() => (
                  <form.Subscribe selector={(s) => [s.values.country, s.values.postcode] as const}>
                    {([country, postcode]) => (
                      <RegionField
                        label="Province"
                        country={country}
                        onCountry={(c) => form.setFieldValue("country", c)}
                        postcode={postcode}
                      />
                    )}
                  </form.Subscribe>
                )}
              </AppField>
              <AppField name="postcode">
                {(f) => (
                  <f.TextField
                    label="Postal code"
                    autoComplete="off"
                    transform={(v) => v.toUpperCase()}
                  />
                )}
              </AppField>
              <AppField
                name="country"
                validators={{
                  onChangeListenTo: ["region"],
                  onChange: ({ value, fieldApi }) =>
                    placeMismatch(fieldApi.form.getFieldValue("region"), value),
                  onSubmit: ({ value, fieldApi }) =>
                    placeMismatch(fieldApi.form.getFieldValue("region"), value),
                }}
              >
                {(f) => (
                  <f.TextField
                    label="Country"
                    autoComplete="off"
                    maxLength={2}
                    transform={(v) => v.toUpperCase()}
                  />
                )}
              </AppField>
            </div>
            <AppField name="location">
              {() => <LocationField label="Location on the map (for collection stops)" />}
            </AppField>
          </FormSection>
        </FormColumn>
        <FormColumn className="md:col-span-2 xl:col-span-1">
          <FormSection title="Board orders" help={HELP_BOARD}>
            <div className={PAIRS}>
              <AppField name="boardMinMsf">
                {(f) => (
                  <f.TextField label="Board minimum (MSF)" inputMode="decimal" autoComplete="off" />
                )}
              </AppField>
              {seesCosts && (
                <form.Subscribe selector={(s) => s.values.currencyCode}>
                  {(currencyCode) => (
                    <AppField name="boardSmallOrderPremium">
                      {(f) => (
                        <f.TextField
                          label="Small-order premium ($)"
                          inputMode="decimal"
                          autoComplete="off"
                          twin={cadTwin(buying({ currencyCode }))}
                          decimals={2}
                        />
                      )}
                    </AppField>
                  )}
                </form.Subscribe>
              )}
              <AppField name="boardTolerancePct">
                {(f) => (
                  <f.TextField
                    label="Shipping tolerance (±%)"
                    inputMode="decimal"
                    autoComplete="off"
                  />
                )}
              </AppField>
              <AppField name="boardLeadDays">
                {(f) => (
                  <f.TextField
                    label="Board lead time (days)"
                    inputMode="numeric"
                    autoComplete="off"
                  />
                )}
              </AppField>
              <AppField name="boardCoverWeeks">
                {(f) => (
                  <f.TextField
                    label="Stock sheets: weeks to order"
                    placeholder="4"
                    inputMode="decimal"
                    autoComplete="off"
                  />
                )}
              </AppField>
              <AppField name="boardMaxCoverWeeks">
                {(f) => (
                  <f.TextField
                    label="Stock sheets: most weeks"
                    placeholder="8"
                    inputMode="decimal"
                    autoComplete="off"
                  />
                )}
              </AppField>
            </div>
            <AppField name="boardBreaks">
              {(f) => (
                <f.SelectField
                  label="Board price breaks count"
                  options={[
                    { value: "line", label: "Each line's area" },
                    { value: "order", label: "The whole order's area" },
                  ]}
                />
              )}
            </AppField>
          </FormSection>
        </FormColumn>
      </WideFormBody>
    );
  },
});

function ServerError({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Create and edit                                                                               */
/* -------------------------------------------------------------------------------------------- */

export function NewSupplierDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated?: (supplier: Supplier) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WideFormContent>
        {open && (
          <NewSupplierForm
            onDone={(supplier) => {
              onOpenChange(false);
              toast.success(`Supplier ${supplier.code} created`, { description: supplier.name });
              onCreated?.(supplier);
            }}
          />
        )}
      </WideFormContent>
    </Dialog>
  );
}

function NewSupplierForm({ onDone }: { readonly onDone: (supplier: Supplier) => void }) {
  const { form, serverError, setServerError } = useSupplierForm({
    onSaved: onDone,
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      onChange={() => serverError && setServerError(null)}
      className={WIDE_FORM}
    >
      <WideFormHeader title="New supplier">
        Add a supplier or outwork contractor. You can fill in the rest later.
      </WideFormHeader>
      <SupplierFields form={form} mode="create" />
      <WideFormFooter error={serverError && <ServerError message={serverError} />}>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <form.AppForm>
          <form.SubmitButton>Create supplier</form.SubmitButton>
        </form.AppForm>
      </WideFormFooter>
    </form>
  );
}

export function EditSupplierDialog({
  supplier,
  open,
  onOpenChange,
}: {
  readonly supplier: Supplier;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WideFormContent>
        {open && (
          <EditSupplierForm
            supplier={supplier}
            onDone={() => {
              onOpenChange(false);
              toast.success(`Supplier ${supplier.code} saved`);
            }}
          />
        )}
      </WideFormContent>
    </Dialog>
  );
}

function EditSupplierForm({
  supplier,
  onDone,
}: {
  readonly supplier: Supplier;
  readonly onDone: () => void;
}) {
  const { form, serverError, setServerError, notice } = useSupplierForm({
    supplier,
    onSaved: onDone,
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      onChange={() => serverError && setServerError(null)}
      className={WIDE_FORM}
    >
      <WideFormHeader title="Edit supplier">
        {supplier.name} · <span className="font-mono">{supplier.code}</span>
      </WideFormHeader>
      <SupplierFields form={form} mode="edit" />
      <WideFormFooter
        error={
          notice || serverError ? (
            <>
              {notice}
              {serverError && <ServerError message={serverError} />}
            </>
          ) : null
        }
      >
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <form.AppForm>
          <form.SubmitButton>Save changes</form.SubmitButton>
        </form.AppForm>
      </WideFormFooter>
    </form>
  );
}
