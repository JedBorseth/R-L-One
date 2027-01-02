import { useAtomValue } from "@effect/atom-react";
import {
  type CreditStatus,
  type Customer,
  MAX_NAME,
  regionToSave,
  UpdateCustomerInput,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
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
import { submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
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
import { useSave } from "@/lib/use-save";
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
import { quotesKey } from "@/rpc/quotes";
import {
  countriesWith,
  NO_CODE,
  namedOptions,
  taxSuggestionHint,
  usCurrencyHint,
  useAccountCodeOptions,
  useCurrencyOptions,
  useDeliveryCodeOptions,
  useListed,
  useTaxCodeOptions,
  useTaxSuggestion,
} from "./code-choices";
import {
  creditStatuses,
  creditStatusOptions,
  pipelineStageOptions,
  sayCustomerError,
} from "./customer-meta";
import {
  RestrictionTicks,
  restrictionLabels,
  restrictions,
  restrictionTicks,
} from "./delivery-address-dialog";
import { followUpsToMove, MoveFollowUps } from "./move-follow-ups";
import { openButton } from "./record-dialogs";
import {
  AddressText,
  boxesFor,
  CodeChoice,
  choicesOf,
  countryCheck,
  linesOf,
  OptionalEmail,
  picked,
  RegionBox,
  upperCase,
  valuesFrom,
} from "./record-form";
import {
  DRIVER_NOTE_HINT,
  DRIVER_NOTE_PLACEHOLDER,
  STANDING_INSTRUCTIONS_HINT,
  STANDING_INSTRUCTIONS_PLACEHOLDER,
} from "./standing-instructions";

/** What the form checks before it calls `updateCustomer` (the server checks again). */
const EditCustomerForm = Schema.Struct({
  name: Schema.String.check(
    Schema.makeFilter((s: string) => s.trim() !== "", { message: "Enter a name" }),
    Schema.isMaxLength(MAX_NAME, { message: `At most ${MAX_NAME} characters` }),
  ),
  address: AddressText,
  city: Schema.String,
  region: Schema.String,
  country: Schema.String,
  postcode: Schema.String,
  phone: Schema.String,
  fax: Schema.String,
  email: OptionalEmail,
  repCode: CodeChoice,
  status: Schema.Literals(["active", "inactive"]),
  altCode: Schema.String,
  classificationCode: CodeChoice,
  areaCode: CodeChoice,
  marketCode: CodeChoice,
  sectorCode: CodeChoice,
  enquirySourceCode: CodeChoice,
  noFurtherContact: Schema.Boolean,
  lapsedReasonCode: CodeChoice,
  pipelineStage: CodeChoice,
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
  deliveryCode: CodeChoice,
  houseAccount: Schema.Boolean,
  itemPrefix: Schema.String.check(
    Schema.isPattern(/^([A-Za-z]{2,5})?$/, { message: "Two to five letters, like CPP" }),
    Schema.makeFilter((s: string) => s.toUpperCase() !== "XXX", {
      message: "XXX is kept for quotes with no customer",
    }),
  ),
  delivery: DeliveryTermsDraftSchema,
  zoneCode: CodeChoice,
  ...RestrictionTicks,
  location: LocationText,
  deliveryInstructions: Schema.String,
  driverNote: Schema.String,
  notes: Schema.String,
});

type EditCustomerForm = typeof EditCustomerForm.Type;
const { Text, Area, Select, Tick, Amount, Box } = boxesFor<EditCustomerForm>();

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

const decodeInput = Schema.decodeUnknownSync(UpdateCustomerInput);

/**
 * "Edit" on a customer's record: the whole account at once, its groups side by side in three
 * columns (two on a tablet, one on a phone). In compact view it fits a laptop's screen.
 */
export function EditCustomerDialog({ customer }: { readonly customer: Customer }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{openButton(PencilIcon, "Edit")}</DialogTrigger>
      <WideFormContent>
        <WideFormHeader title={`Edit ${customer.name}`}>
          Account <span className="font-mono">{customer.code}</span>
        </WideFormHeader>
        {open && <EditCustomerFields customer={customer} onDone={() => setOpen(false)} />}
      </WideFormContent>
    </Dialog>
  );
}

/** An account with where it stands in sales, which is a record of its own within it. */
const withSales = (customer: Customer) => ({ ...customer, ...customer.sales });
type Account = ReturnType<typeof withSales>;

/** The account as the form holds it. */
const valuesOf = (account: Account): EditCustomerForm =>
  valuesFrom(EditCustomerForm, account, {
    address: account.addressLines.join("\n"),
    status: account.inactive ? "inactive" : "active",
    prepayOrders: account.prepayOrders ?? undefined,
    delivery: draftOf(account),
    ...restrictionTicks(account.deliveryRestrictions),
    location: locationText(account.location),
  });

/** What a query has answered, for who may ask it; null until then, and for anyone else. */
const useIf = <A, E>(allowed: boolean, query: () => Atom.Atom<AsyncResult.AsyncResult<A, E>>) =>
  AsyncResult.getOrElse(useAtomValue(queryIf(allowed, query)), () => null);

function EditCustomerFields({
  customer,
  onDone,
}: {
  readonly customer: Customer;
  readonly onDone: () => void;
}) {
  const reps = useListed(repCodesAtom);
  const { can, canCall } = useAccess();
  /** Which account is the house account changes how its items sell: setup only. */
  const canSetHouse = can("setup.edit");
  /** Credit status, credit limit and payment terms are accounting's to set. */
  const canSetCredit = can("credit.edit");
  const suggestion = useIf(canCall("suggestItemPrefix"), () =>
    itemPrefixSuggestionAtom(customer.code),
  );
  const taxCodes = useTaxCodeOptions(customer.taxCode);
  const suggestTax = useTaxSuggestion(taxCodes.options);
  const currencies = useCurrencyOptions(customer.currencyCode);
  const deliveryCodes = useDeliveryCodeOptions(customer.deliveryCode);
  /** Shown where the table has codes to choose from, or the account carries one. */
  const salesCodes = [
    [
      "lapsedReasonCode",
      "Lapsed reason",
      useAccountCodeOptions("lapsed_reason", customer.sales.lapsedReasonCode, "Not lapsed"),
    ],
    [
      "classificationCode",
      "Classification",
      useAccountCodeOptions("classification", customer.classificationCode, "No classification"),
    ],
    ["areaCode", "Area", useAccountCodeOptions("area", customer.areaCode, "No area")],
    ["marketCode", "Market", useAccountCodeOptions("market", customer.marketCode, "No market")],
    ["sectorCode", "Sector", useAccountCodeOptions("sector", customer.sectorCode, "No sector")],
    [
      "enquirySourceCode",
      "Enquiry source",
      useAccountCodeOptions("enquiry_source", customer.enquirySourceCode, "No enquiry source"),
    ],
  ] as const;
  const zones = useAccountCodeOptions("zone", customer.zoneCode, "No zone");
  /** The first orders an account put on pro forma prepays; undefined until the setting is read. */
  const prepayDefault = useIf(
    canCall("getCompanySettings"),
    () => companySettingsAtom,
  )?.prepayOrdersDefault;
  const tasks = useIf(canCall("pageCrmTasks"), () => customerTasksAtom(customer.code));
  const staff = useIf(canCall("listStaffDirectory"), () => staffDirectoryAtom);
  const [moveFollowUps, setMoveFollowUps] = useState(true);
  const record = useMemo(() => withSales(customer), [customer]);
  const [opened] = useState(() => valuesOf(record));
  const fieldsOf = (value: EditCustomerForm) => {
    const { address, status, delivery, ...rest } = Struct.omit(value, restrictions);
    const { taxCode, houseAccount, creditStatus, prepayOrders, creditLimit, paymentTerms, ...set } =
      rest;
    return {
      ...picked(set),
      addressLines: linesOf(address),
      region: regionToSave(value.region, value.country),
      postcode: value.postcode.trim().toUpperCase(),
      inactive: status === "inactive",
      ...(canSetCredit && {
        creditStatus,
        prepayOrders: prepayOrders ?? null,
        creditLimit: creditLimit ?? 0,
        paymentTerms: paymentTerms.trim(),
      }),
      // Not set stays not set: the form never clears a tax code.
      ...(taxCode && { taxCode }),
      ...(canSetHouse && { houseAccount }),
      itemPrefix: value.itemPrefix.trim().toUpperCase() || null,
      ...termsOf(delivery),
      deliveryRestrictions: restrictions.filter((r) => value[r]),
      location: locationOf(value.location),
    };
  };

  const form = useAppForm({
    defaultValues: opened,
    validators: { onChange: Schema.toStandardSchemaV1(EditCustomerForm) },
    onSubmit: async ({ value }) => {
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
      const move = differs("repCode") && handsOver;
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
        ...(move && { moveFollowUps: true }),
      });
      if (!(await save.run(payload))) return shared.refused();
      toast.success("Customer saved");
      onDone();
    },
  });
  const values = useStore(form.store, (s) => s.values);
  /** The open follow-ups that would go to the rep chosen. */
  const moving = followUpsToMove({
    tasks: tasks ?? [],
    staff: staff ?? [],
    oldRep: customer.repCode,
    newRep: values.repCode === NO_CODE ? null : values.repCode,
  });
  const handsOver = moveFollowUps && moving.to !== null && moving.count > 0;
  const keys = customerKeys(customer.code);
  const save = useSave(
    updateCustomerMutation,
    [keys.record, customersListKey, ...(handsOver ? [keys.tasks, crmTasksKey, quotesKey] : [])],
    sayCustomerError,
  );
  const shared = useSharedForm(form, {
    record,
    valuesOf: (from: Account | undefined) => valuesOf(from ?? record),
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
    <form noValidate onSubmit={submits(() => form.handleSubmit())} className={WIDE_FORM}>
      <form.AppForm>
        <WideFormBody>
          <FormColumn>
            <FormSection title="Account and contact" help={HELP.account}>
              <div className={THIRDS}>
                <div className="col-span-2">
                  <Text name="name" label="Name" autoFocus />
                </div>
                <Select
                  name="status"
                  label="Status"
                  options={choicesOf({ active: "Active", inactive: "Inactive" })}
                />
              </div>
              <div className={PAIRS}>
                <Select
                  name="repCode"
                  label="Rep"
                  options={[
                    { value: NO_CODE, label: "No rep" },
                    ...namedOptions(reps, customer.repCode),
                  ]}
                />
                <div className="order-last col-span-full empty:hidden">
                  <MoveFollowUps {...moving} checked={moveFollowUps} onChange={setMoveFollowUps} />
                </div>
                <Text name="altCode" label="Alternate code" />
                <Text
                  name="itemPrefix"
                  label="Item letters (2 to 5)"
                  maxLength={5}
                  autoCapitalize="characters"
                  placeholder={suggestion ? `e.g. ${suggestion}` : "e.g. CPP"}
                  transform={upperCase}
                />
                <Text name="phone" label="Phone" type="tel" />
                <Text name="fax" label="Fax" type="tel" />
                <Text name="email" label="Email" type="email" />
              </div>
            </FormSection>
            <FormSection title="Billing address" help={HELP.address}>
              <Area name="address" label="Street address" placeholder="One line per row, up to 4" />
              <div className={THIRDS}>
                <Text name="city" label="City" />
                <RegionBox />
                <Text name="postcode" label="Postcode" transform={upperCase} />
                <Select
                  name="country"
                  validators={countryCheck()}
                  label="Country"
                  options={countriesWith(customer.country)}
                />
                <div className="col-span-2">
                  <Box name="location">
                    <LocationField label="Billing address on the map" />
                  </Box>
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
                <Select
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
                  label="Credit status"
                  disabled={!canSetCredit}
                  options={creditStatusOptions}
                />
                <Amount
                  name="creditLimit"
                  label="Credit limit"
                  min={0}
                  step="100"
                  disabled={!canSetCredit}
                />
                <Text
                  name="paymentTerms"
                  label="Payment terms"
                  placeholder="30 days net"
                  disabled={!canSetCredit}
                  hint={termsHint}
                />
              </div>
              <AskStaff
                kind="customerTerms"
                recordKey={customer.code}
                says="Changing credit status, limit or terms"
              />
              {values.creditStatus === "pro_forma" && (
                <Amount
                  name="prepayOrders"
                  label="First orders paid for before shipping"
                  min={1}
                  max={99}
                  step="1"
                  placeholder="Every order"
                  disabled={!canSetCredit}
                  description="How many of its first orders can't ship until a payment is recorded on them. Leave it empty for every order."
                />
              )}
              <div className={PAIRS}>
                <Select
                  name="taxCode"
                  label="Tax code"
                  none={values.taxCode === "" ? "Not set" : undefined}
                  options={taxCodes.options}
                  hint={(taxCode) =>
                    taxCodes.loaded && taxCodes.options.length === 0
                      ? "No tax codes are set up yet: add them under Setup > Codes."
                      : (taxSuggestionHint(suggestTax(values), taxCode) ??
                        (taxCode === ""
                          ? "Invoices can't be issued until it is set. Pick a zero-rated code for an exempt customer."
                          : undefined))
                  }
                />
                <Select
                  name="currencyCode"
                  label="Currency"
                  options={currencies}
                  hint={(currencyCode) =>
                    currencyCode === customer.currencyCode
                      ? usCurrencyHint(values.country, currencyCode)
                      : "New orders take the new currency; orders already entered keep theirs."
                  }
                />
                <Text name="taxNumber" label="Tax number" />
                <Select
                  name="homeOrExport"
                  label="Home or export"
                  options={choicesOf({ home: "Home", export: "Export" })}
                />
              </div>
              <div className={PAIRS}>
                <Tick name="cashAccount" label="Cash account" />
                <Tick name="poRequired" label="PO number required" />
                <Tick name="emailInvoices" label="Email invoices" />
                <Tick name="applyDeliveryCharge" label="Apply delivery charge" />
                {canSetHouse && <Tick name="houseAccount" label="House account" />}
              </div>
            </FormSection>
            <FormSection title="Sales" help={HELP.sales}>
              <div className={THIRDS}>
                <Select
                  name="pipelineStage"
                  label="Stage"
                  options={[{ value: NO_CODE, label: "None" }, ...pipelineStageOptions]}
                />
                {salesCodes.map(
                  ([name, label, { offered, options }]) =>
                    offered && <Select key={name} name={name} label={label} options={options} />,
                )}
                <div className="col-span-2 self-end">
                  <Tick name="noFurtherContact" label="No further contact" className="pb-1.5" />
                </div>
              </div>
            </FormSection>
          </FormColumn>
          <FormColumn className="md:col-span-2 md:grid-cols-2 xl:col-span-1 xl:grid-cols-1">
            <FormSection title="Delivery" help={HELP.delivery}>
              <Box name="delivery">
                <DeliveryTermsField dense />
              </Box>
              <div className={PAIRS}>
                <Select
                  name="deliveryCode"
                  label="Delivery code"
                  options={[{ value: NO_CODE, label: "None" }, ...deliveryCodes]}
                />
                {zones.offered && <Select name="zoneCode" label="Zone" options={zones.options} />}
              </div>
              <div className={PAIRS}>
                <Text name="carrierName" label="Usual carrier" maxLength={200} />
                <Text name="freightClass" label="Freight class" maxLength={50} />
              </div>
              <Area
                name="freightBillTo"
                label="Bill freight to"
                placeholder="Third party's name, address and account number"
              />
              <Tick name="emailProofOfDelivery" label="Email proof of delivery" />
              <Tick name="signedBolRequired" label="Signed BOL required to invoice" />
              <Tick name="notifyBeforeShipping" label="Notify before shipping" />
              <Tick name="invoiceBeforeShipping" label="Invoice before shipping" />
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium">Delivery restrictions</legend>
                <div className={THIRDS}>
                  {restrictions.map((r) => (
                    <Tick key={r} name={r} label={restrictionLabels[r]} />
                  ))}
                </div>
              </fieldset>
            </FormSection>
            <FormSection title="Instructions and notes" help={HELP.notes}>
              <Area
                name="deliveryInstructions"
                label="Standing instructions"
                placeholder={STANDING_INSTRUCTIONS_PLACEHOLDER}
              />
              <Area name="driverNote" label="Driver only" placeholder={DRIVER_NOTE_PLACEHOLDER} />
              <Area name="notes" label="Account notes" />
            </FormSection>
          </FormColumn>
        </WideFormBody>
        <WideFormFooter
          error={
            (shared.notice || save.error) && (
              <>
                {shared.notice}
                <Refusal message={save.error} plain />
              </>
            )
          }
        >
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>Save</form.SubmitButton>
        </WideFormFooter>
      </form.AppForm>
    </form>
  );
}
