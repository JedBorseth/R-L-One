import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  AddressLines,
  AddressPlace,
  AddressPlaceInput,
  AlreadyExists,
  atMost,
  Code,
  InvalidState,
  ListPage,
  NonNegative,
  NotFound,
  Opened,
  PageRequest,
  Paging,
  RowId,
  UnknownReference,
} from "./Common.ts";
import { GeoPoint } from "./Geo.ts";

/** Supplier account code: upper-case letters and digits, 1-10 chars. */
export const SupplierCode = AccountCode;

/** OrderlineBOX `homeimp`: a home supplier, or an import one (foreign currency and country). */
export const SupplierHomeImport = Schema.Literals(["home", "import"]);
export type SupplierHomeImport = typeof SupplierHomeImport.Type;

/** A supplier contact's code: up to 6 characters, blank for none. */
export const SupplierContactCode = Schema.String.pipe(Schema.check(Schema.isMaxLength(6)));

/** A supplier account. */
export class Supplier extends Schema.Class<Supplier>("Supplier")({
  code: SupplierCode,
  name: Schema.String,
  addressLines: AddressLines(6),
  ...AddressPlace,
  postcode: Schema.String,
  /** Where it is, for collection stops on delivery trips; null when not on the map. */
  location: Schema.NullOr(GeoPoint),
  phone: Schema.String,
  fax: Schema.String,
  email: Schema.String,
  /** Where purchase orders are emailed. */
  poEmail: Schema.String,
  currencyCode: Code,
  /** Purchase tax code. */
  taxCode: Schema.NullOr(Code),
  /** An outwork contractor (outside processes). */
  isOutworker: Schema.Boolean,
  /** Board orders: the supplier's order minimum in MSF (default 5). */
  boardMinMsf: Schema.Number,
  /** Board orders: the charge for an order under the minimum, $ per order; null = not known. */
  boardSmallOrderPremium: Schema.NullOr(Schema.Number),
  /** Board orders: how far the supplier may ship over or under the quantity, % (default 10). */
  boardTolerancePct: Schema.Number,
  /** Board orders: days from ordering to delivery; null = the company's purchase lead time. */
  boardLeadDays: Schema.NullOr(Schema.Int),
  /** Stock sheets: weeks of usage to order on top of the lead time; null = 4. */
  boardCoverWeeks: Schema.NullOr(Schema.Number),
  /** Stock sheets: weeks of cover an order is flagged past; null = 8. */
  boardMaxCoverWeeks: Schema.NullOr(Schema.Number),
  /** Board orders: price breaks count the whole order's area, not each line's. */
  boardBreaksPerOrder: Schema.Boolean,
  /** The buyer who looks after the account: a `buyer` reference code. */
  buyerCode: Schema.NullOr(Code),
  homeImport: SupplierHomeImport,
  /** Default nominal (ledger) code for its purchases; free text, blank for none. */
  defaultNominal: Schema.String,
  /** Its payment terms as it states them ("Net 30"): they fill an invoice's due date (`dueDate`). */
  paymentTerms: Schema.String,
  /** Name of the contact marked main, if any. */
  mainContactName: Schema.NullOr(Schema.String),
  notes: Schema.String,
  inactive: Schema.Boolean,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
}) {}

const SupplierFields = {
  addressLines: Schema.optionalKey(AddressLines(6)),
  ...AddressPlaceInput,
  postcode: Schema.optionalKey(Schema.String),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
  phone: Schema.optionalKey(Schema.String),
  fax: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  poEmail: Schema.optionalKey(Schema.String),
  currencyCode: Schema.optionalKey(Code),
  taxCode: Schema.optionalKey(Schema.NullOr(Code)),
  isOutworker: Schema.optionalKey(Schema.Boolean),
  boardMinMsf: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  boardSmallOrderPremium: Schema.optionalKey(Schema.NullOr(NonNegative.check(atMost("price")))),
  boardTolerancePct: Schema.optionalKey(
    NonNegative.pipe(Schema.check(Schema.isLessThanOrEqualTo(100))),
  ),
  boardLeadDays: Schema.optionalKey(
    Schema.NullOr(
      Schema.Int.pipe(
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
        Schema.check(Schema.isLessThanOrEqualTo(365)),
      ),
    ),
  ),
  boardCoverWeeks: Schema.optionalKey(
    Schema.NullOr(NonNegative.pipe(Schema.check(Schema.isLessThanOrEqualTo(104)))),
  ),
  boardMaxCoverWeeks: Schema.optionalKey(
    Schema.NullOr(NonNegative.pipe(Schema.check(Schema.isLessThanOrEqualTo(104)))),
  ),
  boardBreaksPerOrder: Schema.optionalKey(Schema.Boolean),
  /** Must be an active `buyer` code; null clears it. */
  buyerCode: Schema.optionalKey(Schema.NullOr(Code)),
  homeImport: Schema.optionalKey(SupplierHomeImport),
  defaultNominal: Schema.optionalKey(Schema.String),
  paymentTerms: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  notes: Schema.optionalKey(Schema.String),
  inactive: Schema.optionalKey(Schema.Boolean),
};

export const CreateSupplierInput = Schema.Struct({
  code: SupplierCode,
  name: Schema.NonEmptyString,
  ...SupplierFields,
});
export type CreateSupplierInput = typeof CreateSupplierInput.Type;

export const UpdateSupplierInput = Schema.Struct({
  code: SupplierCode,
  name: Schema.optionalKey(Schema.NonEmptyString),
  ...SupplierFields,
  ...Opened,
});
export type UpdateSupplierInput = typeof UpdateSupplierInput.Type;

/** Change a supplier's code everywhere it is used. The new code must be free. */
export const RenameSupplierInput = Schema.Struct({
  code: SupplierCode,
  newCode: SupplierCode,
});
export type RenameSupplierInput = typeof RenameSupplierInput.Type;

const supplierFilters = {
  /** Matches code, name or postcode (case-insensitive, contains). */
  search: Schema.optionalKey(Schema.String),
  isOutworker: Schema.optionalKey(Schema.Boolean),
  /** Only inactive (`true`) or only active (`false`) accounts; omit for both. */
  inactive: Schema.optionalKey(Schema.Boolean),
  buyerCode: Schema.optionalKey(Code),
};
export const ListSuppliersInput = Schema.Struct({ ...supplierFilters, ...Paging });
export type ListSuppliersInput = typeof ListSuppliersInput.Type;

// Contacts ------------------------------------------------------------------------------

export class SupplierContact extends Schema.Class<SupplierContact>("SupplierContact")({
  id: RowId,
  supplierCode: SupplierCode,
  surname: Schema.String,
  forename: Schema.String,
  salutation: Schema.String,
  jobTitle: Schema.String,
  phone: Schema.String,
  mobile: Schema.String,
  fax: Schema.String,
  email: Schema.String,
  /** Up to 6 characters; blank for none. */
  contactCode: Schema.String,
  /** The supplier's main contact; at most one per supplier. */
  isMain: Schema.Boolean,
  /** Told when we pay them: remittance advice goes to this contact. */
  isRemittance: Schema.Boolean,
  /** Marked to be emailed purchase orders; with nobody marked they go to `Supplier.poEmail`. */
  getsPurchaseOrders: Schema.Boolean,
  /** Marked to be emailed quote requests; with nobody marked they go there too. */
  getsQuoteRequests: Schema.Boolean,
  notes: Schema.String,
  createdAt: Schema.Date,
}) {}

const SupplierContactFields = {
  forename: Schema.optionalKey(Schema.String),
  salutation: Schema.optionalKey(Schema.String),
  jobTitle: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  mobile: Schema.optionalKey(Schema.String),
  fax: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  contactCode: Schema.optionalKey(SupplierContactCode),
  /** Marking a contact main clears the mark from the supplier's other contacts. */
  isMain: Schema.optionalKey(Schema.Boolean),
  isRemittance: Schema.optionalKey(Schema.Boolean),
  getsPurchaseOrders: Schema.optionalKey(Schema.Boolean),
  getsQuoteRequests: Schema.optionalKey(Schema.Boolean),
  notes: Schema.optionalKey(Schema.String),
};

export const CreateSupplierContactInput = Schema.Struct({
  supplierCode: SupplierCode,
  surname: Schema.NonEmptyString,
  ...SupplierContactFields,
});
export type CreateSupplierContactInput = typeof CreateSupplierContactInput.Type;

export const UpdateSupplierContactInput = Schema.Struct({
  id: RowId,
  surname: Schema.optionalKey(Schema.NonEmptyString),
  ...SupplierContactFields,
  ...Opened,
});
export type UpdateSupplierContactInput = typeof UpdateSupplierContactInput.Type;

// Order / collection addresses ----------------------------------------------------------

/** A numbered order or collection address. Number 0 means the supplier's own address. */
export class SupplierAddress extends Schema.Class<SupplierAddress>("SupplierAddress")({
  id: RowId,
  supplierCode: SupplierCode,
  number: Schema.Int,
  name: Schema.String,
  addressLines: AddressLines(4),
  ...AddressPlace,
  postcode: Schema.String,
  /** Where it is, for collection stops on delivery trips; null when not on the map. */
  location: Schema.NullOr(GeoPoint),
  phone: Schema.String,
  active: Schema.Boolean,
}) {}

const SupplierAddressFields = {
  name: Schema.optionalKey(Schema.String),
  addressLines: Schema.optionalKey(AddressLines(4)),
  ...AddressPlaceInput,
  postcode: Schema.optionalKey(Schema.String),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
  phone: Schema.optionalKey(Schema.String),
};

/** Takes the supplier's next free number (1, 2, ...). */
export const CreateSupplierAddressInput = Schema.Struct({
  supplierCode: SupplierCode,
  ...SupplierAddressFields,
});
export type CreateSupplierAddressInput = typeof CreateSupplierAddressInput.Type;

export const UpdateSupplierAddressInput = Schema.Struct({
  id: RowId,
  ...SupplierAddressFields,
  active: Schema.optionalKey(Schema.Boolean),
  ...Opened,
});
export type UpdateSupplierAddressInput = typeof UpdateSupplierAddressInput.Type;

/**
 * Supplier accounts, their contacts and order / collection addresses.
 */
export class SupplierRpcs extends RpcGroup.make(
  /** Newest first. */
  Rpc.make("listSuppliers", {
    payload: ListSuppliersInput,
    success: Schema.Array(Supplier),
  }),
  /** `listSuppliers` a page at a time, with no cap. */
  Rpc.make("pageSuppliers", {
    payload: { ...supplierFilters, ...PageRequest },
    success: ListPage(Supplier),
  }),
  Rpc.make("getSupplier", {
    payload: { code: SupplierCode },
    success: Supplier,
    error: NotFound,
  }),
  /** The code must be free. */
  Rpc.make("createSupplier", {
    payload: CreateSupplierInput,
    success: Supplier,
    error: Schema.Union([AlreadyExists, UnknownReference]),
  }),
  Rpc.make("updateSupplier", {
    payload: UpdateSupplierInput,
    success: Supplier,
    error: Schema.Union([InvalidState, NotFound, UnknownReference]),
  }),
  /** Change a supplier's code on every record that uses it. */
  Rpc.make("renameSupplier", {
    payload: RenameSupplierInput,
    success: Supplier,
    error: Schema.Union([NotFound, AlreadyExists]),
  }),

  /** Main contact first, then by name. */
  Rpc.make("listSupplierContacts", {
    payload: { supplierCode: SupplierCode, ...Paging },
    success: Schema.Array(SupplierContact),
    error: NotFound,
  }),
  Rpc.make("createSupplierContact", {
    payload: CreateSupplierContactInput,
    success: SupplierContact,
    error: NotFound,
  }),
  Rpc.make("updateSupplierContact", {
    payload: UpdateSupplierContactInput,
    success: SupplierContact,
    error: Schema.Union([InvalidState, NotFound]),
  }),
  Rpc.make("deleteSupplierContact", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),

  /** By number; active only unless `includeInactive`. */
  Rpc.make("listSupplierAddresses", {
    payload: {
      supplierCode: SupplierCode,
      includeInactive: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(SupplierAddress),
    error: NotFound,
  }),
  Rpc.make("createSupplierAddress", {
    payload: CreateSupplierAddressInput,
    success: SupplierAddress,
    error: NotFound,
  }),
  Rpc.make("updateSupplierAddress", {
    payload: UpdateSupplierAddressInput,
    success: SupplierAddress,
    error: Schema.Union([InvalidState, NotFound]),
  }),
  /** Refused (`InvalidState`) once a purchase order uses it: make it inactive instead. */
  Rpc.make("deleteSupplierAddress", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
