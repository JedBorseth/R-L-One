import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AddressLines,
  Code,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Paging,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/** Account code, e.g. "ACME01". Upper-case letters and digits, 1–10 chars. */
export const CustomerCode = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/)),
  Schema.brand("CustomerCode"),
);
export type CustomerCode = typeof CustomerCode.Type;

/** A live customer account, or a prospect not yet trading. */
export const CustomerAccountType = Schema.Literals(["customer", "prospect"]);
export type CustomerAccountType = typeof CustomerAccountType.Type;

/** OrderlineBOX credit statuses 0, 1, 2, 5, 8, 9. `on_stop` refuses orders and despatch. */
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

/** The account's sales diary. `lastQuoteOn`/`lastOrderOn` are kept by quoting and orders. */
export const CustomerSalesDiary = Schema.Struct({
  lastContactOn: Schema.NullOr(IsoDate),
  contactedBy: Schema.String,
  followUpOn: Schema.NullOr(IsoDate),
  nextContactOn: Schema.NullOr(IsoDate),
  noFurtherContact: Schema.Boolean,
  outcomeCode: Schema.NullOr(Code),
  lapsedReasonCode: Schema.NullOr(Code),
  lastQuoteOn: Schema.NullOr(IsoDate),
  lastOrderOn: Schema.NullOr(IsoDate),
});

/** A row of `listCustomers`. */
export class CustomerSummary extends Schema.Class<CustomerSummary>("CustomerSummary")({
  code: CustomerCode,
  name: Schema.String,
  accountType: CustomerAccountType,
  postcode: Schema.String,
  phone: Schema.String,
  repCode: Schema.NullOr(Code),
  creditStatus: CreditStatus,
  inactive: Schema.Boolean,
  createdAt: Schema.Date,
}) {}

/** A full customer (or prospect) account. */
export class Customer extends Schema.Class<Customer>("Customer")({
  code: CustomerCode,
  name: Schema.String,
  accountType: CustomerAccountType,
  addressLines: AddressLines(4),
  postcode: Schema.String,
  phone: Schema.String,
  fax: Schema.String,
  email: Schema.String,
  repCode: Schema.NullOr(Code),
  salesCoordinatorCode: Schema.NullOr(Code),
  areaCode: Schema.NullOr(Code),
  classificationCode: Schema.NullOr(Code),
  marketCode: Schema.NullOr(Code),
  sectorCode: Schema.NullOr(Code),
  enquirySourceCode: Schema.NullOr(Code),
  deliveryCode: Schema.NullOr(Code),
  zoneCode: Schema.NullOr(Code),
  taxCode: Schema.NullOr(Code),
  currencyCode: Code,
  deliveryInstructions: Schema.String,
  deliveryRestrictions: DeliveryRestrictions,
  creditLimit: Schema.Number,
  creditStatus: CreditStatus,
  taxNumber: Schema.String,
  emailInvoices: Schema.Boolean,
  paymentTerms: Schema.String,
  altCode: Schema.String,
  notes: Schema.String,
  inactive: Schema.Boolean,
  salesDiary: CustomerSalesDiary,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
}) {}

export class CustomerNotFound extends Schema.TaggedError<CustomerNotFound>()("CustomerNotFound", {
  code: CustomerCode,
}) {}

export class CustomerCodeTaken extends Schema.TaggedError<CustomerCodeTaken>()(
  "CustomerCodeTaken",
  { code: CustomerCode },
) {}

/** Sales diary fields staff key in; omit a field to keep it, `null` clears a date or code. */
export const CustomerSalesDiaryInput = Schema.Struct({
  lastContactOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  contactedBy: Schema.optionalKey(Schema.String),
  followUpOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  nextContactOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  noFurtherContact: Schema.optionalKey(Schema.Boolean),
  outcomeCode: Schema.optionalKey(Schema.NullOr(Code)),
  lapsedReasonCode: Schema.optionalKey(Schema.NullOr(Code)),
});

/** Account fields shared by create and update. All optional; `null` clears a code. */
const CustomerFields = {
  addressLines: Schema.optionalKey(AddressLines(4)),
  postcode: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  fax: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  repCode: Schema.optionalKey(Schema.NullOr(Code)),
  salesCoordinatorCode: Schema.optionalKey(Schema.NullOr(Code)),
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
  creditLimit: Schema.optionalKey(NonNegative),
  creditStatus: Schema.optionalKey(CreditStatus),
  taxNumber: Schema.optionalKey(Schema.String),
  emailInvoices: Schema.optionalKey(Schema.Boolean),
  paymentTerms: Schema.optionalKey(Schema.String),
  altCode: Schema.optionalKey(Schema.String),
  notes: Schema.optionalKey(Schema.String),
  inactive: Schema.optionalKey(Schema.Boolean),
  salesDiary: Schema.optionalKey(CustomerSalesDiaryInput),
};

export const CreateCustomerInput = Schema.Struct({
  code: CustomerCode,
  name: Schema.NonEmptyString,
  /** Defaults to `customer`. */
  accountType: Schema.optionalKey(CustomerAccountType),
  ...CustomerFields,
});
export type CreateCustomerInput = typeof CreateCustomerInput.Type;

export const UpdateCustomerInput = Schema.Struct({
  code: CustomerCode,
  name: Schema.optionalKey(Schema.NonEmptyString),
  ...CustomerFields,
});
export type UpdateCustomerInput = typeof UpdateCustomerInput.Type;

export const ListCustomersInput = Schema.Struct({
  /** Matches code, name or postcode (case-insensitive, contains). */
  search: Schema.optionalKey(Schema.String),
  accountType: Schema.optionalKey(CustomerAccountType),
  repCode: Schema.optionalKey(Code),
  /** Only inactive (`true`) or only active (`false`) accounts; omit for both. */
  inactive: Schema.optionalKey(Schema.Boolean),
  ...Paging,
});
export type ListCustomersInput = typeof ListCustomersInput.Type;

// Contacts ------------------------------------------------------------------------------

export class Contact extends Schema.Class<Contact>("Contact")({
  id: RowId,
  customerCode: CustomerCode,
  surname: Schema.String,
  forename: Schema.String,
  salutation: Schema.String,
  jobTitle: Schema.String,
  phone: Schema.String,
  mobile: Schema.String,
  email: Schema.String,
  notes: Schema.String,
  excludeFromMailshots: Schema.Boolean,
  createdAt: Schema.Date,
}) {}

const ContactFields = {
  forename: Schema.optionalKey(Schema.String),
  salutation: Schema.optionalKey(Schema.String),
  jobTitle: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  mobile: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  notes: Schema.optionalKey(Schema.String),
  excludeFromMailshots: Schema.optionalKey(Schema.Boolean),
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
});
export type UpdateContactInput = typeof UpdateContactInput.Type;

// Delivery addresses --------------------------------------------------------------------

/** A numbered delivery address. Number 0 is reserved for the account's own address. */
export class DeliveryAddress extends Schema.Class<DeliveryAddress>("DeliveryAddress")({
  id: RowId,
  customerCode: CustomerCode,
  number: Schema.Int,
  name: Schema.String,
  addressLines: AddressLines(4),
  postcode: Schema.String,
  phone: Schema.String,
  isDefault: Schema.Boolean,
  tradeDelivery: Schema.Boolean,
  deliveryRestrictions: DeliveryRestrictions,
  deliveryCode: Schema.NullOr(Code),
  zoneCode: Schema.NullOr(Code),
  active: Schema.Boolean,
}) {}

const DeliveryAddressFields = {
  name: Schema.optionalKey(Schema.String),
  addressLines: Schema.optionalKey(AddressLines(4)),
  postcode: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  /** Setting one address as default clears the flag on the customer's others. */
  isDefault: Schema.optionalKey(Schema.Boolean),
  tradeDelivery: Schema.optionalKey(Schema.Boolean),
  deliveryRestrictions: Schema.optionalKey(DeliveryRestrictions),
  deliveryCode: Schema.optionalKey(Schema.NullOr(Code)),
  zoneCode: Schema.optionalKey(Schema.NullOr(Code)),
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
});
export type UpdateDeliveryAddressInput = typeof UpdateDeliveryAddressInput.Type;

// CRM tasks -----------------------------------------------------------------------------

/** A follow-up task on an account, or on one of its specs when `specNo` is set. */
export class CrmTask extends Schema.Class<CrmTask>("CrmTask")({
  id: RowId,
  customerCode: CustomerCode,
  customerName: Schema.String,
  specNo: Schema.NullOr(PositiveInt),
  taskTypeCode: Code,
  assignedTo: Schema.String,
  dueOn: IsoDate,
  notes: Schema.String,
  /** Chance of winning (spec tasks), 0-100. */
  ratingPct: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  completedAt: Schema.NullOr(Schema.Date),
  completionNote: Schema.String,
}) {}

const RatingPct = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 })));

export const CreateCrmTaskInput = Schema.Struct({
  customerCode: CustomerCode,
  /** Makes it a spec task; the spec must belong to the customer. */
  specNo: Schema.optionalKey(PositiveInt),
  taskTypeCode: Code,
  assignedTo: Schema.optionalKey(Schema.String),
  dueOn: IsoDate,
  notes: Schema.optionalKey(Schema.String),
  ratingPct: Schema.optionalKey(Schema.NullOr(RatingPct)),
});
export type CreateCrmTaskInput = typeof CreateCrmTaskInput.Type;

export const UpdateCrmTaskInput = Schema.Struct({
  id: RowId,
  taskTypeCode: Schema.optionalKey(Code),
  assignedTo: Schema.optionalKey(Schema.String),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
  ratingPct: Schema.optionalKey(Schema.NullOr(RatingPct)),
});
export type UpdateCrmTaskInput = typeof UpdateCrmTaskInput.Type;

/** The next task to raise when completing one; same account, spec and (by default) assignee. */
export const CrmFollowUpInput = Schema.Struct({
  taskTypeCode: Code,
  dueOn: IsoDate,
  notes: Schema.optionalKey(Schema.String),
  assignedTo: Schema.optionalKey(Schema.String),
});

export const CompleteCrmTaskInput = Schema.Struct({
  id: RowId,
  completionNote: Schema.optionalKey(Schema.String),
  followUp: Schema.optionalKey(CrmFollowUpInput),
});
export type CompleteCrmTaskInput = typeof CompleteCrmTaskInput.Type;

export class CrmTaskCompletion extends Schema.Class<CrmTaskCompletion>("CrmTaskCompletion")({
  completed: CrmTask,
  followUp: Schema.NullOr(CrmTask),
}) {}

export const CrmTaskStatus = Schema.Literals(["open", "completed", "all"]);

export const ListCrmTasksInput = Schema.Struct({
  customerCode: Schema.optionalKey(CustomerCode),
  specNo: Schema.optionalKey(PositiveInt),
  /** "My CRM": tasks assigned to this user. */
  assignedTo: Schema.optionalKey(Schema.String),
  /** Defaults to `open`. */
  status: Schema.optionalKey(CrmTaskStatus),
  /** Tasks due on or before this date. */
  dueOnOrBefore: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListCrmTasksInput = typeof ListCrmTasksInput.Type;

/**
 * Customer and prospect accounts, their contacts, delivery addresses and CRM tasks.
 */
export class CustomerRpcs extends RpcGroup.make(
  /** Newest first. */
  Rpc.make("listCustomers", {
    payload: ListCustomersInput,
    success: Schema.Array(CustomerSummary),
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
    error: Schema.Union([CustomerCodeTaken, UnknownReference]),
  }),
  Rpc.make("updateCustomer", {
    payload: UpdateCustomerInput,
    success: Customer,
    error: Schema.Union([CustomerNotFound, UnknownReference]),
  }),
  /** Turn a prospect into a customer account (same code). */
  Rpc.make("convertProspect", {
    payload: { code: CustomerCode },
    success: Customer,
    error: Schema.Union([CustomerNotFound, InvalidState]),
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
    error: NotFound,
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
  Rpc.make("createDeliveryAddress", {
    payload: CreateDeliveryAddressInput,
    success: DeliveryAddress,
    error: Schema.Union([CustomerNotFound, UnknownReference]),
  }),
  Rpc.make("updateDeliveryAddress", {
    payload: UpdateDeliveryAddressInput,
    success: DeliveryAddress,
    error: Schema.Union([NotFound, UnknownReference]),
  }),

  /** Most urgent (earliest due) first. */
  Rpc.make("listCrmTasks", {
    payload: ListCrmTasksInput,
    success: Schema.Array(CrmTask),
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
  /** Complete a task and, with `followUp`, raise the next one in the same transaction. */
  Rpc.make("completeCrmTask", {
    payload: CompleteCrmTaskInput,
    success: CrmTaskCompletion,
    error: Schema.Union([NotFound, InvalidState, UnknownReference]),
  }),
).middleware(Authentication) {}
