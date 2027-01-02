import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AddressLines,
  AddressPlace,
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

/** Account code, e.g. "ACME01". */
export const CustomerCode = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/)),
  Schema.brand("CustomerCode"),
);
export type CustomerCode = typeof CustomerCode.Type;

export const CustomerAccountType = Schema.Literals(["customer", "prospect"]);
export type CustomerAccountType = typeof CustomerAccountType.Type;

/** Where a prospect stands in the sales pipeline. */
export const PipelineStage = Schema.Literals(pipelineStages);
export type PipelineStage = typeof PipelineStage.Type;

/** Imported codes 0, 1, 2, 5, 8, 9. `on_stop` refuses orders and despatch. */
export const CreditStatus = Schema.Literals([
  "clear",
  "refer",
  "limit_exceeded",
  "pro_forma",
  "new_or_closed",
  "on_stop",
]);
export type CreditStatus = typeof CreditStatus.Type;

/** Of an account or a delivery address. */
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
 * How many of a pro forma customer's first orders are paid for before they ship, cancelled ones not
 * counted (docs/sales.md, "Prepayment"). A BOL is refused until a payment is recorded.
 */
export const PrepayOrders = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }));

export const HomeOrExport = Schema.Literals(["home", "export"]);
export type HomeOrExport = typeof HomeOrExport.Type;

/** The paperwork recorded before a prospect becomes a customer at its first purchase order. */
export const OnboardingCheck = Schema.Literals(["new_customer_form", "credit_application"]);
export type OnboardingCheck = typeof OnboardingCheck.Type;

export const OnboardingReceipt = Schema.Struct({
  receivedOn: IsoDate,
  /** Null if their account is gone. */
  recordedBy: Schema.NullOr(Schema.String),
});

/** The checks before conversion, and how it was converted. */
export const CustomerOnboarding = Schema.Struct({
  newCustomerForm: Schema.NullOr(OnboardingReceipt),
  creditApplication: Schema.NullOr(OnboardingReceipt),
  /** Null if never a prospect. */
  convertedAt: Schema.NullOr(Schema.Date),
  convertedBy: Schema.NullOr(Schema.String),
  /** With a check still missing. */
  convertedWithoutChecks: Schema.Boolean,
});

/**
 * The dates are worked out from the contact log, specs and orders (docs/departures.md, "Contact
 * log").
 */
export const CustomerSalesStatus = Schema.Struct({
  /** From the contact log (`logCustomerActivity`). */
  lastContactOn: Schema.NullOr(IsoDate),
  /** The latest spec version raised. */
  lastQuoteOn: Schema.NullOr(IsoDate),
  lastOrderOn: Schema.NullOr(IsoDate),
  noFurtherContact: Schema.Boolean,
  lapsedReasonCode: Schema.NullOr(Code),
  /** A year, over the account's current (not archived) specs. */
  potentialValue: Schema.Number,
});

const postalAddress = {
  addressLines: AddressLines(4),
  ...AddressPlace,
  postcode: Schema.String,
  phone: Schema.String,
};

/** How the account is analysed (Setup > Codes). */
const analysisCodes = {
  areaCode: Schema.NullOr(Code),
  classificationCode: Schema.NullOr(Code),
  marketCode: Schema.NullOr(Code),
  sectorCode: Schema.NullOr(Code),
};

export class CustomerSummary extends Schema.Class<CustomerSummary>("CustomerSummary")({
  code: CustomerCode,
  name: Schema.String,
  accountType: CustomerAccountType,
  pipelineStage: Schema.NullOr(PipelineStage),
  ...postalAddress,
  repCode: Schema.NullOr(Code),
  creditStatus: CreditStatus,
  ...analysisCodes,
  cashAccount: Schema.Boolean,
  taxCode: Schema.NullOr(Code),
  /** With where it is billed; null for none, and for a prospect, which nothing is invoiced to. */
  taxProblem: Schema.NullOr(Schema.Literals(taxProblems)),
  /** Exemption or registration number; "" when none is on file. */
  taxNumber: Schema.String,
  currencyCode: Code,
  paymentTerms: Schema.String,
  creditLimit: Schema.Number,
  houseAccount: Schema.Boolean,
  inactive: Schema.Boolean,
  /** From the contact log. */
  lastContactOn: Schema.NullOr(IsoDate),
  /** The earliest open CRM task's; null with none. */
  nextFollowUpOn: Schema.NullOr(IsoDate),
  createdAt: Schema.Date,
}) {}

const accountDetails = {
  ...postalAddress,
  fax: Schema.String,
  email: Schema.String,
  repCode: Schema.NullOr(Code),
  ...analysisCodes,
  enquirySourceCode: Schema.NullOr(Code),
  deliveryCode: Schema.NullOr(Code),
  zoneCode: Schema.NullOr(Code),
  /**
   * A delivery address can override it. An invoice line with no tax code cannot be issued: an
   * exempt customer is given a zero-rated code instead.
   */
  taxCode: Schema.NullOr(Code),
  currencyCode: Code,
  deliveryInstructions: Schema.String,
  deliveryRestrictions: DeliveryRestrictions,
};

const accountTerms = {
  creditStatus: CreditStatus,
  taxNumber: Schema.String,
  emailInvoices: Schema.Boolean,
  paymentTerms: Schema.String,
  altCode: Schema.String,
  /** Stored only, as are the next two (go-live questionnaire S7, D3). */
  homeOrExport: HomeOrExport,
  /** Pays as it goes rather than on account. */
  cashAccount: Schema.Boolean,
  applyDeliveryCharge: Schema.Boolean,
  /** Order entry warns when an order has no customer's PO number. */
  poRequired: Schema.Boolean,
};

export class Customer extends Schema.Class<Customer>("Customer")({
  code: CustomerCode,
  name: Schema.String,
  accountType: CustomerAccountType,
  /** Cleared when a prospect becomes a customer. */
  pipelineStage: Schema.NullOr(PipelineStage),
  ...accountDetails,
  /** Copied onto each despatch (docs/transport.md). */
  ...DeliveryTerms.fields,
  /** What its carrier BOLs start with. */
  ...CarrierDefaults.fields,
  /** What has to happen before its goods leave, and what the driver should know. */
  ...ShippingRules.fields,
  /**
   * Email the signed proof of delivery when our driver confirms an all-good delivery
   * (docs/transport.md). Off by default: only customers switched on are ever emailed one.
   */
  emailProofOfDelivery: Schema.Boolean,
  /**
   * A shipment's invoice can't be issued until the BOL has its proof of delivery
   * (docs/departures.md).
   */
  signedBolRequired: Schema.Boolean,
  /** Of the account's own address; null until set. */
  location: Schema.NullOr(GeoPoint),
  creditLimit: Schema.Number,
  ...accountTerms,
  /** With credit status `pro_forma`: how many of its first orders; null is every one. */
  prepayOrders: Schema.NullOr(PrepayOrders),
  /** Order entry warns. */
  prepaysNextOrder: Schema.Boolean,
  /**
   * What its item and quote numbers start with (CPP1001). Null until staff set it or its first
   * quote or item picks one (docs/departures.md, "Item numbers").
   */
  itemPrefix: Schema.NullOr(ItemPrefix),
  /**
   * Owns RL's own generic items (OrderlineBOX's STOCK customer), which any customer can order and
   * whose finished stock is Finish stock. At most one account is it; nobody orders as it.
   */
  houseAccount: Schema.Boolean,
  notes: Schema.String,
  inactive: Schema.Boolean,
  /** The account that took this duplicate's records (`mergeCustomers`). */
  mergedInto: Schema.NullOr(CustomerCode),
  /** The duplicates merged into it, by code. */
  mergedFrom: Schema.Array(CustomerCode),
  sales: CustomerSalesStatus,
  onboarding: CustomerOnboarding,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
}) {}

export class CustomerNotFound extends Schema.TaggedError<CustomerNotFound>()("CustomerNotFound", {
  code: CustomerCode,
}) {}

/** Retry with `overrideMissingChecks` to convert anyway. */
export class ProspectChecksMissing extends Schema.TaggedError<ProspectChecksMissing>()(
  "ProspectChecksMissing",
  { code: CustomerCode, missing: Schema.Array(OnboardingCheck) },
) {}

export class CustomerCodeTaken extends Schema.TaggedError<CustomerCodeTaken>()(
  "CustomerCodeTaken",
  { code: CustomerCode },
) {}

/** All optional; `null` clears a code. */
const CustomerFields = {
  ...Struct.map(accountDetails, Schema.optionalKey),
  ...DeliveryTermsInput,
  ...CarrierDefaultsInput,
  ...ShippingRulesInput,
  emailProofOfDelivery: Schema.optionalKey(Schema.Boolean),
  signedBolRequired: Schema.optionalKey(Schema.Boolean),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
  creditLimit: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  ...Struct.map(accountTerms, Schema.optionalKey),
  /**
   * Null is every order. Left out as the account goes on `pro_forma`, it keeps its number, or takes
   * `CompanySettings.prepayOrdersDefault`.
   */
  prepayOrders: Schema.optionalKey(Schema.NullOr(PrepayOrders)),
  /**
   * Two to five letters A-Z, not XXX, that no other customer uses; `null` or "" clears them. The
   * customer's draft quotes take the new letters at once; its items and other quotes keep theirs.
   */
  itemPrefix: Schema.optionalKey(Schema.NullOr(Schema.String)),
  notes: Schema.optionalKey(Schema.String),
  inactive: Schema.optionalKey(Schema.Boolean),
  noFurtherContact: Schema.optionalKey(Schema.Boolean),
  lapsedReasonCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** `null` takes the account out of the pipeline. */
  pipelineStage: Schema.optionalKey(Schema.NullOr(PipelineStage)),
};

/** Who to ask for at an address; "" for nobody in particular. */
const siteContact = { contactName: Schema.String, contactEmail: Schema.String };

/**
 * For goods that do not go to the account's own (billing) address. It becomes the account's default
 * delivery address (#1).
 */
export const NewShipToAddress = Schema.Struct({
  /** A blind BOL shows only this name and the address. */
  name: NewName,
  ...Struct.map({ ...postalAddress, ...siteContact }, Schema.optionalKey),
});

/**
 * Becomes the account's first contact, job title "Buyer"; the last word of the name is the surname.
 */
export const NewBuyer = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/\S/, { message: "Enter the buyer's name" })),
  email: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
});

export const CreateCustomerInput = Schema.Struct({
  code: CustomerCode,
  name: NewName,
  /** Defaults to `customer`. */
  accountType: Schema.optionalKey(CustomerAccountType),
  ...CustomerFields,
  /** Omit when goods go to the billing address. */
  shipTo: Schema.optionalKey(NewShipToAddress),
  buyer: Schema.optionalKey(NewBuyer),
});
export type CreateCustomerInput = typeof CreateCustomerInput.Type;

export const UpdateCustomerInput = Schema.Struct({
  code: CustomerCode,
  name: Schema.optionalKey(NewName),
  ...CustomerFields,
  /** Needs `setup.edit` (`Forbidden`). Refused while another account is the house account. */
  houseAccount: Schema.optionalKey(Schema.Boolean),
  /**
   * Also give the new `repCode` the account's open follow-ups: its quotes', and any other open task
   * the old rep holds. Refused when no member of staff is that rep (Setup › Users and roles).
   */
  moveFollowUps: Schema.optionalKey(Schema.Boolean),
  ...Opened,
});
export type UpdateCustomerInput = typeof UpdateCustomerInput.Type;

/** Everywhere it is used. The new code must be free. */
export const RenameCustomerInput = Schema.Struct({
  code: CustomerCode,
  newCode: CustomerCode,
});
export type RenameCustomerInput = typeof RenameCustomerInput.Type;

/** A duplicate (`code`) into the account that stays (`intoCode`). */
export const MergeCustomersInput = Schema.Struct({ code: CustomerCode, intoCode: CustomerCode });
export type MergeCustomersInput = typeof MergeCustomersInput.Type;

export class CustomerMergePreview extends Schema.Class<CustomerMergePreview>(
  "CustomerMergePreview",
)({
  intoName: Schema.String,
  /** Of each kind of record; kinds with none are left out. */
  moves: Schema.Array(
    Schema.Struct({ what: Schema.Literals(customerMergeRecords), count: Schema.Int }),
  ),
  /** Live prices that stay behind: the surviving account prices the item itself. */
  pricesKept: Schema.Int,
  /** Empty when it can be merged. */
  refusals: Schema.Array(Schema.String),
}) {}

/** Everything on the prospect (flags, contacts, specs, quotes) carries over. */
export const ConvertProspectInput = Schema.Struct({
  code: CustomerCode,
  /** Given in the same step; it must be free. */
  newCode: Schema.optionalKey(CustomerCode),
  /** Though the new customer form or credit application is not recorded. */
  overrideMissingChecks: Schema.optionalKey(Schema.Boolean),
  /** An active `tax_code`. */
  taxCode: Schema.optionalKey(Code),
  /** An active `currency`. */
  currencyCode: Schema.optionalKey(Code),
});
export type ConvertProspectInput = typeof ConvertProspectInput.Type;

/** `receivedOn: null` clears it. */
export const RecordOnboardingCheckInput = Schema.Struct({
  code: CustomerCode,
  check: OnboardingCheck,
  receivedOn: Schema.NullOr(IsoDate),
});
export type RecordOnboardingCheckInput = typeof RecordOnboardingCheckInput.Type;

export const ListCustomersInput = Schema.Struct({
  /** Code, name or postcode contains it, in any case. */
  search: Schema.optionalKey(Schema.String),
  accountType: Schema.optionalKey(CustomerAccountType),
  repCode: Schema.optionalKey(Code),
  /** Omit for both. */
  inactive: Schema.optionalKey(Schema.Boolean),
  /** Only the house account, or every account but it; omit for both. */
  houseAccount: Schema.optionalKey(Schema.Boolean),
  ...Paging,
});
export type ListCustomersInput = typeof ListCustomersInput.Type;

export { customerSorts };

/** Customers before prospects, the newest first, unless `sort` says otherwise. */
export const PageCustomersInput = Schema.Struct({
  /** Code, name, street, city, province or postcode contains it, in any case. */
  search: Schema.optionalKey(Schema.String),
  accountTypes: Schema.optionalKey(Schema.Array(CustomerAccountType)),
  /** In each of these lists of codes, "" stands for accounts with none. */
  repCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  creditStatuses: Schema.optionalKey(Schema.Array(CreditStatus)),
  areaCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  classificationCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  marketCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  sectorCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  pipelineStages: Schema.optionalKey(Schema.Array(Schema.Literals([...pipelineStages, ""]))),
  /** `CustomerSummary.taxProblem`. */
  taxProblems: Schema.optionalKey(Schema.Array(Schema.Literals(taxProblems))),
  /** Omit for both. */
  inactive: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(ListSort(customerSorts)),
  ...PageRequest,
});
export type PageCustomersInput = typeof PageCustomersInput.Type;

export class CustomerListSummary extends Schema.Class<CustomerListSummary>("CustomerListSummary")({
  /** Prospects not counted. */
  active: Schema.Int,
  inactive: Schema.Int,
  prospects: Schema.Int,
  /** Active, and on stop, over their limit or referred. */
  attention: Schema.Int,
  onStop: Schema.Int,
  /** The last twelve months, ending with this one ("2026-12"). */
  newByMonth: Schema.Array(Schema.Struct({ month: Schema.String, count: Schema.Int })),
  /** Up to the same day of the month as today. */
  newLastMonthToDate: Schema.optionalKey(Schema.Int),
}) {}

const contactDetails = {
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
  /** Invoices and credit notes (docs/email.md, "Who gets which"). */
  getsInvoices: Schema.Boolean,
  getsAcknowledgements: Schema.Boolean,
  /** Told when a pickup is ready. */
  getsPickupNotices: Schema.Boolean,
  /** The letters of price increases. */
  getsPriceLetters: Schema.Boolean,
};

export class Contact extends Schema.Class<Contact>("Contact")({
  id: RowId,
  customerCode: CustomerCode,
  surname: Schema.String,
  ...contactDetails,
  createdAt: Schema.Date,
}) {}

const ContactFields = Struct.map(contactDetails, Schema.optionalKey);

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

const addressDetails = {
  name: Schema.String,
  /** What pickers show to tell the customer's addresses apart; "" for none. */
  shortName: Schema.String,
  ...postalAddress,
  ...siteContact,
  /** Setting one clears the flag on the customer's others. */
  isDefault: Schema.Boolean,
  tradeDelivery: Schema.Boolean,
  /** A new BOL starts blind. Refused without a name: a blind BOL prints only that. */
  alwaysBlind: Schema.Boolean,
  deliveryRestrictions: DeliveryRestrictions,
  deliveryCode: Schema.NullOr(Code),
  zoneCode: Schema.NullOr(Code),
  /** For goods shipped here; null is the customer's. */
  taxCode: Schema.NullOr(Code),
};

/** Number 0 is reserved for the account's own address. */
export class DeliveryAddress extends Schema.Class<DeliveryAddress>("DeliveryAddress")({
  id: RowId,
  customerCode: CustomerCode,
  number: Schema.Int,
  ...addressDetails,
  active: Schema.Boolean,
  /** For trip planning (docs/transport.md); null until set. */
  location: Schema.NullOr(GeoPoint),
  /** A blank takes the customer's. */
  ...CarrierDefaults.fields,
  /** On top of what the customer asks. */
  ...ShippingRules.fields,
}) {}

const DeliveryAddressFields = {
  ...CarrierDefaultsInput,
  ...ShippingRulesInput,
  ...Struct.map(addressDetails, Schema.optionalKey),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
};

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

/** On an account, or on one of its specs when `specNo` is set. */
export class CrmTask extends Schema.Class<CrmTask>("CrmTask")({
  id: RowId,
  customerCode: CustomerCode,
  customerName: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  /** A year, for spec tasks; set on the spec. */
  potentialValue: Schema.NullOr(Schema.Number),
  /** The quote a follow-up chases (raised when the quote was sent). */
  quoteNo: Schema.NullOr(PositiveInt),
  quoteReference: Schema.NullOr(Schema.String),
  taskTypeCode: Code,
  /** Its name (Setup > Codes), or its code when it has none. */
  taskType: Schema.String,
  /** Null is nobody. */
  assignedTo: Schema.NullOr(StaffEmail),
  dueOn: IsoDate,
  notes: Schema.String,
  /** 0-100: the chance of winning a spec task, or the win rating of a follow-up's quote. */
  ratingPct: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  completedAt: Schema.NullOr(Schema.Date),
  completionNote: Schema.String,
}) {}

const RatingPct = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

export const CreateCrmTaskInput = Schema.Struct({
  customerCode: CustomerCode,
  /** Makes it a spec task; the spec must belong to the customer. */
  specNo: Schema.optionalKey(ItemNo),
  taskTypeCode: Code,
  /** Defaults to the signed-in user; `null` leaves it unassigned. */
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
 * The next task, for the same account and spec. Assigned by default as the completed task was, or
 * after logging a contact to the signed-in user.
 */
export const CrmFollowUpInput = Schema.Struct({
  taskTypeCode: Code,
  dueOn: IsoDate,
  notes: Schema.optionalKey(Schema.String),
  assignedTo: Schema.optionalKey(Schema.NullOr(StaffEmail)),
});

/**
 * Sets the spec's latest version live (it must be approved) or dead. Needs `estimating.edit`, as
 * `setSpecStatus` does.
 */
export const CrmTaskSpecOutcome = Schema.Literals(["live", "dead"]);

export const CompleteCrmTaskInput = Schema.Struct({
  id: RowId,
  completionNote: Schema.optionalKey(Schema.String),
  followUp: Schema.optionalKey(CrmFollowUpInput),
  /** A spec task only. */
  specStatus: Schema.optionalKey(CrmTaskSpecOutcome),
  /**
   * A quote's follow-up only: marks the quote lost, which closes its other follow-up too. Needs
   * `estimating.edit`.
   */
  quoteStatus: Schema.optionalKey(Schema.Literals(["lost"])),
  /** Why it was lost (a `lost_reason` code). */
  lostReasonCode: Schema.optionalKey(Code),
});
export type CompleteCrmTaskInput = typeof CompleteCrmTaskInput.Type;

export class CrmTaskCompletion extends Schema.Class<CrmTaskCompletion>("CrmTaskCompletion")({
  completed: CrmTask,
  followUp: Schema.NullOr(CrmTask),
  specStatus: Schema.NullOr(SpecStatus),
  /** `lost` when completing marked the task's quote so. */
  quoteStatus: Schema.NullOr(Schema.Literals(["lost"])),
}) {}

export const CrmTaskStatus = Schema.Literals(crmTaskStatuses);

export const ListCrmTasksInput = Schema.Struct({
  id: Schema.optionalKey(RowId),
  customerCode: Schema.optionalKey(CustomerCode),
  specNo: Schema.optionalKey(ItemNo),
  /** "My CRM": tasks assigned to them. */
  assignedTo: Schema.optionalKey(StaffEmail),
  /** Defaults to `open`, or to `all` with an `id`. */
  status: Schema.optionalKey(CrmTaskStatus),
  dueOnOrBefore: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListCrmTasksInput = typeof ListCrmTasksInput.Type;

/** A call, visit, email or meeting. */
export class CustomerActivity extends Schema.Class<CustomerActivity>("CustomerActivity")({
  id: RowId,
  customerCode: CustomerCode,
  occurredOn: IsoDate,
  contactId: Schema.NullOr(RowId),
  contactName: Schema.NullOr(Schema.String),
  outcomeCode: Schema.NullOr(Code),
  notes: Schema.String,
  /** Null for rows carried over. */
  loggedBy: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

export const LogCustomerActivityInput = Schema.Struct({
  customerCode: CustomerCode,
  occurredOn: IsoDate,
  /** One of the account's. */
  contactId: Schema.optionalKey(RowId),
  outcomeCode: Schema.optionalKey(Code),
  notes: Schema.optionalKey(Schema.String),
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
   * Its own, else those its account code starts with, else some suggested from its name that no
   * other customer uses.
   */
  Rpc.make("suggestItemPrefix", {
    payload: { code: CustomerCode },
    success: ItemPrefix,
    error: CustomerNotFound,
  }),
  /** On every record that uses it. */
  Rpc.make("renameCustomer", {
    payload: RenameCustomerInput,
    success: Customer,
    error: Schema.Union([CustomerNotFound, CustomerCodeTaken]),
  }),
  /** What a merge would move, and why it can't be done. */
  Rpc.make("previewCustomerMerge", {
    payload: MergeCustomersInput,
    success: CustomerMergePreview,
    error: Schema.Union([CustomerNotFound, InvalidState]),
  }),
  /**
   * Everything of the duplicate's moves, and it stays on file, inactive, naming the survivor
   * (`mergedInto`). Refused when the two trade in different currencies, for the house account, for
   * a customer into a prospect, and when it would release an account on stop. Answers the surviving
   * account. It can't be undone.
   */
  Rpc.make("mergeCustomers", {
    payload: MergeCustomersInput,
    success: Customer,
    error: Schema.Union([CustomerNotFound, InvalidState]),
  }),
  /**
   * `ProspectChecksMissing` while the new customer form or credit application is not recorded,
   * unless `overrideMissingChecks`.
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
  /** When it came in, and who recorded it. */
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
  /** Refused while a spec still names the contact. */
  Rpc.make("deleteContact", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),

  /** By number. */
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
   * The country follows the province or state when none is given; a state given with the other
   * country is `ValidationFailed`.
   */
  Rpc.make("createDeliveryAddress", {
    payload: CreateDeliveryAddressInput,
    success: DeliveryAddress,
    error: Schema.Union([CustomerNotFound, UnknownReference, ValidationFailed]),
  }),
  /** As on create. */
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
  /** With `followUp`, raises the CRM task that follows it. */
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
  /** Completed tasks are read-only. */
  Rpc.make("updateCrmTask", {
    payload: UpdateCrmTaskInput,
    success: CrmTask,
    error: Schema.Union([NotFound, InvalidState, UnknownReference]),
  }),
  /**
   * An open task raised by mistake. A completed one is history, and a quote's follow-up belongs to
   * the quote: both are refused.
   */
  Rpc.make("deleteCrmTask", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * In one transaction with the next task (`followUp`) and its spec set live or dead (`specStatus`,
   * `Forbidden` without `estimating.edit`).
   */
  Rpc.make("completeCrmTask", {
    payload: CompleteCrmTaskInput,
    success: CrmTaskCompletion,
    error: Schema.Union([Forbidden, NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
).middleware(Authentication) {}
