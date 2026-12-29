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
import { type ReactNode, useId, useState } from "react";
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
import { HelpTip } from "@/components/help-tip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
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

/** What the form checks before it calls `updateCustomer` (the server checks again). */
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

/** What each group's fields do, for the "?" by its title. */
const HELP = {
  account: [
    ["Status", "an inactive account is greyed out in the list. Nothing is deleted."],
    ["Alternate code", "another code the account is known by, such as its code in accounting."],
    [
      "Item letters",
      "the start of this customer's item and quote numbers, like CPP1000. Draft quotes take new letters; items and sent quotes keep theirs. Left empty, their first item suggests some.",
    ],
  ],
  address: [
    [
      "Billing address",
      "invoices and quotes are addressed here. Goods ship here too, unless the customer has a default delivery address.",
    ],
    ["Province / state", "two letters, like ON. It sets the country."],
    ["On the map", "used to plan trips that deliver here."],
  ],
  trading: [
    ["Tax code", "invoices are taxed at it, unless the delivery address has its own."],
    ["Currency", "orders keep the currency they were entered in."],
    ["Cash account", "flagged on the account and its orders."],
    ["PO number required", "order entry warns when an order has no PO number."],
    [
      "Email invoices",
      "the account takes its invoices by email. The invoice list marks them when the account has an email address.",
    ],
  ],
  sales: [
    [
      "Stage",
      "where it stands in the sales pipeline. Converting a prospect to a customer clears it.",
    ],
    ["Lapsed reason", "why the account stopped buying."],
    ["No further contact", "the marketing campaign export leaves the account out."],
    ["Codes", "how accounts are grouped in lists and reports. The choices are on Setup > Codes."],
  ],
  delivery: [
    ["Call ahead", "the driver phones before arriving."],
    [
      "Delivery code",
      "the area or carrier the goods go by (Setup > Codes). Freight can be priced by it.",
    ],
    [
      "Email proof of delivery",
      "when our driver confirms an all-good delivery, the signed proof (the signature, never the photo) is emailed to the delivery address's contact email, else the order's contact.",
    ],
    [
      "Delivery restrictions",
      "what a delivery to the billing address needs. Each delivery address has its own.",
    ],
  ],
  notes: [["Standing instructions", STANDING_INSTRUCTIONS_HINT]],
} as const;

/** Shown to those who may set it. */
const HELP_HOUSE = [
  "House account",
  "holds RL's own generic items (stock items): any customer can order them, and their stock is Finish stock. Only one account can be the house account, and it never orders.",
] as const;

/** A code select's value as `updateCustomer` takes it. */
const codeOf = (value: string) => (value === NO_CODE ? null : value);

const decodeInput = Schema.decodeUnknownSync(UpdateCustomerInput);

/**
 * "Edit" on a customer's record: the whole account at once, its groups side by side in three
 * columns (two on a tablet, one on a phone). In compact view it fits a laptop's screen.
 */
export function EditCustomerDialog({ customer }: { readonly customer: Customer }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <PencilIcon />
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(90rem,calc(100%-2rem))]">
        <DialogHeader className="flex-row flex-wrap items-baseline gap-x-3 gap-y-1 border-b py-3 pr-12 pl-5 text-left">
          <DialogTitle className="text-base">Edit {customer.name}</DialogTitle>
          <DialogDescription>
            Account <span className="font-mono">{customer.code}</span>
          </DialogDescription>
        </DialogHeader>
        {open && <EditCustomerFields customer={customer} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** Two fields to a row, on a phone too. */
const PAIRS = "grid grid-cols-2 gap-x-3 gap-y-2.5 compact:gap-y-2";
/** Three short fields to a row where the group is wide enough for them, else two. */
const THIRDS = cn(PAIRS, "@[22rem]:grid-cols-3");
/** A column of groups. Its text boxes start two lines tall and grow with what they hold. */
const COLUMN =
  "grid min-w-0 content-start gap-5 compact:gap-4 [&_textarea]:min-h-14 compact:[&_textarea]:min-h-12";

/** A group of fields. `help` says what they do, a field a line, behind a "?" by the title. */
function Section({
  title,
  help,
  children,
}: {
  readonly title: string;
  readonly help: ReadonlyArray<readonly [field: string, text: string]>;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset
      aria-labelledby={id}
      className="compact:gap-2 @container grid min-w-0 content-start gap-2.5"
    >
      <div className="flex items-center gap-1 border-b pb-1">
        <h3 id={id} className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          {title}
        </h3>
        <HelpTip label={title}>
          {help.map(([field, text]) => (
            <p key={field}>
              <span className="text-foreground font-medium">{field}:</span> {text}
            </p>
          ))}
        </HelpTip>
      </div>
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
  const [formError, setFormError] = useState<string | null>(null);

  /**
   * The account as the form opened. A colleague's save reaches `customer` while the form is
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
    // Not set stays not set: the form never clears a tax code.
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
      <div className="grid min-h-0 flex-1 content-start gap-x-7 gap-y-5 overflow-y-auto px-5 pt-3 pb-4 md:grid-cols-2 xl:grid-cols-3">
        <div className={COLUMN}>
          <Section title="Account and contact" help={HELP.account}>
            <div className={THIRDS}>
              <div className="col-span-2">
                <form.AppField name="name">
                  {(f) => <f.TextField label="Name" autoFocus />}
                </form.AppField>
              </div>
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
            <div className={PAIRS}>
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
              <form.AppField name="altCode">
                {(f) => <f.TextField label="Alternate code" />}
              </form.AppField>
              <form.AppField name="itemPrefix">
                {(f) => (
                  <f.TextField
                    label="Item letters (2 to 5)"
                    maxLength={5}
                    autoCapitalize="characters"
                    placeholder={suggestion ? `e.g. ${suggestion}` : "e.g. CPP"}
                    transform={(v) => v.toUpperCase()}
                  />
                )}
              </form.AppField>
              <form.AppField name="phone">
                {(f) => <f.TextField label="Phone" type="tel" />}
              </form.AppField>
              <form.AppField name="fax">
                {(f) => <f.TextField label="Fax" type="tel" />}
              </form.AppField>
              <form.AppField name="email">
                {(f) => <f.TextField label="Email" type="email" />}
              </form.AppField>
            </div>
          </Section>
          <Section title="Billing address" help={HELP.address}>
            <form.AppField name="address">
              {(f) => (
                <f.TextareaField label="Street address" placeholder="One line per row, up to 4" />
              )}
            </form.AppField>
            <div className={THIRDS}>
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
                    regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ??
                    undefined,
                  onSubmit: ({ value, fieldApi }) =>
                    regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ??
                    undefined,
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
              <div className="col-span-2">
                <form.AppField name="location">
                  {() => <LocationField label="Billing address on the map" />}
                </form.AppField>
              </div>
            </div>
          </Section>
        </div>
        <div className={COLUMN}>
          <Section
            title="Credit, tax and trading"
            help={canSetHouse ? [...HELP.trading, HELP_HOUSE] : HELP.trading}
          >
            <div className={THIRDS}>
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
            </div>
            <div className={PAIRS}>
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
                              (f.state.value === ""
                                ? "Invoices can't be issued until it is set. Pick a zero-rated code for an exempt customer."
                                : undefined))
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
                        ? undefined
                        : "New orders take the new currency; orders already entered keep theirs."
                    }
                  />
                )}
              </form.AppField>
              <form.AppField name="taxNumber">
                {(f) => <f.TextField label="Tax number" />}
              </form.AppField>
              <form.AppField name="homeOrExport">
                {(f) => (
                  <f.SelectField
                    label="Home or export"
                    options={[
                      { value: "home", label: "Home" },
                      { value: "export", label: "Export" },
                    ]}
                  />
                )}
              </form.AppField>
            </div>
            <div className={PAIRS}>
              <form.AppField name="cashAccount">
                {(f) => <f.CheckboxField label="Cash account" />}
              </form.AppField>
              <form.AppField name="poRequired">
                {(f) => <f.CheckboxField label="PO number required" />}
              </form.AppField>
              <form.AppField name="emailInvoices">
                {(f) => <f.CheckboxField label="Email invoices" />}
              </form.AppField>
              <form.AppField name="applyDeliveryCharge">
                {(f) => <f.CheckboxField label="Apply delivery charge" />}
              </form.AppField>
              {canSetHouse && (
                <form.AppField name="houseAccount">
                  {(f) => <f.CheckboxField label="House account" />}
                </form.AppField>
              )}
            </div>
          </Section>
          <Section title="Sales" help={HELP.sales}>
            <div className={THIRDS}>
              <form.AppField name="pipelineStage">
                {(f) => (
                  <f.SelectField
                    label="Stage"
                    options={[{ value: NO_CODE, label: "None" }, ...pipelineStageOptions]}
                  />
                )}
              </form.AppField>
              {lapsedReasons.offered && (
                <form.AppField name="lapsedReasonCode">
                  {(f) => <f.SelectField label="Lapsed reason" options={lapsedReasons.options} />}
                </form.AppField>
              )}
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
              <div className="col-span-2 self-end">
                <form.AppField name="noFurtherContact">
                  {(f) => <f.CheckboxField label="No further contact" className="pb-1.5" />}
                </form.AppField>
              </div>
            </div>
          </Section>
        </div>
        <div
          className={cn(
            COLUMN,
            "gap-x-7 compact:gap-x-7 md:col-span-2 md:grid-cols-2 xl:col-span-1 xl:grid-cols-1",
          )}
        >
          <Section title="Delivery" help={HELP.delivery}>
            <form.AppField name="delivery">{() => <DeliveryTermsField dense />}</form.AppField>
            <div className={PAIRS}>
              <form.AppField name="deliveryCode">
                {(f) => (
                  <f.SelectField
                    label="Delivery code"
                    options={[{ value: NO_DELIVERY_CODE, label: "None" }, ...deliveryCodes]}
                  />
                )}
              </form.AppField>
              {zones.offered && (
                <form.AppField name="zoneCode">
                  {(f) => <f.SelectField label="Zone" options={zones.options} />}
                </form.AppField>
              )}
            </div>
            <form.AppField name="emailProofOfDelivery">
              {(f) => <f.CheckboxField label="Email proof of delivery" />}
            </form.AppField>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">Delivery restrictions</legend>
              <div className={THIRDS}>
                {restrictions.map((r) => (
                  <form.AppField key={r} name={r}>
                    {(f) => <f.CheckboxField label={restrictionLabels[r]} />}
                  </form.AppField>
                ))}
              </div>
            </fieldset>
          </Section>
          <Section title="Instructions and notes" help={HELP.notes}>
            <form.AppField name="deliveryInstructions">
              {(f) => (
                <f.TextareaField
                  label="Standing instructions"
                  placeholder={STANDING_INSTRUCTIONS_PLACEHOLDER}
                />
              )}
            </form.AppField>
            <form.AppField name="notes">
              {(f) => <f.TextareaField label="Account notes" />}
            </form.AppField>
          </Section>
        </div>
      </div>
      <DialogFooter className="bg-muted/30 flex-row flex-wrap items-center justify-end border-t px-5 py-3">
        {formError && (
          <p role="alert" className="text-destructive mr-auto text-sm">
            {formError}
          </p>
        )}
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
