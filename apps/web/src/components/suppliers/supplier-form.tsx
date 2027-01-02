import {
  knowsRegionsOf,
  MAX_NAME,
  regionCountryMismatch,
  regionToSave,
  type Supplier,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useCodeOptions } from "@/components/customers/code-choices";
import {
  boxesFor,
  choicesOf,
  countryCheck,
  linesOf,
  RegionBox,
  trimmed,
  upperCase,
  useValue,
  valuesFrom,
} from "@/components/customers/record-form";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
  movedPin,
} from "@/components/delivery/location-field";
import { submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { Refusal } from "@/components/refusal";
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
import { describeExit } from "@/lib/errors";
import { cadTwin } from "@/lib/price-twin";
import { termsHint } from "@/lib/terms-hint";
import { useSave } from "@/lib/use-save";
import {
  buyersAtom,
  createSupplierAtom,
  currenciesAtom,
  suppliersKey,
  taxCodesAtom,
  updateSupplierAtom,
} from "@/rpc/suppliers";

const text = (pattern: RegExp, message: string) =>
  Schema.String.check(Schema.isPattern(pattern, { message }));

const OptionalEmail = text(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address");

const DECIMAL = /^\s*\d+(\.\d+)?\s*$/;
const OPTIONAL_DECIMAL = /^\s*(\d+(\.\d+)?)?\s*$/;
/** Says a figure is too much, rather than saving another one in its place. */
const atMost = (most: number, unit: string) =>
  Schema.makeFilter((figure: string) => !(Number(figure) > most), {
    message: `At most ${most}${unit}`,
  });
const Weeks = text(OPTIONAL_DECIMAL, "A number of weeks, or blank").check(atMost(104, " weeks"));

/**
 * Why a province or state cannot go with the country typed, when that country is Canada or
 * the US. A supplier abroad keeps its region as typed: we keep no list of other countries'.
 */
export const COUNTRY_CHECK = countryCheck((region, country) =>
  knowsRegionsOf(country) ? regionCountryMismatch(region, country) : null,
);
export const CountryCode = text(/^[A-Za-z]{2}$/, "Two letters, like CA or US");

/** What the supplier form edits; strings throughout so every input stays controlled. */
const SupplierFormValues = Schema.Struct({
  code: text(/^[A-Z0-9]{1,10}$/, "1–10 capital letters or digits"),
  name: text(/\S/, "Enter the supplier's name").check(
    Schema.isMaxLength(MAX_NAME, { message: `At most ${MAX_NAME} characters` }),
  ),
  kind: Schema.Literals(["supplier", "outworker"]),
  status: Schema.Literals(["active", "inactive"]),
  currencyCode: text(/\S/, "Choose a currency"),
  taxCode: Schema.String,
  buyerCode: Schema.String,
  homeImport: Schema.Literals(["home", "import"]),
  defaultNominal: Schema.String,
  paymentTerms: Schema.String.check(Schema.isMaxLength(60, { message: "At most 60 characters" })),
  phone: Schema.String,
  fax: Schema.String,
  email: OptionalEmail,
  poEmail: OptionalEmail,
  address: text(/^(?:[^\n]*\n){0,5}[^\n]*$/, "At most 6 address lines"),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: CountryCode,
  location: LocationText,
  boardMinMsf: text(DECIMAL, "A number of MSF, like 5"),
  boardSmallOrderPremium: text(OPTIONAL_DECIMAL, "A dollar amount, or blank"),
  boardTolerancePct: text(DECIMAL, "A percentage, like 10").check(atMost(100, "%")),
  boardLeadDays: text(/^\s*\d*\s*$/, "Whole days, or blank").check(atMost(365, " days")),
  boardCoverWeeks: Weeks,
  boardMaxCoverWeeks: Weeks,
  boardBreaks: Schema.Literals(["line", "order"]),
  notes: Schema.String,
});
type SupplierFormValues = typeof SupplierFormValues.Type;
const { Text, Area, Select, Box } = boxesFor<SupplierFormValues>();

const validator = Schema.toStandardSchemaV1(SupplierFormValues);

const NONE = "__none__";

const figureText = (figure: number | null | undefined) => (figure == null ? "" : String(figure));
const figureOf = (typed: string) => (typed.trim() === "" ? null : Number(typed));

const valuesOf = (s: Supplier | undefined): SupplierFormValues =>
  valuesFrom(SupplierFormValues, s, {
    kind: s?.isOutworker ? "outworker" : "supplier",
    status: s?.inactive ? "inactive" : "active",
    currencyCode: s?.currencyCode ?? "CAD",
    taxCode: s?.taxCode ?? NONE,
    buyerCode: s?.buyerCode ?? NONE,
    homeImport: s?.homeImport ?? "home",
    address: s?.addressLines.join("\n") ?? "",
    country: s?.country ?? "CA",
    location: locationText(s?.location ?? null),
    boardMinMsf: String(s?.boardMinMsf ?? 5),
    boardSmallOrderPremium: figureText(s?.boardSmallOrderPremium),
    boardTolerancePct: String(s?.boardTolerancePct ?? 10),
    boardLeadDays: figureText(s?.boardLeadDays),
    boardCoverWeeks: figureText(s?.boardCoverWeeks),
    boardMaxCoverWeeks: figureText(s?.boardMaxCoverWeeks),
    boardBreaks: s?.boardBreaksPerOrder ? "order" : "line",
  });

const fieldsOf = ({ code, kind, status, address, boardBreaks, ...v }: SupplierFormValues) => ({
  ...trimmed(v),
  isOutworker: kind === "outworker",
  inactive: status === "inactive",
  currencyCode: v.currencyCode,
  taxCode: v.taxCode === NONE ? null : v.taxCode,
  buyerCode: v.buyerCode === NONE ? null : v.buyerCode,
  addressLines: linesOf(address),
  region: regionToSave(v.region, v.country),
  postcode: v.postcode.trim().toUpperCase(),
  country: v.country.trim().toUpperCase(),
  location: locationOf(v.location),
  boardMinMsf: Number(v.boardMinMsf),
  boardSmallOrderPremium: figureOf(v.boardSmallOrderPremium),
  boardTolerancePct: Number(v.boardTolerancePct),
  boardLeadDays: figureOf(v.boardLeadDays),
  boardCoverWeeks: figureOf(v.boardCoverWeeks),
  boardMaxCoverWeeks: figureOf(v.boardMaxCoverWeeks),
  boardBreaksPerOrder: boardBreaks === "order",
});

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

/** The premium under the board minimum, in the supplier's own money. */
function PremiumBox() {
  const currencyCode = useValue("currencyCode");
  const { buying } = useCadRates();
  return (
    <Text
      name="boardSmallOrderPremium"
      label="Small-order premium ($)"
      inputMode="decimal"
      autoComplete="off"
      twin={cadTwin(buying({ currencyCode }))}
      decimals={2}
    />
  );
}

/** The form that adds a supplier, or changes `supplier`. */
function SupplierForm({
  supplier,
  onSaved,
}: {
  readonly supplier?: Supplier;
  readonly onSaved: (supplier: Supplier) => void;
}) {
  const say = (exit: Parameters<typeof describeExit>[0]) => {
    const code = supplier?.code ?? form.state.values.code;
    return describeExit(exit, {
      AlreadyExists: () => `A supplier with code ${code} already exists. Pick another code.`,
      UnknownReference: (e) =>
        `${e.value} isn't a valid ${
          e.field === "taxCode" ? "tax code" : e.field === "buyerCode" ? "buyer" : "currency"
        }.`,
      NotFound: () => `Supplier ${code} no longer exists.`,
      unknown: () => "Something went wrong saving the supplier. Try again.",
    });
  };
  const create = useSave(createSupplierAtom, [suppliersKey], say);
  const update = useSave(updateSupplierAtom, [suppliersKey], say);
  const { error, refuse } = supplier ? update : create;
  const [defaultValues] = useState(() => valuesOf(supplier));
  const form = useAppForm({
    defaultValues,
    validators: { onChange: validator },
    onSubmit: async ({ value }) => {
      const saved = await (supplier
        ? update.run({
            code: supplier.code,
            ...shared.changes(fieldsOf),
            ...movedPin(value, shared.base),
          })
        : create.run({ code: value.code, ...fieldsOf(value) }));
      if (saved) onSaved(saved.value);
      else shared.refused();
    },
  });
  const shared = useSharedForm(form, {
    record: supplier,
    valuesOf,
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

  const currencies = useCodeOptions(currenciesAtom);
  const taxCodes = useCodeOptions(taxCodesAtom);
  const buyers = useCodeOptions(buyersAtom);
  // A retired code the supplier still carries shows as what it is, not as nothing chosen.
  const carried = defaultValues.taxCode;
  const retired =
    carried !== NONE && taxCodes.length > 0 && taxCodes.every((c) => c.value !== carried);
  const none = { value: NONE, label: "None" };
  const seesCosts = useAccess().can("costs.view");

  return (
    <form
      noValidate
      onSubmit={submits(() => form.handleSubmit())}
      onChange={() => error && refuse(null)}
      className={WIDE_FORM}
    >
      {supplier ? (
        <WideFormHeader title="Edit supplier">
          {supplier.name} · <span className="font-mono">{supplier.code}</span>
        </WideFormHeader>
      ) : (
        <WideFormHeader title="New supplier">
          Add a supplier or outwork contractor. You can fill in the rest later.
        </WideFormHeader>
      )}
      <form.AppForm>
        <WideFormBody>
          <FormColumn>
            <FormSection title="Supplier" help={supplier ? HELP_SUPPLIER : HELP_SUPPLIER.slice(1)}>
              <div className={THIRDS}>
                <Text
                  name="code"
                  label="Code"
                  autoComplete="off"
                  placeholder="ACME01"
                  className="font-mono"
                  disabled={!!supplier}
                  transform={(v) => v.toUpperCase().replace(/\s/g, "")}
                  autoFocus={!supplier}
                />
                <div className="@[22rem]:col-span-2">
                  <Text name="name" label="Name" autoComplete="off" autoFocus={!!supplier} />
                </div>
              </div>
              <div className={PAIRS}>
                <Select
                  name="kind"
                  label="Type"
                  options={choicesOf({ supplier: "Supplier", outworker: "Outworker" })}
                />
                {supplier && (
                  <Select
                    name="status"
                    label="Status"
                    options={choicesOf({ active: "Active", inactive: "Inactive" })}
                  />
                )}
                <Select
                  name="currencyCode"
                  label="Currency"
                  placeholder="Choose…"
                  options={currencies.length > 0 ? currencies : choicesOf({ CAD: "CAD" })}
                />
                <Select
                  name="taxCode"
                  label="Purchase tax code"
                  options={[
                    none,
                    ...(retired
                      ? [{ value: carried, label: `${carried} · no longer used, pick another` }]
                      : []),
                    ...taxCodes,
                  ]}
                />
                {supplier && (
                  <>
                    <Select
                      name="homeImport"
                      label="Home or import"
                      options={choicesOf({ home: "Home", import: "Import" })}
                    />
                    <Select name="buyerCode" label="Buyer" options={[none, ...buyers]} />
                  </>
                )}
                <Text name="defaultNominal" label="Default nominal code" autoComplete="off" />
                <Text
                  name="paymentTerms"
                  label="Payment terms"
                  autoComplete="off"
                  placeholder="e.g. Net 30"
                  hint={termsHint}
                />
              </div>
              {supplier && <Area name="notes" label="Notes" />}
            </FormSection>
          </FormColumn>
          <FormColumn>
            <FormSection title="Contact and address" help={HELP_CONTACT}>
              <div className={PAIRS}>
                <Text name="phone" label="Phone" type="tel" autoComplete="off" />
                <Text name="fax" label="Fax" type="tel" autoComplete="off" />
                <Text name="email" label="Email" type="email" autoComplete="off" />
                <Text name="poEmail" label="PO email" type="email" autoComplete="off" />
              </div>
              <Area name="address" label="Address" placeholder="One line per row" />
              <div className={PAIRS}>
                <Text name="city" label="City" autoComplete="off" />
                <RegionBox label="Province" />
                <Text
                  name="postcode"
                  label="Postal code"
                  autoComplete="off"
                  transform={upperCase}
                />
                <Text
                  name="country"
                  validators={COUNTRY_CHECK}
                  label="Country"
                  autoComplete="off"
                  maxLength={2}
                  transform={upperCase}
                />
              </div>
              <Box name="location">
                <LocationField label="Location on the map (for collection stops)" />
              </Box>
            </FormSection>
          </FormColumn>
          <FormColumn className="md:col-span-2 xl:col-span-1">
            <FormSection title="Board orders" help={HELP_BOARD}>
              <div className={PAIRS}>
                <Text
                  name="boardMinMsf"
                  label="Board minimum (MSF)"
                  inputMode="decimal"
                  autoComplete="off"
                />
                {seesCosts && <PremiumBox />}
                <Text
                  name="boardTolerancePct"
                  label="Shipping tolerance (±%)"
                  inputMode="decimal"
                  autoComplete="off"
                />
                <Text
                  name="boardLeadDays"
                  label="Board lead time (days)"
                  inputMode="numeric"
                  autoComplete="off"
                />
                <Text
                  name="boardCoverWeeks"
                  label="Stock sheets: weeks to order"
                  placeholder="4"
                  inputMode="decimal"
                  autoComplete="off"
                />
                <Text
                  name="boardMaxCoverWeeks"
                  label="Stock sheets: most weeks"
                  placeholder="8"
                  inputMode="decimal"
                  autoComplete="off"
                />
              </div>
              <Select
                name="boardBreaks"
                label="Board price breaks count"
                options={choicesOf({ line: "Each line's area", order: "The whole order's area" })}
              />
            </FormSection>
          </FormColumn>
        </WideFormBody>
        <WideFormFooter
          error={
            (shared.notice || error) && (
              <>
                {shared.notice}
                {error && <Refusal message={error} />}
              </>
            )
          }
        >
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <form.SubmitButton>{supplier ? "Save changes" : "Create supplier"}</form.SubmitButton>
        </WideFormFooter>
      </form.AppForm>
    </form>
  );
}

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function NewSupplierDialog({
  onCreated,
  ...dialog
}: DialogProps & { readonly onCreated?: (supplier: Supplier) => void }) {
  return (
    <Dialog {...dialog}>
      <WideFormContent>
        {dialog.open && (
          <SupplierForm
            onSaved={(supplier) => {
              dialog.onOpenChange(false);
              toast.success(`Supplier ${supplier.code} created`, { description: supplier.name });
              onCreated?.(supplier);
            }}
          />
        )}
      </WideFormContent>
    </Dialog>
  );
}

export function EditSupplierDialog({
  supplier,
  ...dialog
}: DialogProps & { readonly supplier: Supplier }) {
  return (
    <Dialog {...dialog}>
      <WideFormContent>
        {dialog.open && (
          <SupplierForm
            supplier={supplier}
            onSaved={() => {
              dialog.onOpenChange(false);
              toast.success(`Supplier ${supplier.code} saved`);
            }}
          />
        )}
      </WideFormContent>
    </Dialog>
  );
}
