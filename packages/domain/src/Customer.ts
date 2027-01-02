import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AddressLines,
  AddressPlace,
  AddressPlaceInput,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  ListPage,
  ListSort,
  NewName,
  NonNegative,
  NotFound,
  Opened,
  PageRequest,
  Paging,
  PositiveInt,
  RowId,
  StaffEmail,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import {
  CarrierDefaults,
  CarrierDefaultsInput,
  DeliveryTerms,
  DeliveryTermsInput,
  ShippingRules,
  ShippingRulesInput,
} from "./Delivery.ts";
import { GeoPoint } from "./Geo.ts";
import { ItemNo, ItemPrefix, ItemPrefixTaken } from "./ItemNumber.ts";
import {
  crmTaskStatuses,
  customerMergeRecords,
  customerSorts,
  pipelineStages,
} from "./literals.ts";
import { taxProblems } from "./Province.ts";
import { SpecStatus } from "./Spec.ts";

/** Account code, e.g. "ACME01". Upper-case letters and digits, 1–10 chars. */
export const CustomerCode = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/)),
  Schema.brand("CustomerCode"),
);
export type CustomerCode = typeof CustomerCode.Type;

/** A live customer account, or a prospect not yet trading. */
export const CustomerAccountType = Schema.Literals(["customer", "prospect"]);
export type CustomerAccountType = typeof CustomerAccountType.Type;

/** Where a prospect stands in the sales pipeline (`pipelineStages`); null when it has none. */
export const PipelineStage = Schema.Literals(pipelineStages);
export type PipelineStage = typeof PipelineStage.Type;

/** Credit statuses (imported codes 0, 1, 2, 5, 8, 9). `on_stop` refuses orders and despatch. */
export const CreditStatus = Schema.Literals([
  "clear",
  "refer",
  "limit_exceeded",
  "pro_forma",
  "new_or_closed",
  "on_stop",
]);
export type CreditStatus = typeof CreditStatus.Type;

/** Delivery restriction flags of an account or delivery address. */
export const DeliveryRestriction = Schema.Literals([
  "trailer_40ft",
  "short_vehicle",
  "tail_lift",
  "pallet_truck",
  "booking_24h",
]);
export type DeliveryRestriction = typeof DeliveryRestriction.Type;

const DeliveryRestrictions = Schema.Array(DeliveryRestriction);

/**
 * How many of a pro forma customer's first orders are paid for before they ship (cancelled ones
 * don't count; docs/sales.md, "Prepayment"). A BOL is refused until a payment is recorded on the
 * order.
 */
export const PrepayOrders = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }));

/** Whether the account trades at home or for export (OrderlineBOX `homeexp`). */
export const HomeOrExport = Schema.Literals(["home", "export"]);
export type HomeOrExport = typeof HomeOrExport.Type;

/**
 * The paperwork recorded before a prospect becomes a customer at its first purchase order
 * (go-live questionnaire S3): the new customer form and the credit application.
 */
export const OnboardingCheck = Schema.Literals(["new_customer_form", "credit_application"]);
export type OnboardingCheck = typeof OnboardingCheck.Type;

/** One received document: when it came in and who recorded it. */
export const OnboardingReceipt = Schema.Struct({
  receivedOn: IsoDate,
  /** Name of the member of staff who recorded it (null if their account is gone). */
  recordedBy: Schema.NullOr(Schema.String),
});

/** Where the account stands on the checks before conversion, and how it was converted. */
export const CustomerOnboarding = Schema.Struct({
  newCustomerForm: Schema.NullOr(OnboardingReceipt),
  creditApplication: Schema.NullOr(OnboardingReceipt),
  /** When a prospect was converted to this customer account; null if never a prospect. */
  convertedAt: Schema.NullOr(Schema.Date),
  convertedBy: Schema.NullOr(Schema.String),
  /** Staff converted it with a check still missing. */
  convertedWithoutChecks: Schema.Boolean,
});

/**
 * Where the account stands with sales. The dates are worked out from the contact log,
 * specs and orders rather than stored on the account (docs/departures.md,
 * "Contact log"). Follow-ups are CRM tasks.
 */
export const CustomerSalesStatus = Schema.Struct({
  /** Latest logged contact (`logCustomerActivity`). */
  lastContactOn: Schema.NullOr(IsoDate),
  /**
   * The date of the newest quote written for the account. Not an import nobody has checked, nor an
   * old item's rebuild that was never sent.
   */
  lastQuoteOn: Schema.NullOr(IsoDate),
  /** Latest sales order date. */
  lastOrderOn: Schema.NullOr(IsoDate),
  noFurtherContact: Schema.Boolean,
  lapsedReasonCode: Schema.NullOr(Code),
  /** Sum of the potential value a year of the account's current (not archived) specs. */
  potentialValue: Schema.Number,
});

/** A row of `listCustomers`. */
export class CustomerSummary extends Schema.Class<CustomerSummary>("CustomerSummary")({
  code: CustomerCode,
  name: Schema.String,
  accountType: CustomerAccountType,
  pipelineStage: Schema.NullOr(PipelineStage),
  addressLines: AddressLines(4),
  ...AddressPlace,
  postcode: Schema.String,
  phone: Schema.String,
  repCode: Schema.NullOr(Code),
  creditStatus: CreditStatus,
  /** The codes the account is analysed by (Setup > Codes). */
  areaCode: Schema.NullOr(Code),
  classificationCode: Schema.NullOr(Code),
  marketCode: Schema.NullOr(Code),
  sectorCode: Schema.NullOr(Code),
  cashAccount: Schema.Boolean,
  taxCode: Schema.NullOr(Code),
  /**
   * What is wrong with its tax code where it is billed (`taxProblems`); null when nothing is, and
   * for a prospect, which nothing is invoiced to.
   */
  taxProblem: Schema.NullOr(Schema.Literals(taxProblems)),
  /** Its exemption or registration number; "" when none is on file. */
  taxNumber: Schema.String,
  currencyCode: Code,
  paymentTerms: Schema.String,
  creditLimit: Schema.Number,
  /** The house account (`Customer.houseAccount`). */
  houseAccount: Schema.Boolean,
  inactive: Schema.Boolean,
  /** The latest entry in its contact log; null when nobody has logged one. */
  lastContactOn: Schema.NullOr(IsoDate),
  /** When its earliest open CRM task is due; null with none. */
  nextFollowUpOn: Schema.NullOr(IsoDate),
  createdAt: Schema.Date,
}) {}

/** A full customer (or prospect) account. */
export class Customer extends Schema.Class<Customer>("Customer")({
  code: CustomerCode,
  name: Schema.String,
  accountType: CustomerAccountType,
  /** Where it stands in the sales pipeline; cleared when a prospect becomes a customer. */
  pipelineStage: Schema.NullOr(PipelineStage),
  addressLines: AddressLines(4),
  ...AddressPlace,
  postcode: Schema.String,
  phone: Schema.String,
  fax: Schema.String,
  email: Schema.String,
  repCode: Schema.NullOr(Code),
  areaCode: Schema.NullOr(Code),
  classificationCode: Schema.NullOr(Code),
  marketCode: Schema.NullOr(Code),
  sectorCode: Schema.NullOr(Code),
  enquirySourceCode: Schema.NullOr(Code),
  deliveryCode: Schema.NullOr(Code),
  zoneCode: Schema.NullOr(Code),
  /**
   * Tax code for its invoices (a delivery address can override it). An invoice line with no
   * tax code cannot be issued: an exempt customer is given a zero-rated code instead.
   */
  taxCode: Schema.NullOr(Code),
  currencyCode: Code,
  deliveryInstructions: Schema.String,
  deliveryRestrictions: DeliveryRestrictions,
  /** How its goods usually go, copied onto each despatch (docs/transport.md). */
  ...DeliveryTerms.fields,
  /** What its carrier BOLs start with. */
  ...CarrierDefaults.fields,
  /** What has to happen before its goods leave, and what the driver should know. */
  ...ShippingRules.fields,
  /**
   * Email the customer the signed proof of delivery when our driver confirms an all-good
   * delivery in driver mode (docs/transport.md, "Emailing the proof of delivery"). Off by
   * default: only customers switched on are ever emailed one.
   */
  emailProofOfDelivery: Schema.Boolean,
  /**
   * It wants the signed BOL with each invoice: a shipment's invoice can't be issued until the
   * BOL has its proof of delivery (docs/departures.md, "An invoice can wait for the signed BOL").
   */
  signedBolRequired: Schema.Boolean,
  /** Where the account's own address is on the map; null until set. */
  location: Schema.NullOr(GeoPoint),
  creditLimit: Schema.Number,
  creditStatus: CreditStatus,
  taxNumber: Schema.String,
  emailInvoices: Schema.Boolean,
  paymentTerms: Schema.String,
  altCode: Schema.String,
  /** Home or export (stored only; go-live questionnaire S7). */
  homeOrExport: HomeOrExport,
  /** Pays as it goes rather than on account (stored only; S7). */
  cashAccount: Schema.Boolean,
  /** A delivery charge applies to its orders (stored only; how it is charged is open, D3). */
  applyDeliveryCharge: Schema.Boolean,
  /** Every order needs the customer's PO number: order entry warns when it is left empty. */
  poRequired: Schema.Boolean,
  /** With credit status `pro_forma`, how many of its first orders it prepays; null is every one. */
  prepayOrders: Schema.NullOr(PrepayOrders),
  /** The next order it places is one to pay for before it ships: order entry warns. */
  prepaysNextOrder: Schema.Boolean,
  /**
   * The letters this customer's item and quote numbers start with (CPP1001). Null until staff
   * set them or its first quote or item picks some (docs/departures.md, "Item
   * numbers").
   */
  itemPrefix: Schema.NullOr(ItemPrefix),
  /**
   * The house account: it owns RL's own generic items (OrderlineBOX's STOCK customer), which
   * any customer can order and whose finished stock is Finish stock. At most one account is
   * the house account; nobody orders as it.
   */
  houseAccount: Schema.Boolean,
  notes: Schema.String,
  inactive: Schema.Boolean,
  /** The account that took this duplicate's records (`mergeCustomers`); null when it wasn't. */
  mergedInto: Schema.NullOr(CustomerCode),
  /** The duplicates merged into this account, by code. */
  mergedFrom: Schema.Array(CustomerCode),
  sales: CustomerSalesStatus,
  onboarding: CustomerOnboarding,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
}) {}

export class CustomerNotFound extends Schema.TaggedError<CustomerNotFound>()("CustomerNotFound", {
  code: CustomerCode,
}) {}

/**
 * Converting a prospect with a check not yet recorded. Retry with `overrideMissingChecks`
 * to convert anyway; the account then shows it was converted without them.
 */
export class ProspectChecksMissing extends Schema.TaggedError<ProspectChecksMissing>()(
  "ProspectChecksMissing",
  { code: CustomerCode, missing: Schema.Array(OnboardingCheck) },
) {}

export class CustomerCodeTaken extends Schema.TaggedError<CustomerCodeTaken>()(
  "CustomerCodeTaken",
  { code: CustomerCode },
) {}

/** Account fields shared by create and update. All optional; `null` clears a code. */
const CustomerFields = {
  addressLines: Schema.optionalKey(AddressLines(4)),
  ...AddressPlaceInput,
  postcode: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  fax: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  repCode: Schema.optionalKey(Schema.NullOr(Code)),
  areaCode: Schema.optionalKey(Schema.NullOr(Code)),
  classificationCode: Schema.optionalKey(Schema.NullOr(Code)),
  marketCode: Schema.optionalKey(Schema.NullOr(Code)),
  sectorCode: Schema.optionalKey(Schema.NullOr(Code)),
  enquirySourceCode: Schema.optionalKey(Schema.NullOr(Code)),
  deliveryCode: Schema.optionalKey(Schema.NullOr(Code)),
  zoneCode: Schema.optionalKey(Schema.NullOr(Code)),
  taxCode: Schema.optionalKey(Schema.NullOr(Code)),
  currencyCode: Schema.optionalKey(Code),
  deliveryInstructions: Schema.optionalKey(Schema.String),
  deliveryRestrictions: Schema.optionalKey(DeliveryRestrictions),
  ...DeliveryTermsInput,
  ...CarrierDefaultsInput,
  ...ShippingRulesInput,
  emailProofOfDelivery: Schema.optionalKey(Schema.Boolean),
  signedBolRequired: Schema.optionalKey(Schema.Boolean),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
  creditLimit: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  creditStatus: Schema.optionalKey(CreditStatus),
  taxNumber: Schema.optionalKey(Schema.String),
  emailInvoices: Schema.optionalKey(Schema.Boolean),
  paymentTerms: Schema.optionalKey(Schema.String),
  altCode: Schema.optionalKey(Schema.String),
  homeOrExport: Schema.optionalKey(HomeOrExport),
  cashAccount: Schema.optionalKey(Schema.Boolean),
  applyDeliveryCharge: Schema.optionalKey(Schema.Boolean),
  poRequired: Schema.optionalKey(Schema.Boolean),
  /**
   * Null is every order. Left out as the account goes on `pro_forma`, it keeps its number, or
   * takes `CompanySettings.prepayOrdersDefault`.
   */
  prepayOrders: Schema.optionalKey(Schema.NullOr(PrepayOrders)),
  /**
   * Two to five letters A-Z, not XXX, that no other customer uses (`ValidationFailed`,
   * `ItemPrefixTaken`); lower case is accepted. `null` or "" clears them. The customer's draft
   * quotes take the new letters at once; its items and its other quotes keep theirs.
   */
  itemPrefix: Schema.optionalKey(Schema.NullOr(Schema.String)),
  notes: Schema.optionalKey(Schema.String),
  inactive: Schema.optionalKey(Schema.Boolean),
  noFurtherContact: Schema.optionalKey(Schema.Boolean),
  lapsedReasonCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** `null` takes the account out of the pipeline. */
  pipelineStage: Schema.optionalKey(Schema.NullOr(PipelineStage)),
};

/**
 * Where a new account's goods go when that is not its own (billing) address. It becomes the
 * account's default delivery address (#1), the ship-to new orders, quotes and freight use.
 */
export const NewShipToAddress = Schema.Struct({
  /** The site or consignee; a blind BOL shows only this name and the address. */
  name: NewName,
  addressLines: Schema.optionalKey(AddressLines(4)),
  ...AddressPlaceInput,
  postcode: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  contactName: Schema.optionalKey(Schema.String),
  contactEmail: Schema.optionalKey(Schema.String),
});
export type NewShipToAddress = typeof NewShipToAddress.Type;

/**
 * Who buys for a new account. They become its first contact, job title "Buyer"; the last word
 * of the name is the surname.
 */
export const NewBuyer = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/\S/, { message: "Enter the buyer's name" })),
  email: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
});
export type NewBuyer = typeof NewBuyer.Type;

export const CreateCustomerInput = Schema.Struct({
  code: CustomerCode,
  name: NewName,
  /** Defaults to `customer`. */
  accountType: Schema.optionalKey(CustomerAccountType),
  ...CustomerFields,
  /**
   * Ship somewhere other than the account's own (billing) address: created in the same step
   * as its default delivery address. Omit when goods go to the billing address.
   */
  shipTo: Schema.optionalKey(NewShipToAddress),
  /** The account's buyer, saved as its first contact in the same step. */
  buyer: Schema.optionalKey(NewBuyer),
});
export type CreateCustomerInput = typeof CreateCustomerInput.Type;

export const UpdateCustomerInput = Schema.Struct({
  code: CustomerCode,
  name: Schema.optionalKey(NewName),
  ...CustomerFields,
  /**
   * Make the account the house account, or stop it being one. Needs `setup.edit`
   * (`Forbidden`). Refused (`ValidationFailed`) while another account is the house account.
   */
  houseAccount: Schema.optionalKey(Schema.Boolean),
  /**
   * With a new `repCode`: also give that rep the account's open follow-ups, in the same step.
   * They are its quotes' follow-ups, and any other open task the old rep holds. Refused
   * (`ValidationFailed`) when no member of staff is the new rep (Setup › Users and roles).
   */
  moveFollowUps: Schema.optionalKey(Schema.Boolean),
  ...Opened,
});
export type UpdateCustomerInput = typeof UpdateCustomerInput.Type;

/** Change an account's code everywhere it is used. The new code must be free. */
export const RenameCustomerInput = Schema.Struct({
  code: CustomerCode,
  newCode: CustomerCode,
});
export type RenameCustomerInput = typeof RenameCustomerInput.Type;

/** Merge a duplicate account (`code`) into the one that stays (`intoCode`). */
export const MergeCustomersInput = Schema.Struct({ code: CustomerCode, intoCode: CustomerCode });
export type MergeCustomersInput = typeof MergeCustomersInput.Type;

/** What a merge would move, to check before it is done. */
export class CustomerMergePreview extends Schema.Class<CustomerMergePreview>(
  "CustomerMergePreview",
)({
  intoName: Schema.String,
  /** How many of each kind of record move; kinds with none are left out. */
  moves: Schema.Array(
    Schema.Struct({ what: Schema.Literals(customerMergeRecords), count: Schema.Int }),
  ),
  /** Live prices that stay behind, because the surviving account prices the item itself. */
  pricesKept: Schema.Int,
  /** Why it can't be merged; empty when it can. */
  refusals: Schema.Array(Schema.String),
}) {}

/**
 * Turn a prospect into a customer account, usually when its first purchase order arrives.
 * Everything on the prospect (flags, contacts, specs, quotes) carries over.
 */
export const ConvertProspectInput = Schema.Struct({
  code: CustomerCode,
  /** Give the customer account a new code in the same step; it must be free. */
  newCode: Schema.optionalKey(CustomerCode),
  /** Convert even though the new customer form or credit application is not recorded. */
  overrideMissingChecks: Schema.optionalKey(Schema.Boolean),
  /** Set the account's tax code in the same step (an active `tax_code`). */
  taxCode: Schema.optionalKey(Code),
  /** Set the account's currency in the same step (an active `currency`). */
  currencyCode: Schema.optionalKey(Code),
});
export type ConvertProspectInput = typeof ConvertProspectInput.Type;

/** Record (or, with `receivedOn: null`, clear) one of the checks before conversion. */
export const RecordOnboardingCheckInput = Schema.Struct({
  code: CustomerCode,
  check: OnboardingCheck,
  receivedOn: Schema.NullOr(IsoDate),
});
export type RecordOnboardingCheckInput = typeof RecordOnboardingCheckInput.Type;

export const ListCustomersInput = Schema.Struct({
  /** Matches code, name or postcode (case-insensitive, contains). */
  search: Schema.optionalKey(Schema.String),
  accountType: Schema.optionalKey(CustomerAccountType),
  repCode: Schema.optionalKey(Code),
  /** Only inactive (`true`) or only active (`false`) accounts; omit for both. */
  inactive: Schema.optionalKey(Schema.Boolean),
  /** Only the house account (`true`), or every account but it (`false`); omit for both. */
  houseAccount: Schema.optionalKey(Schema.Boolean),
  ...Paging,
});
export type ListCustomersInput = typeof ListCustomersInput.Type;

/** The columns the customer list can be sorted by on the server. */
export { customerSorts };

/**
 * One page of the customer list (`pageCustomers`), searched, filtered and sorted on the
 * server. Customers before prospects, the newest first, unless `sort` says otherwise.
 */
export const PageCustomersInput = Schema.Struct({
  /** Matches code, name or address: street, city, province, postcode (any case, contains). */
  search: Schema.optionalKey(Schema.String),
  /** Any of these account types. */
  accountTypes: Schema.optionalKey(Schema.Array(CustomerAccountType)),
  /** Any of these reps; "" for accounts with none. */
  repCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Any of these credit statuses. */
  creditStatuses: Schema.optionalKey(Schema.Array(CreditStatus)),
  /** Any of these areas, classifications, markets or sectors; "" for accounts with none. */
  areaCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  classificationCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  marketCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  sectorCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Any of these pipeline stages; "" for accounts with none. */
  pipelineStages: Schema.optionalKey(Schema.Array(Schema.Literals([...pipelineStages, ""]))),
  /** Any of these problems with its tax code (`CustomerSummary.taxProblem`). */
  taxProblems: Schema.optionalKey(Schema.Array(Schema.Literals(taxProblems))),
  /** Only inactive (`true`) or only active (`false`) accounts; omit for both. */
  inactive: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(ListSort(customerSorts)),
  ...PageRequest,
});
export type PageCustomersInput = typeof PageCustomersInput.Type;

/** The customer list's headline numbers, over every account. */
export class CustomerListSummary extends Schema.Class<CustomerListSummary>("CustomerListSummary")({
  /** Active accounts that are not prospects. */
  active: Schema.Int,
  inactive: Schema.Int,
  /** Active prospects. */
  prospects: Schema.Int,
  /** Active accounts on stop, over their limit or referred. */
  attention: Schema.Int,
  onStop: Schema.Int,
  /** Accounts added each month, the last twelve ending with this one ("2026-12"). */
  newByMonth: Schema.Array(Schema.Struct({ month: Schema.String, count: Schema.Int })),
  /** Accounts added last month up to the same day of the month as today. */
  newLastMonthToDate: Schema.optionalKey(Schema.Int),
}) {}

// Contacts ------------------------------------------------------------------------------

export class Contact extends Schema.Class<Contact>("Contact")({
  id: RowId,
  customerCode: CustomerCode,
  surname: Schema.String,
  forename: Schema.String,
  salutation: Schema.String,
  jobTitle: Schema.String,
  position: Schema.String,
  phone: Schema.String,
  mobile: Schema.String,
  fax: Schema.String,
  email: Schema.String,
  notes: Schema.String,
  excludeFromMailshots: Schema.Boolean,
  /** Marked to be emailed invoices and credit notes (docs/email.md, "Who gets which"). */
  getsInvoices: Schema.Boolean,
  getsAcknowledgements: Schema.Boolean,
  /** Told when a pickup is ready. */
  getsPickupNotices: Schema.Boolean,
  /** Sent the letters of price increases. */
  getsPriceLetters: Schema.Boolean,
  createdAt: Schema.Date,
}) {}

const ContactFields = {
  forename: Schema.optionalKey(Schema.String),
  salutation: Schema.optionalKey(Schema.String),
  jobTitle: Schema.optionalKey(Schema.String),
  position: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  mobile: Schema.optionalKey(Schema.String),
  fax: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  notes: Schema.optionalKey(Schema.String),
  excludeFromMailshots: Schema.optionalKey(Schema.Boolean),
  getsInvoices: Schema.optionalKey(Schema.Boolean),
  getsAcknowledgements: Schema.optionalKey(Schema.Boolean),
  getsPickupNotices: Schema.optionalKey(Schema.Boolean),
  getsPriceLetters: Schema.optionalKey(Schema.Boolean),
};

export const CreateContactInput = Schema.Struct({
  customerCode: CustomerCode,
  surname: Schema.NonEmptyString,
  ...ContactFields,
});
export type CreateContactInput = typeof CreateContactInput.Type;

export const UpdateContactInput = Schema.Struct({
  id: RowId,
  surname: Schema.optionalKey(Schema.NonEmptyString),
  ...ContactFields,
  ...Opened,
});
export type UpdateContactInput = typeof UpdateContactInput.Type;

// Delivery addresses --------------------------------------------------------------------

/** A numbered delivery address. Number 0 is reserved for the account's own address. */
export class DeliveryAddress extends Schema.Class<DeliveryAddress>("DeliveryAddress")({
  id: RowId,
  customerCode: CustomerCode,
  number: Schema.Int,
  name: Schema.String,
  /** What pickers show to tell the customer's addresses apart (OrderlineBOX `shortname`); "" for none. */
  shortName: Schema.String,
  addressLines: AddressLines(4),
  ...AddressPlace,
  postcode: Schema.String,
  phone: Schema.String,
  /** Who to ask for at this address; "" for nobody in particular. */
  contactName: Schema.String,
  contactEmail: Schema.String,
  isDefault: Schema.Boolean,
  tradeDelivery: Schema.Boolean,
  /** Goods shipped here always go blind: a new BOL starts blind (docs/transport.md). */
  alwaysBlind: Schema.Boolean,
  deliveryRestrictions: DeliveryRestrictions,
  deliveryCode: Schema.NullOr(Code),
  zoneCode: Schema.NullOr(Code),
  /** Tax code for goods shipped here; null = the customer's. */
  taxCode: Schema.NullOr(Code),
  active: Schema.Boolean,
  /** Where it is on the map, for trip planning (docs/transport.md); null until set. */
  location: Schema.NullOr(GeoPoint),
  /** What carrier BOLs to it start with; a blank takes the customer's. */
  ...CarrierDefaults.fields,
  /** What has to happen before goods leave for here, on top of what the customer asks. */
  ...ShippingRules.fields,
}) {}

const DeliveryAddressFields = {
  ...CarrierDefaultsInput,
  ...ShippingRulesInput,
  name: Schema.optionalKey(Schema.String),
  shortName: Schema.optionalKey(Schema.String),
  addressLines: Schema.optionalKey(AddressLines(4)),
  ...AddressPlaceInput,
  postcode: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  contactName: Schema.optionalKey(Schema.String),
  contactEmail: Schema.optionalKey(Schema.String),
  /** Setting one address as default clears the flag on the customer's others. */
  isDefault: Schema.optionalKey(Schema.Boolean),
  tradeDelivery: Schema.optionalKey(Schema.Boolean),
  /** Refused on an address with no name: a blind BOL prints only that. */
  alwaysBlind: Schema.optionalKey(Schema.Boolean),
  deliveryRestrictions: Schema.optionalKey(DeliveryRestrictions),
  deliveryCode: Schema.optionalKey(Schema.NullOr(Code)),
  zoneCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Overrides the customer's tax code for goods shipped here; `null` clears. */
  taxCode: Schema.optionalKey(Schema.NullOr(Code)),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
};

/** Takes the customer's next free number (1, 2, ...). */
export const CreateDeliveryAddressInput = Schema.Struct({
  customerCode: CustomerCode,
  ...DeliveryAddressFields,
});
export type CreateDeliveryAddressInput = typeof CreateDeliveryAddressInput.Type;

export const UpdateDeliveryAddressInput = Schema.Struct({
  id: RowId,
  ...DeliveryAddressFields,
  active: Schema.optionalKey(Schema.Boolean),
  ...Opened,
});
export type UpdateDeliveryAddressInput = typeof UpdateDeliveryAddressInput.Type;

// CRM tasks -----------------------------------------------------------------------------

/** A follow-up task on an account, or on one of its specs when `specNo` is set. */
export class CrmTask extends Schema.Class<CrmTask>("CrmTask")({
  id: RowId,
  customerCode: CustomerCode,
  customerName: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  /** The spec's potential value a year (spec tasks; read-only here, set on the spec). */
  potentialValue: Schema.NullOr(Schema.Number),
  /** The quote a follow-up chases (raised when the quote was sent), as number and reference. */
  quoteNo: Schema.NullOr(PositiveInt),
  quoteReference: Schema.NullOr(Schema.String),
  taskTypeCode: Code,
  /** The task type's name (Setup > Codes), or its code when it has none. */
  taskType: Schema.String,
  /** Staff email; null = nobody. */
  assignedTo: Schema.NullOr(StaffEmail),
  dueOn: IsoDate,
  notes: Schema.String,
  /** Chance of winning (spec tasks, and quote follow-ups: the quote's win rating), 0-100. */
  ratingPct: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  completedAt: Schema.NullOr(Schema.Date),
  completionNote: Schema.String,
}) {}

const RatingPct = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 })));

export const CreateCrmTaskInput = Schema.Struct({
  customerCode: CustomerCode,
  /** Makes it a spec task; the spec must belong to the customer. */
  specNo: Schema.optionalKey(ItemNo),
  taskTypeCode: Code,
  /** Staff email. Defaults to the signed-in user; `null` leaves it unassigned. */
  assignedTo: Schema.optionalKey(Schema.NullOr(StaffEmail)),
  dueOn: IsoDate,
  notes: Schema.optionalKey(Schema.String),
  ratingPct: Schema.optionalKey(Schema.NullOr(RatingPct)),
});
export type CreateCrmTaskInput = typeof CreateCrmTaskInput.Type;

export const UpdateCrmTaskInput = Schema.Struct({
  id: RowId,
  taskTypeCode: Schema.optionalKey(Code),
  assignedTo: Schema.optionalKey(Schema.NullOr(StaffEmail)),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
  ratingPct: Schema.optionalKey(Schema.NullOr(RatingPct)),
  ...Opened,
});
export type UpdateCrmTaskInput = typeof UpdateCrmTaskInput.Type;

/**
 * The next task to raise: on completing a task (same account, spec and by default assignee)
 * or on logging a contact (by default assigned to the signed-in user).
 */
export const CrmFollowUpInput = Schema.Struct({
  taskTypeCode: Code,
  dueOn: IsoDate,
  notes: Schema.optionalKey(Schema.String),
  assignedTo: Schema.optionalKey(Schema.NullOr(StaffEmail)),
});

/**
 * What completing a spec task does to its spec (OrderlineBOX's completion actions E and B):
 * set the spec's latest version live (it must be approved) or dead (from any status but
 * dead). Needs `estimating.edit`, as `setSpecStatus` does.
 */
export const CrmTaskSpecOutcome = Schema.Literals(["live", "dead"]);
export type CrmTaskSpecOutcome = typeof CrmTaskSpecOutcome.Type;

export const CompleteCrmTaskInput = Schema.Struct({
  id: RowId,
  completionNote: Schema.optionalKey(Schema.String),
  followUp: Schema.optionalKey(CrmFollowUpInput),
  /** A spec task only: set its spec live or dead in the same transaction. */
  specStatus: Schema.optionalKey(CrmTaskSpecOutcome),
  /**
   * A quote's follow-up only: mark its quote lost in the same transaction, which closes its
   * other follow-up too. Needs `estimating.edit`, as `setQuoteStatus` does.
   */
  quoteStatus: Schema.optionalKey(Schema.Literals(["lost"])),
  /** With `specStatus: dead` or `quoteStatus: lost`: why it was lost (a `lost_reason` code). */
  lostReasonCode: Schema.optionalKey(Code),
});
export type CompleteCrmTaskInput = typeof CompleteCrmTaskInput.Type;

export class CrmTaskCompletion extends Schema.Class<CrmTaskCompletion>("CrmTaskCompletion")({
  completed: CrmTask,
  followUp: Schema.NullOr(CrmTask),
  /** The spec's status after completing, when `specStatus` changed it; else null. */
  specStatus: Schema.NullOr(SpecStatus),
  /** `lost` when completing marked the task's quote lost; else null. */
  quoteStatus: Schema.NullOr(Schema.Literals(["lost"])),
}) {}

export const CrmTaskStatus = Schema.Literals(crmTaskStatuses);

export const ListCrmTasksInput = Schema.Struct({
  /** Only this task, open or completed. */
  id: Schema.optionalKey(RowId),
  customerCode: Schema.optionalKey(CustomerCode),
  specNo: Schema.optionalKey(ItemNo),
  /** "My CRM": tasks assigned to this staff email. */
  assignedTo: Schema.optionalKey(StaffEmail),
  /** Defaults to `open`, or to `all` with an `id`. */
  status: Schema.optionalKey(CrmTaskStatus),
  /** Tasks due on or before this date. */
  dueOnOrBefore: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListCrmTasksInput = typeof ListCrmTasksInput.Type;

// Contact log ---------------------------------------------------------------------------

/** One logged contact with an account: a call, visit, email or meeting. */
export class CustomerActivity extends Schema.Class<CustomerActivity>("CustomerActivity")({
  id: RowId,
  customerCode: CustomerCode,
  occurredOn: IsoDate,
  contactId: Schema.NullOr(RowId),
  contactName: Schema.NullOr(Schema.String),
  outcomeCode: Schema.NullOr(Code),
  notes: Schema.String,
  /** Name of the member of staff who logged it (null for rows carried over). */
  loggedBy: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

export const LogCustomerActivityInput = Schema.Struct({
  customerCode: CustomerCode,
  occurredOn: IsoDate,
  /** One of the account's contacts. */
  contactId: Schema.optionalKey(RowId),
  outcomeCode: Schema.optionalKey(Code),
  notes: Schema.optionalKey(Schema.String),
  /** Raise a CRM task to follow the contact up, in the same transaction. */
  followUp: Schema.optionalKey(CrmFollowUpInput),
});
export type LogCustomerActivityInput = typeof LogCustomerActivityInput.Type;

export class LoggedActivity extends Schema.Class<LoggedActivity>("LoggedActivity")({
  activity: CustomerActivity,
  followUp: Schema.NullOr(CrmTask),
}) {}

export const ListCustomerActivitiesInput = Schema.Struct({
  customerCode: CustomerCode,
  ...Paging,
});
export type ListCustomerActivitiesInput = typeof ListCustomerActivitiesInput.Type;

/**
 * Customer and prospect accounts, their contacts, delivery addresses, contact log and CRM
 * tasks.
 */
export class CustomerRpcs extends RpcGroup.make(
  /** Newest first. */
  Rpc.make("listCustomers", {
    payload: ListCustomersInput,
    success: Schema.Array(CustomerSummary),
  }),
  Rpc.make("pageCustomers", {
    payload: PageCustomersInput,
    success: ListPage(CustomerSummary),
  }),
  Rpc.make("customerListSummary", {
    payload: Schema.Struct({}),
    success: CustomerListSummary,
  }),
  Rpc.make("getCustomer", {
    payload: { code: CustomerCode },
    success: Customer,
    error: CustomerNotFound,
  }),
  /** Create a customer or prospect; the code must be free. */
  Rpc.make("createCustomer", {
    payload: CreateCustomerInput,
    success: Customer,
    error: Schema.Union([CustomerCodeTaken, UnknownReference, ValidationFailed, ItemPrefixTaken]),
  }),
  Rpc.make("updateCustomer", {
    payload: UpdateCustomerInput,
    success: Customer,
    error: Schema.Union([
      Forbidden,
      InvalidState,
      CustomerNotFound,
      UnknownReference,
      ValidationFailed,
      ItemPrefixTaken,
    ]),
  }),
  /**
   * The letters the customer's next item or quote takes: its own, else those its account code
   * starts with, else some suggested from its name that no other customer uses.
   */
  Rpc.make("suggestItemPrefix", {
    payload: { code: CustomerCode },
    success: ItemPrefix,
    error: CustomerNotFound,
  }),
  /** Change an account's code on every record that uses it. */
  Rpc.make("renameCustomer", {
    payload: RenameCustomerInput,
    success: Customer,
    error: Schema.Union([CustomerNotFound, CustomerCodeTaken]),
  }),
  /** What merging a duplicate into another account would move, and why it can't be done. */
  Rpc.make("previewCustomerMerge", {
    payload: MergeCustomersInput,
    success: CustomerMergePreview,
    error: Schema.Union([CustomerNotFound, InvalidState]),
  }),
  /**
   * Merges a duplicate into the account that stays: its orders, quotes, items, BOLs, invoices,
   * contacts, addresses, CRM records and files all move, and the duplicate stays on file,
   * inactive, naming the survivor (`mergedInto`). Refused (`InvalidState`) when the two trade in
   * different currencies, for the house account, for a customer into a prospect, and when it
   * would release an account on stop. Answers the surviving account. It can't be undone.
   */
  Rpc.make("mergeCustomers", {
    payload: MergeCustomersInput,
    success: Customer,
    error: Schema.Union([CustomerNotFound, InvalidState]),
  }),
  /**
   * Turn a prospect into a customer account, optionally under a new code. Fails with
   * `ProspectChecksMissing` while the new customer form or credit application is not
   * recorded, unless `overrideMissingChecks`.
   */
  Rpc.make("convertProspect", {
    payload: ConvertProspectInput,
    success: Customer,
    error: Schema.Union([
      CustomerNotFound,
      InvalidState,
      CustomerCodeTaken,
      ProspectChecksMissing,
      UnknownReference,
    ]),
  }),
  /** Record when the new customer form or credit application came in, and who recorded it. */
  Rpc.make("recordOnboardingCheck", {
    payload: RecordOnboardingCheckInput,
    success: Customer,
    error: CustomerNotFound,
  }),

  Rpc.make("listContacts", {
    payload: { customerCode: CustomerCode, ...Paging },
    success: Schema.Array(Contact),
    error: CustomerNotFound,
  }),
  Rpc.make("createContact", {
    payload: CreateContactInput,
    success: Contact,
    error: CustomerNotFound,
  }),
  Rpc.make("updateContact", {
    payload: UpdateContactInput,
    success: Contact,
    error: Schema.Union([InvalidState, NotFound]),
  }),
  /** Fails with `InvalidState` when a spec still names the contact. */
  Rpc.make("deleteContact", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),

  /** By number; active only unless `includeInactive`. */
  Rpc.make("listDeliveryAddresses", {
    payload: {
      customerCode: CustomerCode,
      includeInactive: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(DeliveryAddress),
    error: CustomerNotFound,
  }),
  /**
   * The address's country follows its province or state when none is given (a US state is in
   * the US); a state given with the other country is `ValidationFailed`.
   */
  Rpc.make("createDeliveryAddress", {
    payload: CreateDeliveryAddressInput,
    success: DeliveryAddress,
    error: Schema.Union([CustomerNotFound, UnknownReference, ValidationFailed]),
  }),
  /** The country follows a new province or state, and a mismatch is refused, as on create. */
  Rpc.make("updateDeliveryAddress", {
    payload: UpdateDeliveryAddressInput,
    success: DeliveryAddress,
    error: Schema.Union([InvalidState, NotFound, UnknownReference, ValidationFailed]),
  }),

  /** Newest first. */
  Rpc.make("listCustomerActivities", {
    payload: ListCustomerActivitiesInput,
    success: Schema.Array(CustomerActivity),
    error: CustomerNotFound,
  }),
  /** Log a contact with an account and, with `followUp`, raise the CRM task that follows it. */
  Rpc.make("logCustomerActivity", {
    payload: LogCustomerActivityInput,
    success: LoggedActivity,
    error: Schema.Union([CustomerNotFound, UnknownReference, ValidationFailed]),
  }),

  /** Most urgent (earliest due) first. */
  Rpc.make("listCrmTasks", {
    payload: ListCrmTasksInput,
    success: Schema.Array(CrmTask),
  }),
  /** `listCrmTasks` a page at a time, with no cap. */
  Rpc.make("pageCrmTasks", {
    payload: { ...ListCrmTasksInput.fields, ...PageRequest },
    success: ListPage(CrmTask),
  }),
  Rpc.make("createCrmTask", {
    payload: CreateCrmTaskInput,
    success: CrmTask,
    error: Schema.Union([CustomerNotFound, NotFound, UnknownReference, ValidationFailed]),
  }),
  /** Completed tasks are read-only (`InvalidState`). */
  Rpc.make("updateCrmTask", {
    payload: UpdateCrmTaskInput,
    success: CrmTask,
    error: Schema.Union([NotFound, InvalidState, UnknownReference]),
  }),
  /**
   * Delete an open task raised by mistake (the old system's Delete on its task screen). A
   * completed task is history and stays, and a quote's follow-up belongs to the quote: both
   * are `InvalidState`.
   */
  Rpc.make("deleteCrmTask", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Complete a task and, in the same transaction, raise the next one (`followUp`) and set its
   * spec live or dead (`specStatus`, which also needs `estimating.edit`: `Forbidden`).
   */
  Rpc.make("completeCrmTask", {
    payload: CompleteCrmTaskInput,
    success: CrmTaskCompletion,
    error: Schema.Union([Forbidden, NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
).middleware(Authentication) {}
