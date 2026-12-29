import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CreditStatus,
  type Customer,
  countryOfRegion,
  type HomeOrExport,
  type PipelineStage,
  regionCountryMismatch,
  UpdateCustomerInput,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import {
  DeliveryTermsDraftSchema,
  DeliveryTermsField,
  draftOf,
  termsOf,
} from "@/components/delivery/delivery-terms";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
} from "@/components/delivery/location-field";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import {
  customerKeys,
  customersListKey,
  itemPrefixSuggestionAtom,
  repCodesAtom,
  updateCustomerMutation,
} from "@/rpc/customers";
import {
  COUNTRY_OPTIONS,
  exportTaxHint,
  NO_CODE,
  useAccountCodeOptions,
  useCurrencyOptions,
  useDeliveryCodeOptions,
  useTaxCodeOptions,
} from "./code-choices";
import {
  creditStatuses,
  creditStatusMeta,
  describeCustomerError,
  failureOf,
  pipelineStageOptions,
} from "./customer-meta";
import { restrictionLabels, restrictions } from "./delivery-address-dialog";
import {
  STANDING_INSTRUCTIONS_HINT,
  STANDING_INSTRUCTIONS_PLACEHOLDER,
} from "./standing-instructions";

const NO_REP = "__none";
const NO_DELIVERY_CODE = "__none";

const optionalEmail = Schema.String.check(
  Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
);

/** What the sheet checks before it calls `updateCustomer` (the server checks again). */
const EditCustomerForm = Schema.Struct({
  name: Schema.String.check(
    Schema.makeFilter((s: string) => s.trim() !== "", { message: "Enter a name" }),
  ),
  address: Schema.String.check(
    Schema.makeFilter((s: string) => s.split("\n").filter((l) => l.trim()).length <= 4, {
      message: "At most 4 lines",
    }),
  ),
  city: Schema.String,
  region: Schema.String.pipe(
    Schema.check(Schema.isPattern(/^([A-Za-z]{2})?$/, { message: "Two letters, like ON" })),
  ),
  country: Schema.String,
  postcode: Schema.String,
  phone: Schema.String,
  fax: Schema.String,
  email: optionalEmail,
  repCode: Schema.String,
  status: Schema.Literals(["active", "inactive"]),
  altCode: Schema.String,
  classificationCode: Schema.String,
  areaCode: Schema.String,
  marketCode: Schema.String,
  sectorCode: Schema.String,
  enquirySourceCode: Schema.String,
  noFurtherContact: Schema.Boolean,
  lapsedReasonCode: Schema.String,
  pipelineStage: Schema.String,
  creditStatus: Schema.Literals(creditStatuses as [CreditStatus, ...Array<CreditStatus>]),
  creditLimit: Schema.UndefinedOr(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "Can't be negative" })),
  ),
  paymentTerms: Schema.String,
  taxNumber: Schema.String,
  emailInvoices: Schema.Boolean,
  taxCode: Schema.String,
  currencyCode: Schema.String,
  poRequired: Schema.Boolean,
  homeOrExport: Schema.Literals(["home", "export"]),
  cashAccount: Schema.Boolean,
  applyDeliveryCharge: Schema.Boolean,
  emailProofOfDelivery: Schema.Boolean,
  deliveryCode: Schema.String,
  houseAccount: Schema.Boolean,
  itemPrefix: Schema.String.pipe(
    Schema.check(
      Schema.isPattern(/^([A-Za-z]{2,5})?$/, { message: "Two to five letters, like CPP" }),
    ),
    Schema.check(
      Schema.makeFilter((s: string) => s.toUpperCase() !== "XXX", {
        message: "XXX is kept for quotes with no customer",
      }),
    ),
  ),
  delivery: DeliveryTermsDraftSchema,
  zoneCode: Schema.String,
  trailer_40ft: Schema.Boolean,
  short_vehicle: Schema.Boolean,
  tail_lift: Schema.Boolean,
  pallet_truck: Schema.Boolean,
  booking_24h: Schema.Boolean,
  location: LocationText,
  deliveryInstructions: Schema.String,
  notes: Schema.String,
});

/** A code select's value as `updateCustomer` takes it. */
const codeOf = (value: string) => (value === NO_CODE ? null : value);

const decodeInput = Schema.decodeUnknownSync(UpdateCustomerInput);

/** "Edit" on a customer's record: the account's details in a side sheet. */
export function EditCustomerSheet({ customer }: { readonly customer: Customer }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <PencilIcon />
          Edit
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b px-6 py-5">
          <SheetTitle>Edit {customer.name}</SheetTitle>
          <SheetDescription>
            Account <span className="font-mono">{customer.code}</span>
          </SheetDescription>
        </SheetHeader>
        {open && <EditCustomerFields customer={customer} onDone={() => setOpen(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function Section({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="grid gap-4">
      <legend className="text-muted-foreground mb-3 text-xs font-semibold tracking-wide uppercase">
        {title}
      </legend>
      {description && <p className="text-muted-foreground -mt-2 text-sm">{description}</p>}
      {children}
    </fieldset>
  );
}

function EditCustomerFields({
  customer,
  onDone,
}: {
  readonly customer: Customer;
  readonly onDone: () => void;
}) {
  const updateCustomer = useAtomSet(updateCustomerMutation, { mode: "promiseExit" });
  const reps = AsyncResult.getOrElse(useAtomValue(repCodesAtom), () => []);
  const { can, canCall } = useAccess();
  /** Which account is the house account changes how its items sell: setup only. */
  const canSetHouse = can("setup.edit");
  const suggestion = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(canCall("suggestItemPrefix"), () => itemPrefixSuggestionAtom(customer.code)),
    ),
    () => null,
  );
  const taxCodes = useTaxCodeOptions(customer.taxCode);
  const currencies = useCurrencyOptions(customer.currencyCode);
  const deliveryCodes = useDeliveryCodeOptions(customer.deliveryCode);
  const classifications = useAccountCodeOptions(
    "classification",
    customer.classificationCode,
    "No classification",
  );
  const areas = useAccountCodeOptions("area", customer.areaCode, "No area");
  const markets = useAccountCodeOptions("market", customer.marketCode, "No market");
  const sectors = useAccountCodeOptions("sector", customer.sectorCode, "No sector");
  const sources = useAccountCodeOptions(
    "enquiry_source",
    customer.enquirySourceCode,
    "No enquiry source",
  );
  const lapsedReasons = useAccountCodeOptions(
    "lapsed_reason",
    customer.sales.lapsedReasonCode,
    "Not lapsed",
  );
  const zones = useAccountCodeOptions("zone", customer.zoneCode, "No zone");
  const grouped = [classifications, areas, markets, sectors, sources].some((c) => c.offered);
  const [formError, setFormError] = useState<string | null>(null);

  /**
   * The account as the sheet opened. A colleague's save reaches `customer` while the sheet is
   * open: only what is changed here is sent, so theirs stays. A retired code the account still
   * carries goes unsent too, as the server refuses one.
   */
  const [opened] = useState(() => ({
    name: customer.name,
    address: customer.addressLines.join("\n"),
    city: customer.city,
    region: customer.region,
    country: customer.country as string,
    postcode: customer.postcode,
    phone: customer.phone,
    fax: customer.fax,
    email: customer.email,
    repCode: customer.repCode ?? NO_REP,
    status: (customer.inactive ? "inactive" : "active") as "active" | "inactive",
    altCode: customer.altCode,
    classificationCode: customer.classificationCode ?? NO_CODE,
    areaCode: customer.areaCode ?? NO_CODE,
    marketCode: customer.marketCode ?? NO_CODE,
    sectorCode: customer.sectorCode ?? NO_CODE,
    enquirySourceCode: customer.enquirySourceCode ?? NO_CODE,
    noFurtherContact: customer.sales.noFurtherContact,
    lapsedReasonCode: customer.sales.lapsedReasonCode ?? NO_CODE,
    pipelineStage: customer.pipelineStage ?? NO_CODE,
    creditStatus: customer.creditStatus as CreditStatus,
    creditLimit: customer.creditLimit as number | undefined,
    paymentTerms: customer.paymentTerms,
    taxNumber: customer.taxNumber,
    emailInvoices: customer.emailInvoices,
    taxCode: customer.taxCode ?? "",
    currencyCode: customer.currencyCode as string,
    poRequired: customer.poRequired,
    homeOrExport: customer.homeOrExport as HomeOrExport,
    cashAccount: customer.cashAccount,
    applyDeliveryCharge: customer.applyDeliveryCharge,
    emailProofOfDelivery: customer.emailProofOfDelivery,
    deliveryCode: customer.deliveryCode ?? NO_DELIVERY_CODE,
    houseAccount: customer.houseAccount,
    itemPrefix: customer.itemPrefix ?? "",
    delivery: draftOf(customer),
    zoneCode: customer.zoneCode ?? NO_CODE,
    trailer_40ft: customer.deliveryRestrictions.includes("trailer_40ft"),
    short_vehicle: customer.deliveryRestrictions.includes("short_vehicle"),
    tail_lift: customer.deliveryRestrictions.includes("tail_lift"),
    pallet_truck: customer.deliveryRestrictions.includes("pallet_truck"),
    booking_24h: customer.deliveryRestrictions.includes("booking_24h"),
    location: locationText(customer.location),
    deliveryInstructions: customer.deliveryInstructions,
    notes: customer.notes,
  }));
  const fieldsOf = (value: typeof opened) => ({
    name: value.name.trim(),
    addressLines: value.address
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
    city: value.city.trim(),
    region: value.region.trim().toUpperCase(),
    country: value.country,
    postcode: value.postcode.trim().toUpperCase(),
    phone: value.phone.trim(),
    fax: value.fax.trim(),
    email: value.email.trim(),
    repCode: value.repCode === NO_REP ? null : value.repCode,
    inactive: value.status === "inactive",
    altCode: value.altCode.trim(),
    classificationCode: codeOf(value.classificationCode),
    areaCode: codeOf(value.areaCode),
    marketCode: codeOf(value.marketCode),
    sectorCode: codeOf(value.sectorCode),
    enquirySourceCode: codeOf(value.enquirySourceCode),
    noFurtherContact: value.noFurtherContact,
    lapsedReasonCode: codeOf(value.lapsedReasonCode),
    pipelineStage: value.pipelineStage === NO_CODE ? null : (value.pipelineStage as PipelineStage),
    creditStatus: value.creditStatus,
    creditLimit: value.creditLimit ?? 0,
    paymentTerms: value.paymentTerms.trim(),
    taxNumber: value.taxNumber.trim(),
    emailInvoices: value.emailInvoices,
    // Not set stays not set: the sheet never clears a tax code.
    ...(value.taxCode ? { taxCode: value.taxCode } : {}),
    currencyCode: value.currencyCode,
    poRequired: value.poRequired,
    homeOrExport: value.homeOrExport,
    cashAccount: value.cashAccount,
    applyDeliveryCharge: value.applyDeliveryCharge,
    emailProofOfDelivery: value.emailProofOfDelivery,
    deliveryCode: value.deliveryCode === NO_DELIVERY_CODE ? null : value.deliveryCode,
    ...(canSetHouse ? { houseAccount: value.houseAccount } : {}),
    itemPrefix: value.itemPrefix.trim() === "" ? null : value.itemPrefix.trim().toUpperCase(),
    ...termsOf(value.delivery),
    zoneCode: codeOf(value.zoneCode),
    deliveryRestrictions: restrictions.filter((r) => value[r]),
    location: locationOf(value.location),
    deliveryInstructions: value.deliveryInstructions.trim(),
    notes: value.notes.trim(),
  });

  const form = useAppForm({
    defaultValues: opened,
    validators: { onChange: Schema.toStandardSchemaV1(EditCustomerForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const before: Record<string, unknown> = fieldsOf(opened);
      const after = fieldsOf(value);
      const terms = Object.keys(termsOf(value.delivery));
      const differs = (key: string) =>
        JSON.stringify(after[key as keyof typeof after]) !== JSON.stringify(before[key]);
      // The delivery terms are one choice, and so are a province and its country.
      const together = [terms, ["region", "country"]];
      const changed = Object.entries(after).filter(
        ([key]) =>
          differs(key) || together.some((group) => group.includes(key) && group.some(differs)),
      );
      if (changed.length === 0) return onDone();
      const payload = decodeInput({ code: customer.code, ...Object.fromEntries(changed) });
      const keys = customerKeys(customer.code);
      const exit = await updateCustomer({
        payload,
        reactivityKeys: [keys.record, customersListKey],
      });
      if (exit._tag === "Success") {
        toast.success("Customer saved");
        onDone();
        return;
      }
      setFormError(describeCustomerError(failureOf(exit)));
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="grid flex-1 gap-8 overflow-y-auto px-6 py-6">
        <Section title="Account">
          <form.AppField name="name">{(f) => <f.TextField label="Name" />}</form.AppField>
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="repCode">
              {(f) => (
                <f.SelectField
                  label="Rep"
                  options={[
                    { value: NO_REP, label: "No rep" },
                    ...reps.map((r) => ({
                      value: r.code,
                      label: r.description ? `${r.description} (${r.code})` : r.code,
                    })),
                    // Keep a code that's no longer in the table selectable.
                    ...(customer.repCode && !reps.some((r) => r.code === customer.repCode)
                      ? [{ value: customer.repCode, label: customer.repCode }]
                      : []),
                  ]}
                />
              )}
            </form.AppField>
            <form.AppField name="status">
              {(f) => (
                <f.SelectField
                  label="Status"
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                />
              )}
            </form.AppField>
          </div>
          <form.AppField name="altCode">
            {(f) => (
              <f.TextField
                label="Alternate code"
                className="sm:max-w-56"
                description="Another code the account is known by, such as its code in accounting."
              />
            )}
          </form.AppField>
        </Section>

        {grouped && (
          <Section
            title="Classification"
            description="How the account is grouped in lists and reports. The codes are on Setup > Codes."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {classifications.offered && (
                <form.AppField name="classificationCode">
                  {(f) => (
                    <f.SelectField label="Classification" options={classifications.options} />
                  )}
                </form.AppField>
              )}
              {areas.offered && (
                <form.AppField name="areaCode">
                  {(f) => <f.SelectField label="Area" options={areas.options} />}
                </form.AppField>
              )}
              {markets.offered && (
                <form.AppField name="marketCode">
                  {(f) => <f.SelectField label="Market" options={markets.options} />}
                </form.AppField>
              )}
              {sectors.offered && (
                <form.AppField name="sectorCode">
                  {(f) => <f.SelectField label="Sector" options={sectors.options} />}
                </form.AppField>
              )}
              {sources.offered && (
                <form.AppField name="enquirySourceCode">
                  {(f) => <f.SelectField label="Enquiry source" options={sources.options} />}
                </form.AppField>
              )}
            </div>
          </Section>
        )}

        <Section title="Sales">
          <form.AppField name="pipelineStage">
            {(f) => (
              <f.SelectField
                label="Stage"
                className="sm:max-w-72"
                description="Where it stands in the sales pipeline. Converting a prospect to a customer clears it."
                options={[{ value: NO_CODE, label: "None" }, ...pipelineStageOptions]}
              />
            )}
          </form.AppField>
          <form.AppField name="noFurtherContact">
            {(f) => (
              <f.CheckboxField
                label="No further contact"
                description="The account is not to be contacted again. The marketing campaign export leaves it out."
              />
            )}
          </form.AppField>
          {lapsedReasons.offered && (
            <form.AppField name="lapsedReasonCode">
              {(f) => (
                <f.SelectField
                  label="Lapsed reason"
                  className="sm:max-w-72"
                  description="Why the account stopped buying. The codes are on Setup > Codes."
                  options={lapsedReasons.options}
                />
              )}
            </form.AppField>
          )}
        </Section>

        <Section title="Contact">
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="phone">
              {(f) => <f.TextField label="Phone" type="tel" />}
            </form.AppField>
            <form.AppField name="fax">
              {(f) => <f.TextField label="Fax" type="tel" />}
            </form.AppField>
          </div>
          <form.AppField name="email">
            {(f) => <f.TextField label="Email" type="email" />}
          </form.AppField>
        </Section>

        <Section
          title="Billing address (bill-to)"
          description="Invoices and quotes are addressed here. Goods ship here too, unless the customer has a default delivery address."
        >
          <form.AppField name="address">
            {(f) => (
              <f.TextareaField
                label="Street address"
                description="Street lines, one per row, up to 4."
                rows={3}
              />
            )}
          </form.AppField>
          <div className="grid gap-4 sm:grid-cols-[1fr_7rem_9rem_8rem]">
            <form.AppField name="city">{(f) => <f.TextField label="City" />}</form.AppField>
            <form.AppField
              name="region"
              listeners={{
                // A province or state is in its country: picking one sets it.
                onChange: ({ value }) => {
                  const country = countryOfRegion(value);
                  if (country !== null) form.setFieldValue("country", country);
                },
              }}
            >
              {(f) => <f.TextField label="Province / state" transform={(v) => v.toUpperCase()} />}
            </form.AppField>
            <form.AppField name="postcode">
              {(f) => <f.TextField label="Postcode" transform={(v) => v.toUpperCase()} />}
            </form.AppField>
            <form.AppField
              name="country"
              validators={{
                onChangeListenTo: ["region"],
                onChange: ({ value, fieldApi }) =>
                  regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ?? undefined,
                onSubmit: ({ value, fieldApi }) =>
                  regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ?? undefined,
              }}
            >
              {(f) => (
                <f.SelectField
                  label="Country"
                  options={
                    COUNTRY_OPTIONS.some((o) => o.value === customer.country)
                      ? COUNTRY_OPTIONS
                      : [...COUNTRY_OPTIONS, { value: customer.country, label: customer.country }]
                  }
                />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section title="Credit and terms">
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="creditStatus">
              {(f) => (
                <f.SelectField
                  label="Credit status"
                  options={creditStatuses.map((s) => ({
                    value: s,
                    label: creditStatusMeta[s].label,
                  }))}
                />
              )}
            </form.AppField>
            <form.AppField name="creditLimit">
              {(f) => <f.NumberField label="Credit limit" min={0} step="100" />}
            </form.AppField>
            <form.AppField name="paymentTerms">
              {(f) => <f.TextField label="Payment terms" placeholder="30 days net" />}
            </form.AppField>
            <form.AppField name="taxNumber">
              {(f) => <f.TextField label="Tax number" />}
            </form.AppField>
          </div>
          <form.AppField name="emailInvoices">
            {(f) => (
              <f.CheckboxField
                label="Email invoices"
                description="The account takes its invoices by email. With an email address above, the invoice list marks them."
              />
            )}
          </form.AppField>
        </Section>

        <Section title="Tax and currency">
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="taxCode">
              {(f) => (
                <form.Subscribe selector={(state) => state.values.country}>
                  {(country) => (
                    <f.SelectField
                      label="Tax code"
                      placeholder="Not set"
                      options={taxCodes.options}
                      description={
                        taxCodes.loaded && taxCodes.options.length === 0
                          ? "No tax codes are set up yet: add them under Setup > Codes."
                          : (exportTaxHint(taxCodes.options, f.state.value, country) ??
                            (customer.taxCode === null
                              ? "Not set: this customer's invoices can't be issued until it is. Pick a zero-rated code for an exempt customer."
                              : "Invoices are taxed at this code, unless the delivery address has its own."))
                      }
                    />
                  )}
                </form.Subscribe>
              )}
            </form.AppField>
            <form.AppField name="currencyCode">
              {(f) => (
                <f.SelectField
                  label="Currency"
                  options={currencies}
                  description={
                    f.state.value === customer.currencyCode
                      ? "Orders keep the currency they were entered in."
                      : "New orders take the new currency; orders already entered keep theirs."
                  }
                />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section title="Trading">
          <form.AppField name="homeOrExport">
            {(f) => (
              <f.SelectField
                label="Home or export"
                className="sm:max-w-56"
                options={[
                  { value: "home", label: "Home" },
                  { value: "export", label: "Export" },
                ]}
              />
            )}
          </form.AppField>
          <form.AppField name="cashAccount">
            {(f) => (
              <f.CheckboxField
                label="Cash account"
                description="Flagged on the account and its orders."
              />
            )}
          </form.AppField>
          <form.AppField name="applyDeliveryCharge">
            {(f) => <f.CheckboxField label="Apply delivery charge" />}
          </form.AppField>
          <form.AppField name="poRequired">
            {(f) => (
              <f.CheckboxField
                label="PO number required"
                description="Order entry warns when an order is entered without their PO number."
              />
            )}
          </form.AppField>
          {canSetHouse && (
            <form.AppField name="houseAccount">
              {(f) => (
                <f.CheckboxField
                  label="House account"
                  description="Holds RL's own generic items (stock items): any customer can order them, and their stock is Finish stock. Only one account can be the house account, and it never orders."
                />
              )}
            </form.AppField>
          )}
        </Section>

        <Section title="Item numbers">
          <form.AppField name="itemPrefix">
            {(f) => (
              <f.TextField
                label="Item letters (2 to 5)"
                className="sm:max-w-56"
                maxLength={5}
                autoCapitalize="characters"
                placeholder={suggestion ? `e.g. ${suggestion}` : "e.g. CPP"}
                transform={(v) => v.toUpperCase()}
                description={
                  customer.itemPrefix === null && suggestion
                    ? `The start of this customer's item and quote numbers. Left empty, their first one takes ${suggestion}.`
                    : "The start of this customer's item and quote numbers, like CPP1000. Draft quotes take new letters; items and sent quotes keep theirs."
                }
              />
            )}
          </form.AppField>
        </Section>

        <Section title="Delivery">
          <form.AppField name="delivery">{() => <DeliveryTermsField />}</form.AppField>
          <form.AppField name="emailProofOfDelivery">
            {(f) => (
              <f.CheckboxField
                label="Email proof of delivery"
                description="When our driver confirms an all-good delivery, the customer is emailed the signed proof (the signature, never the photo) at the delivery address's contact email, else the order's contact."
              />
            )}
          </form.AppField>
          <form.AppField name="deliveryCode">
            {(f) => (
              <f.SelectField
                label="Delivery code"
                className="sm:max-w-72"
                description="The area or carrier the account's goods go by (Setup > Codes). Freight can be priced by it."
                options={[{ value: NO_DELIVERY_CODE, label: "None" }, ...deliveryCodes]}
              />
            )}
          </form.AppField>
          {zones.offered && (
            <form.AppField name="zoneCode">
              {(f) => (
                <f.SelectField label="Zone" className="sm:max-w-72" options={zones.options} />
              )}
            </form.AppField>
          )}
          <fieldset className="grid gap-3">
            <legend className="mb-1 text-sm font-medium">Delivery restrictions</legend>
            <p className="text-muted-foreground text-sm">
              What a delivery to the billing address needs. Each delivery address has its own.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {restrictions.map((r) => (
                <form.AppField key={r} name={r}>
                  {(f) => <f.CheckboxField label={restrictionLabels[r]} />}
                </form.AppField>
              ))}
            </div>
          </fieldset>
          <form.AppField name="location">
            {() => <LocationField label="Billing address on the map" />}
          </form.AppField>
        </Section>

        <Section title="Standing instructions">
          <form.AppField name="deliveryInstructions">
            {(f) => (
              <f.TextareaField
                label="Standing instructions"
                description={STANDING_INSTRUCTIONS_HINT}
                placeholder={STANDING_INSTRUCTIONS_PLACEHOLDER}
                rows={3}
              />
            )}
          </form.AppField>
        </Section>

        <Section title="Notes">
          <form.AppField name="notes">
            {(f) => <f.TextareaField label="Account notes" rows={3} />}
          </form.AppField>
        </Section>
      </div>
      <SheetFooter className="bg-muted/30 border-t px-6 py-4">
        {formError && (
          <p role="alert" className="text-destructive mr-auto text-sm">
            {formError}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.AppForm>
            <form.SubmitButton>Save</form.SubmitButton>
          </form.AppForm>
        </div>
      </SheetFooter>
    </form>
  );
}
