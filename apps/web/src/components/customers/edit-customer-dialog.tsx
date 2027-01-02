import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CreditStatus,
  type Customer,
  type HomeOrExport,
  MAX_NAME,
  type PipelineStage,
  regionCountryMismatch,
  regionToSave,
  UpdateCustomerInput,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AskStaff } from "@/components/asks/ask-staff";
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
  movedPin,
} from "@/components/delivery/location-field";
import { useAppForm } from "@/components/form";
import {
  printsDifferently,
  useWarnOfOldAddress,
} from "@/components/purchasing/sent-to-old-address";
import { Refusal } from "@/components/refusal";
import { RegionField, regionCheck } from "@/components/region-field";
import { useSharedForm } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import {
  FormColumn,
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
import { termsHint } from "@/lib/terms-hint";
import { staffDirectoryAtom } from "@/rpc/access";
import { queryIf } from "@/rpc/allowed";
import {
  crmTasksKey,
  customerKeys,
  customersListKey,
  customerTasksAtom,
  itemPrefixSuggestionAtom,
  repCodesAtom,
  updateCustomerMutation,
} from "@/rpc/customers";
import { companySettingsAtom } from "@/rpc/invoices";
import { purchasingKey } from "@/rpc/purchasing";
import { quotesKey } from "@/rpc/quotes";
import {
  COUNTRY_OPTIONS,
  NO_CODE,
  taxSuggestionHint,
  usCurrencyHint,
  useAccountCodeOptions,
  useCurrencyOptions,
  useDeliveryCodeOptions,
  useTaxCodeOptions,
  useTaxSuggestion,
} from "./code-choices";
import {
  creditStatuses,
  creditStatusMeta,
  describeCustomerError,
  failureOf,
  pipelineStageOptions,
} from "./customer-meta";
import { restrictionLabels, restrictions } from "./delivery-address-dialog";
import { followUpsToMove, MoveFollowUps } from "./move-follow-ups";
import {
  DRIVER_NOTE_HINT,
  DRIVER_NOTE_PLACEHOLDER,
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
    Schema.isMaxLength(MAX_NAME, { message: `At most ${MAX_NAME} characters` }),
  ),
  address: Schema.String.check(
    Schema.makeFilter((s: string) => s.split("\n").filter((l) => l.trim()).length <= 4, {
      message: "At most 4 lines",
    }),
  ),
  city: Schema.String,
  region: Schema.String,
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
  prepayOrders: Schema.UndefinedOr(
    Schema.Int.annotate({ message: "Enter a whole number" }).check(
      Schema.isBetween({ minimum: 1, maximum: 99 }, { message: "From 1 to 99, or leave it empty" }),
    ),
  ),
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
  signedBolRequired: Schema.Boolean,
  notifyBeforeShipping: Schema.Boolean,
  invoiceBeforeShipping: Schema.Boolean,
  carrierName: Schema.String,
  freightBillTo: Schema.String,
  freightClass: Schema.String,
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
  driverNote: Schema.String,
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
    ["Province / state", "its name or two letters, like ON. It sets the country."],
    ["On the map", "used to plan trips that deliver here."],
  ],
  trading: [
    [
      "Credit status",
      "On stop refuses orders and shipping. Pro forma holds shipping until a payment is recorded on the order. The others are only shown.",
    ],
    [
      "Tax code",
      "invoices are taxed at it, unless the goods go to another province or the address has its own.",
    ],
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
      "Usual carrier, Bill freight to and Freight class",
      "filled in on each new BOL that goes by carrier. A delivery address can have its own.",
    ],
    [
      "Signed BOL required to invoice",
      "a shipment's invoice can't be issued until its BOL has a proof of delivery.",
    ],
    [
      "Notify before shipping, Invoice before shipping",
      "a BOL to this customer can't ship until whoever ships it ticks that the customer was told, or was sent the invoice. A delivery address can ask for it too.",
    ],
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
  notes: [
    ["Standing instructions", STANDING_INSTRUCTIONS_HINT],
    ["Driver only", DRIVER_NOTE_HINT],
  ],
} as const;

/** Shown to those who may set it. */
const HELP_HOUSE = [
  "House account",
  "holds RL's own generic items (stock items): any customer can order them, and their stock is Finish stock. Only one account can be the house account, and it never orders.",
] as const;

/** Shown to those who may not set them. */
const HELP_CREDIT = ["Credit status, credit limit and payment terms", "set by Accounts."] as const;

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
      <WideFormContent>
        <WideFormHeader title={`Edit ${customer.name}`}>
          Account <span className="font-mono">{customer.code}</span>
        </WideFormHeader>
        {open && <EditCustomerFields customer={customer} onDone={() => setOpen(false)} />}
      </WideFormContent>
    </Dialog>
  );
}

/** The account as the form holds it. */
const valuesOf = (customer: Customer) => ({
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
  prepayOrders: customer.prepayOrders ?? (undefined as number | undefined),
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
  signedBolRequired: customer.signedBolRequired,
  notifyBeforeShipping: customer.notifyBeforeShipping,
  invoiceBeforeShipping: customer.invoiceBeforeShipping,
  carrierName: customer.carrierName,
  freightBillTo: customer.freightBillTo,
  freightClass: customer.freightClass,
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
  driverNote: customer.driverNote,
  notes: customer.notes,
});

function EditCustomerFields({
  customer,
  onDone,
}: {
  readonly customer: Customer;
  readonly onDone: () => void;
}) {
  const updateCustomer = useAtomSet(updateCustomerMutation, { mode: "promiseExit" });
  const warnOfOldAddress = useWarnOfOldAddress();
  const reps = AsyncResult.getOrElse(useAtomValue(repCodesAtom), () => []);
  const { can, canCall } = useAccess();
  /** Which account is the house account changes how its items sell: setup only. */
  const canSetHouse = can("setup.edit");
  /** Credit status, credit limit and payment terms are accounting's to set. */
  const canSetCredit = can("credit.edit");
  const suggestion = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(canCall("suggestItemPrefix"), () => itemPrefixSuggestionAtom(customer.code)),
    ),
    () => null,
  );
  const taxCodes = useTaxCodeOptions(customer.taxCode);
  const suggestTax = useTaxSuggestion(taxCodes.options);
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
  /** The first orders an account put on pro forma prepays; undefined until the setting is read. */
  const prepayDefault = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("getCompanySettings"), () => companySettingsAtom)),
    () => null,
  )?.prepayOrdersDefault;
  const [formError, setFormError] = useState<string | null>(null);
  const tasks = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("pageCrmTasks"), () => customerTasksAtom(customer.code))),
    () => null,
  );
  const staff = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("listStaffDirectory"), () => staffDirectoryAtom)),
    () => null,
  );
  const [moveFollowUps, setMoveFollowUps] = useState(true);
  /** The open follow-ups that would go to `repCode`, as chosen in the form. */
  const movingTo = (repCode: string) =>
    followUpsToMove({
      tasks: tasks ?? [],
      staff: staff ?? [],
      oldRep: customer.repCode,
      newRep: repCode === NO_REP ? null : repCode,
    });

  const [opened] = useState(() => valuesOf(customer));
  const fieldsOf = (value: typeof opened) => ({
    name: value.name.trim(),
    addressLines: value.address
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
    city: value.city.trim(),
    region: regionToSave(value.region, value.country),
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
    ...(canSetCredit
      ? {
          creditStatus: value.creditStatus,
          prepayOrders: value.prepayOrders ?? null,
          creditLimit: value.creditLimit ?? 0,
          paymentTerms: value.paymentTerms.trim(),
        }
      : {}),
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
    signedBolRequired: value.signedBolRequired,
    notifyBeforeShipping: value.notifyBeforeShipping,
    invoiceBeforeShipping: value.invoiceBeforeShipping,
    carrierName: value.carrierName.trim(),
    freightBillTo: value.freightBillTo.trim(),
    freightClass: value.freightClass.trim(),
    deliveryCode: value.deliveryCode === NO_DELIVERY_CODE ? null : value.deliveryCode,
    ...(canSetHouse ? { houseAccount: value.houseAccount } : {}),
    itemPrefix: value.itemPrefix.trim() === "" ? null : value.itemPrefix.trim().toUpperCase(),
    ...termsOf(value.delivery),
    zoneCode: codeOf(value.zoneCode),
    deliveryRestrictions: restrictions.filter((r) => value[r]),
    location: locationOf(value.location),
    deliveryInstructions: value.deliveryInstructions.trim(),
    driverNote: value.driverNote.trim(),
    notes: value.notes.trim(),
  });

  const form = useAppForm({
    defaultValues: opened,
    validators: { onChange: Schema.toStandardSchemaV1(EditCustomerForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const before: Record<string, unknown> = fieldsOf(shared.base);
      const after = fieldsOf(value);
      const terms = Object.keys(termsOf(value.delivery));
      const differs = (key: string) =>
        JSON.stringify(after[key as keyof typeof after]) !== JSON.stringify(before[key]);
      // The delivery terms are one choice, and so are a province and its country, and credit
      // status and the orders it prepays: a number left empty means every order, and is sent.
      const together = [terms, ["region", "country"], ["creditStatus", "prepayOrders"]];
      const changed = Object.entries(after).filter(
        ([key]) =>
          differs(key) || together.some((group) => group.includes(key) && group.some(differs)),
      );
      if (changed.length === 0) return onDone();
      const pin = movedPin(value, opened);
      const moving = movingTo(value.repCode);
      const move = differs("repCode") && moveFollowUps && moving.to !== null && moving.count > 0;
      const payload = decodeInput({
        code: customer.code,
        opened: shared.changes(fieldsOf).opened,
        ...Object.fromEntries(
          // Never offered the usual number, so an empty one wasn't chosen: the server fills it in.
          changed.filter(
            ([key, v]) =>
              key !== "prepayOrders" ||
              v !== null ||
              prepayDefault !== undefined ||
              opened.creditStatus === "pro_forma",
          ),
        ),
        ...pin,
        ...(move ? { moveFollowUps: true } : {}),
      });
      const keys = customerKeys(customer.code);
      const exit = await updateCustomer({
        payload,
        reactivityKeys: [
          keys.record,
          customersListKey,
          purchasingKey,
          ...(move ? [keys.tasks, crmTasksKey, quotesKey] : []),
        ],
      });
      if (exit._tag === "Success") {
        toast.success("Customer saved");
        if (printsDifferently(customer, exit.value)) {
          await warnOfOldAddress({ customerCode: customer.code });
        }
        onDone();
        return;
      }
      shared.refused();
      setFormError(describeCustomerError(failureOf(exit)));
    },
  });
  // Where the account stands in sales is a record of its own within it.
  const record = useMemo(() => ({ ...customer, ...customer.sales }), [customer]);
  const shared = useSharedForm(form, {
    record,
    valuesOf: (from: typeof record | undefined) => valuesOf(from ?? customer),
    names: {
      altCode: "Alternate code",
      country: "Country",
      currencyCode: "Currency",
      enquirySourceCode: "Enquiry source",
      itemPrefix: "Item letters",
      pipelineStage: "Stage",
      prepayOrders: "Orders to prepay",
      poRequired: "PO number required",
      repCode: "Rep",
      region: "Province / state",
      zoneCode: "Zone",
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className={WIDE_FORM}
    >
      <WideFormBody>
        <FormColumn>
          <FormSection title="Account and contact" help={HELP.account}>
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
              <form.Subscribe selector={(state) => state.values.repCode}>
                {(repCode) => (
                  <div className="order-last col-span-full empty:hidden">
                    <MoveFollowUps
                      {...movingTo(repCode)}
                      checked={moveFollowUps}
                      onChange={setMoveFollowUps}
                    />
                  </div>
                )}
              </form.Subscribe>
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
          </FormSection>
          <FormSection title="Billing address" help={HELP.address}>
            <form.AppField name="address">
              {(f) => (
                <f.TextareaField label="Street address" placeholder="One line per row, up to 4" />
              )}
            </form.AppField>
            <div className={THIRDS}>
              <form.AppField name="city">{(f) => <f.TextField label="City" />}</form.AppField>
              <form.AppField name="region" validators={regionCheck("country")}>
                {() => (
                  <form.Subscribe selector={(s) => [s.values.country, s.values.postcode] as const}>
                    {([country, postcode]) => (
                      <RegionField
                        country={country}
                        onCountry={(c) => form.setFieldValue("country", c)}
                        postcode={postcode}
                      />
                    )}
                  </form.Subscribe>
                )}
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
          </FormSection>
        </FormColumn>
        <FormColumn>
          <FormSection
            title="Credit, tax and trading"
            help={[
              ...(canSetCredit ? [] : [HELP_CREDIT]),
              ...HELP.trading,
              ...(canSetHouse ? [HELP_HOUSE] : []),
            ]}
          >
            <div className={THIRDS}>
              <form.AppField
                name="creditStatus"
                listeners={{
                  onChange: ({ value }) =>
                    form.setFieldValue(
                      "prepayOrders",
                      value === "pro_forma" && opened.creditStatus !== "pro_forma"
                        ? (opened.prepayOrders ?? prepayDefault)
                        : opened.prepayOrders,
                    ),
                }}
              >
                {(f) => (
                  <f.SelectField
                    label="Credit status"
                    disabled={!canSetCredit}
                    options={creditStatuses.map((s) => ({
                      value: s,
                      label: creditStatusMeta[s].label,
                    }))}
                  />
                )}
              </form.AppField>
              <form.AppField name="creditLimit">
                {(f) => (
                  <f.NumberField label="Credit limit" min={0} step="100" disabled={!canSetCredit} />
                )}
              </form.AppField>
              <form.AppField name="paymentTerms">
                {(f) => (
                  <f.TextField
                    label="Payment terms"
                    placeholder="30 days net"
                    disabled={!canSetCredit}
                    description={termsHint(f.state.value)}
                  />
                )}
              </form.AppField>
            </div>
            <AskStaff
              kind="customerTerms"
              recordKey={customer.code}
              says="Changing credit status, limit or terms"
            />
            <form.Subscribe selector={(state) => state.values.creditStatus}>
              {(status) =>
                status === "pro_forma" && (
                  <form.AppField name="prepayOrders">
                    {(f) => (
                      <f.NumberField
                        label="First orders paid for before shipping"
                        min={1}
                        max={99}
                        step="1"
                        placeholder="Every order"
                        disabled={!canSetCredit}
                        description="How many of its first orders can't ship until a payment is recorded on them. Leave it empty for every order."
                      />
                    )}
                  </form.AppField>
                )
              }
            </form.Subscribe>
            <div className={PAIRS}>
              <form.AppField name="taxCode">
                {(f) => (
                  <form.Subscribe
                    selector={({ values }) =>
                      suggestTax({ region: values.region, country: values.country })
                    }
                  >
                    {(suggestion) => (
                      <f.SelectField
                        label="Tax code"
                        none={f.state.value === "" ? "Not set" : undefined}
                        options={taxCodes.options}
                        description={
                          taxCodes.loaded && taxCodes.options.length === 0
                            ? "No tax codes are set up yet: add them under Setup > Codes."
                            : (taxSuggestionHint(suggestion, f.state.value) ??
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
                  <form.Subscribe selector={(s) => s.values.country}>
                    {(country) => (
                      <f.SelectField
                        label="Currency"
                        options={currencies}
                        description={
                          f.state.value === customer.currencyCode
                            ? usCurrencyHint(country, f.state.value)
                            : "New orders take the new currency; orders already entered keep theirs."
                        }
                      />
                    )}
                  </form.Subscribe>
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
          </FormSection>
          <FormSection title="Sales" help={HELP.sales}>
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
          </FormSection>
        </FormColumn>
        <FormColumn className="md:col-span-2 md:grid-cols-2 xl:col-span-1 xl:grid-cols-1">
          <FormSection title="Delivery" help={HELP.delivery}>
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
            <div className={PAIRS}>
              <form.AppField name="carrierName">
                {(f) => <f.TextField label="Usual carrier" maxLength={200} />}
              </form.AppField>
              <form.AppField name="freightClass">
                {(f) => <f.TextField label="Freight class" maxLength={50} />}
              </form.AppField>
            </div>
            <form.AppField name="freightBillTo">
              {(f) => (
                <f.TextareaField
                  label="Bill freight to"
                  placeholder="Third party's name, address and account number"
                />
              )}
            </form.AppField>
            <form.AppField name="emailProofOfDelivery">
              {(f) => <f.CheckboxField label="Email proof of delivery" />}
            </form.AppField>
            <form.AppField name="signedBolRequired">
              {(f) => <f.CheckboxField label="Signed BOL required to invoice" />}
            </form.AppField>
            <form.AppField name="notifyBeforeShipping">
              {(f) => <f.CheckboxField label="Notify before shipping" />}
            </form.AppField>
            <form.AppField name="invoiceBeforeShipping">
              {(f) => <f.CheckboxField label="Invoice before shipping" />}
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
          </FormSection>
          <FormSection title="Instructions and notes" help={HELP.notes}>
            <form.AppField name="deliveryInstructions">
              {(f) => (
                <f.TextareaField
                  label="Standing instructions"
                  placeholder={STANDING_INSTRUCTIONS_PLACEHOLDER}
                />
              )}
            </form.AppField>
            <form.AppField name="driverNote">
              {(f) => <f.TextareaField label="Driver only" placeholder={DRIVER_NOTE_PLACEHOLDER} />}
            </form.AppField>
            <form.AppField name="notes">
              {(f) => <f.TextareaField label="Account notes" />}
            </form.AppField>
          </FormSection>
        </FormColumn>
      </WideFormBody>
      <WideFormFooter
        error={
          shared.notice || formError ? (
            <>
              {shared.notice}
              <Refusal message={formError} plain />
            </>
          ) : null
        }
      >
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </WideFormFooter>
    </form>
  );
}
