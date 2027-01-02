import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  IsoDate,
  NonNegative,
  NonNegativeUpTo,
  NotFound,
  Paging,
  PositiveInt,
  UnknownReference,
  ValidationFailed,
  WholeNumber,
} from "./Common.ts";
import { quoteChargeKinds, referenceCodeKinds } from "./literals.ts";
import { taxPlaces, taxProblems } from "./Province.ts";

/**
 * The small code tables, kept in one table keyed by `(kind, code)`, and the document number
 * sequences.
 */

export const ReferenceCodeKind = Schema.Literals(referenceCodeKinds);
export type ReferenceCodeKind = typeof ReferenceCodeKind.Type;

export const UnitAttributes = Schema.Struct({
  /** `pcent` is a percentage of a price or quantity, as OrderlineBOX has it. */
  unitType: Schema.Literals(["quantity", "measure", "weight", "volume", "pallet", "pcent"]),
  /** 1 each, 100, 1000. 0 = a lot price for the whole line. */
  perValue: NonNegative,
});

/** Percent of the price before tax. */
const TaxRatePct = NonNegativeUpTo(100);

export const TaxComponent = Schema.Struct({
  /** Printed name: "GST", "PST". */
  name: Schema.NonEmptyString,
  ratePct: TaxRatePct,
  /** The registration number printed with it, e.g. the GST/HST business number. */
  registrationNo: Schema.optionalKey(Schema.String),
});
export type TaxComponent = typeof TaxComponent.Type;

/**
 * A combined code (GST + PST) lists its `components`, whose tax invoices print on lines of their
 * own.
 */
export const TaxCodeAttributes = Schema.Struct({
  ratePct: TaxRatePct,
  /** Printed under the tax on invoices, when the code is not split into components. */
  registrationNo: Schema.optionalKey(Schema.String),
  components: Schema.optionalKey(Schema.Array(TaxComponent).check(Schema.isMaxLength(3))),
}).check(
  Schema.makeFilter((a) =>
    a.components === undefined ||
    a.components.length === 0 ||
    Math.abs(a.components.reduce((sum, c) => sum + c.ratePct, 0) - a.ratePct) < 1e-9
      ? undefined
      : { path: ["components"], issue: "the components' rates must add up to ratePct" },
  ),
);
export type TaxCodeAttributes = typeof TaxCodeAttributes.Type;

/** A ledger account or other code typed by hand. */
const TrimmedText = Schema.Trimmed.check(Schema.isNonEmpty());

/**
 * `nominal`, the ledger code its sales post to, is free text: the ledger lives in QuickBooks
 * (docs/departures.md, "Supplier buyers, nominal codes and order addresses").
 */
export const ClassificationAttributes = Schema.Struct({
  marginFromPct: Schema.Number,
  marginToPct: Schema.Number,
  nominal: Schema.optionalKey(TrimmedText),
});

export const PalletTypeAttributes = Schema.Struct({
  weightKg: Schema.optionalKey(NonNegative),
});

/** Exactly one active warehouse is the default: marking another moves the flag. */
export const WarehouseAttributes = Schema.Struct({
  isDefault: Schema.optionalKey(Schema.Boolean),
});

/**
 * `customerCode` makes it a customer location: a site of that customer's where RL keeps the
 * customer's finished stock (OrderlineBOX `PCKt019`, `PCKp048`). It holds only their finished
 * parts, and automatic despatch and invoice picking never take stock from it (docs/departures.md,
 * "Customer locations are RL's stock at the customer").
 */
export const LocationAttributes = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
});

/**
 * The percentages are OrderlineBOX's costing uplifts; the budgets are CAD. One cost centre at most
 * is the default.
 */
export const CostCentreAttributes = Schema.Struct({
  isDefault: Schema.optionalKey(Schema.Boolean),
  /** Checked against the active stock locations. */
  locationCode: Schema.optionalKey(Code),
  materialPct: Schema.optionalKey(NonNegative),
  overheadPct: Schema.optionalKey(NonNegative),
  subcontractPct: Schema.optionalKey(NonNegative),
  dailyOrderBudget: Schema.optionalKey(NonNegative),
  dailyDespatchBudget: Schema.optionalKey(NonNegative),
});

/**
 * `manualTime`: entered by hand, not timed. `multiOp`: several can be booked at once.
 * `outsideProcess`: a supplier does it. OrderlineBOX's "password required" is not kept
 * (docs/departures.md, "Fixed roles, not security groups").
 */
export const OperationCodeAttributes = Schema.Struct({
  manualTime: Schema.optionalKey(Schema.Boolean),
  multiOp: Schema.optionalKey(Schema.Boolean),
  outsideProcess: Schema.optionalKey(Schema.Boolean),
});

/**
 * The nominal codes its purchases post to. Who does it, at what cost, is in its contracts
 * (`listOutsideProcessContracts`).
 */
export const OutsideProcessAttributes = Schema.Struct({
  expenseCodes: Schema.optionalKey(Schema.Array(TrimmedText).check(Schema.isMaxLength(3))),
});

/**
 * The task type raised to follow a quote up when it is sent (`QuoteRepo.raiseFollowUp`); at most
 * one. With none marked, it is the task type in the quoting settings.
 */
export const CrmTaskTypeAttributes = Schema.Struct({
  defaultTask: Schema.optionalKey(Schema.Boolean),
});

/**
 * An account in QuickBooks that sales are charged to: the code is its number or name there. The one
 * default takes any line with no account of its own and none from the map (`IncomeAccountRule`).
 * See docs/finance.md, "Income accounts and charge items".
 */
export const IncomeAccountAttributes = Schema.Struct({
  isDefault: Schema.optionalKey(Schema.Boolean),
});

/**
 * Something billed that is not a part, such as an admin fee or freight. Picked on a manual invoice
 * line, it fills in the line; the line's own values win.
 */
export const ChargeTypeAttributes = Schema.Struct({
  /** An active `income_account` code; omitted = the default income account. */
  incomeAccount: Schema.optionalKey(Code),
  /** The usual price, per `priceUnit`. */
  price: Schema.optionalKey(NonNegative),
  /** An active unit code; omitted = each (EAC). */
  priceUnit: Schema.optionalKey(Code),
  /** An active tax code; omitted = the customer's (or the delivery address's). */
  taxCode: Schema.optionalKey(Code),
  /** Its lines are left out of a rep's commission base (docs/finance.md, "Sales by rep"). */
  noCommission: Schema.optionalKey(Schema.Boolean),
  /**
   * The one-time charges of a quote that become this item on the order. One item has each kind:
   * saving a kind here takes it off the item that had it.
   */
  quoteCharges: Schema.optionalKey(Schema.Array(Schema.Literals(quoteChargeKinds))),
});
export type ChargeTypeAttributes = typeof ChargeTypeAttributes.Type;

/**
 * Something a supplier bills that is not goods received (freight, a tariff). Picked on a supplier
 * invoice's charge, it fills the description and the expense account, `nominal`.
 */
export const SupplierChargeAttributes = Schema.Struct({
  nominal: Schema.optionalKey(TrimmedText),
});

export const singleDefaultKinds: ReadonlyArray<ReferenceCodeKind> = [
  "warehouse",
  "cost_centre",
  "income_account",
];

/** The code tables staff with `invoicing.edit` may change without `setup.edit`. */
export const invoicingCodeKinds: ReadonlyArray<ReferenceCodeKind> = [
  "income_account",
  "charge_type",
  "supplier_charge",
];

/** The price is per `priceUnit`. */
export const DeliveryPriceAttributes = Schema.Struct({
  price: Schema.optionalKey(NonNegative),
  /** E.g. "PAL"; must be an active unit code. */
  priceUnit: Schema.optionalKey(Code),
});

/**
 * The email and phone are printed on the customer's copy of a quote. `commissionPct` is of their
 * commission base (`salesByRep`), and left out for staff without `periods.close`.
 */
export const RepAttributes = Schema.StructWithRest(
  Schema.Struct({
    email: Schema.optionalKey(TrimmedText.check(Schema.isMaxLength(120))),
    phone: Schema.optionalKey(TrimmedText.check(Schema.isMaxLength(40))),
    commissionPct: Schema.optionalKey(NonNegativeUpTo(100)),
  }),
  // Rep codes took any attributes before these: theirs stay.
  [Schema.Record(Schema.String, Schema.Unknown)],
);

/** Of kinds that carry none in particular. */
export const LooseAttributes = Schema.Record(Schema.String, Schema.Unknown);

export const referenceAttributesSchema = (kind: ReferenceCodeKind) => {
  switch (kind) {
    case "unit":
      return UnitAttributes;
    case "tax_code":
      return TaxCodeAttributes;
    case "classification":
      return ClassificationAttributes;
    case "delivery_code":
    case "zone":
      return DeliveryPriceAttributes;
    case "pallet_type":
      return PalletTypeAttributes;
    case "warehouse":
      return WarehouseAttributes;
    case "location":
      return LocationAttributes;
    case "cost_centre":
      return CostCentreAttributes;
    case "operation_code":
      return OperationCodeAttributes;
    case "outside_process":
      return OutsideProcessAttributes;
    case "crm_task_type":
      return CrmTaskTypeAttributes;
    case "rep":
      return RepAttributes;
    case "income_account":
      return IncomeAccountAttributes;
    case "charge_type":
      return ChargeTypeAttributes;
    case "supplier_charge":
      return SupplierChargeAttributes;
    default:
      return LooseAttributes;
  }
};

export class ReferenceCode extends Schema.Class<ReferenceCode>("ReferenceCode")({
  kind: ReferenceCodeKind,
  code: Code,
  description: Schema.String,
  /**
   * See `referenceAttributesSchema`. Left out: a delivery price without `prices.view`, margins and
   * costing percentages without `costs.view`, a rep's commission without `periods.close`.
   */
  attributes: LooseAttributes,
  sortOrder: Schema.Int,
  active: Schema.Boolean,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
}) {}

export class NumberSequence extends Schema.Class<NumberSequence>("NumberSequence")({
  name: Schema.String,
  nextValue: PositiveInt,
  /** So it never runs into another series; null = none. */
  maxValue: Schema.NullOr(PositiveInt),
}) {}

/**
 * A supplier who does an outside process (OrderlineBOX `WIPm007l`). At most one per process is
 * preferred. `cost` is per `unitCode` in the supplier's currency, null without `costs.view`.
 */
export class OutsideProcessContract extends Schema.Class<OutsideProcessContract>(
  "OutsideProcessContract",
)({
  processCode: Code,
  supplierCode: AccountCode,
  supplierName: Schema.String,
  cost: Schema.NullOr(NonNegative),
  currencyCode: Schema.String,
  unitCode: Code,
  preferred: Schema.Boolean,
  /** The supplier's blanket order this work is called off against; "" for none. */
  blanketPo: Schema.String,
  updatedAt: Schema.Date,
}) {}

export const UpsertOutsideProcessContractInput = Schema.Struct({
  /** Adding one: refused when the supplier has a contract for the process already. */
  create: Schema.optionalKey(Schema.Boolean),
  processCode: Code,
  supplierCode: AccountCode,
  cost: NonNegative.check(atMost("price")),
  /** Default each (EAC). */
  unitCode: Schema.optionalKey(Code),
  /** Marking a supplier preferred clears the process's other preferred supplier. */
  preferred: Schema.optionalKey(Schema.Boolean),
  blanketPo: Schema.optionalKey(Schema.String),
});
export type UpsertOutsideProcessContractInput = typeof UpsertOutsideProcessContractInput.Type;

/** The most days a lead time may be. */
export const MAX_LEAD_DAYS = 365;

const LeadDays = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_LEAD_DAYS }));

/**
 * Days added to today to propose the due date of a new sales order line, and of a purchase order
 * line entered without one (OrderlineBOX PCKs014). 0 proposes nothing.
 */
export class LeadTimes extends Schema.Class<LeadTimes>("LeadTimes")({
  salesDays: Schema.Int,
  purchaseDays: Schema.Int,
  updatedAt: Schema.Date,
}) {}

/**
 * `sendForBoardDecision`: a new order's jobs that need board are ticked to go to Board decisions.
 */
export class OrderEntrySettings extends Schema.Class<OrderEntrySettings>("OrderEntrySettings")({
  sendForBoardDecision: Schema.Boolean,
}) {}

/** For goods delivered there (Setup > Tax by province). */
export class ProvinceTaxCode extends Schema.Class<ProvinceTaxCode>("ProvinceTaxCode")({
  place: Schema.Literals(taxPlaces),
  /** Null: none set, so goods sent there take the customer's code, with a warning. */
  taxCode: Schema.NullOr(Code),
  updatedAt: Schema.Date,
  updatedBy: Schema.NullOr(Schema.String),
}) {}

/**
 * The tax code goods delivered to a place take when the address has none of its own, and why:
 * - `customer`: the customer's; the place is in its billing province, or one is not known.
 * - `exempt`: the customer's 0% code, which goes with it anywhere in its own country.
 * - `province`: the province's, from Setup.
 * - `none`: Setup has none for the place, so the customer's; staff should check it.
 */
export const ShipToTax = Schema.Struct({
  taxCode: Schema.NullOr(Schema.String),
  basis: Schema.Literals(["customer", "exempt", "province", "none"]),
  /** What is wrong with that code there (`taxProblems`). */
  problem: Schema.NullOr(Schema.Literals(taxProblems)),
  /** The code Setup > Tax by province has for the place. */
  placeTaxCode: Schema.NullOr(Schema.String),
});
export type ShipToTax = typeof ShipToTax.Type;

/**
 * `days` calendar days from `from`, the sales lead time when left out. Days the plant is shut by
 * date are not counted, and the answer is a day it is open.
 */
export const ProposedDueDateInput = Schema.Struct({
  from: IsoDate,
  days: Schema.optionalKey(LeadDays),
  /** In the days the plant works; in place of `days`. */
  workingDays: Schema.optionalKey(LeadDays),
});
export type ProposedDueDateInput = typeof ProposedDueDateInput.Type;

/** Calendar days. */
export const addLeadDays = (from: string, days: number): string => {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const ReferenceCodeUse = Schema.Struct({
  one: Schema.String,
  many: Schema.String,
  count: Schema.Int,
});
export type ReferenceCodeUse = typeof ReferenceCodeUse.Type;

export class ReferenceRpcs extends RpcGroup.make(
  /**
   * By sort order. All of them unless `limit` is given: a picker that left codes out would hide
   * them.
   */
  Rpc.make("listReferenceCodes", {
    payload: {
      kind: ReferenceCodeKind,
      includeInactive: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(ReferenceCode),
  }),
  /**
   * Omitted fields keep their value. `attributes` replaces the stored ones and must match the
   * kind's schema; one the caller may not see keeps its stored value. `invoicing.edit` without
   * `setup.edit` reaches only `invoicingCodeKinds` (`Forbidden`).
   */
  Rpc.make("upsertReferenceCode", {
    payload: {
      kind: ReferenceCodeKind,
      code: Code,
      /** Refused when the table has the code already, so adding can't write over it. */
      create: Schema.optionalKey(Schema.Boolean),
      description: Schema.optionalKey(Schema.String),
      attributes: Schema.optionalKey(LooseAttributes),
      /**
       * The attributes the form opened with: one still the same in `attributes` keeps what is saved
       * now, so two people changing different ones don't undo each other.
       */
      seenAttributes: Schema.optionalKey(LooseAttributes),
      sortOrder: Schema.optionalKey(WholeNumber),
    },
    success: ReferenceCode,
    error: Schema.Union([ValidationFailed, Forbidden]),
  }),
  /** Most first, for the warning before it is retired. History isn't counted. */
  Rpc.make("referenceCodeUses", {
    payload: { kind: ReferenceCodeKind, code: Code },
    success: Schema.Array(ReferenceCodeUse),
  }),
  /** Codes are never deleted. `invoicing.edit` alone reaches only `invoicingCodeKinds`. */
  Rpc.make("setReferenceCodeActive", {
    payload: { kind: ReferenceCodeKind, code: Code, active: Schema.Boolean },
    success: ReferenceCode,
    error: Schema.Union([NotFound, Forbidden]),
  }),
  /** Of one outside process, or of all; preferred first. */
  Rpc.make("listOutsideProcessContracts", {
    payload: { processCode: Schema.optionalKey(Code) },
    success: Schema.Array(OutsideProcessContract),
  }),
  /** The process, the supplier and the unit must be active. */
  Rpc.make("upsertOutsideProcessContract", {
    payload: UpsertOutsideProcessContractInput,
    success: OutsideProcessContract,
    error: Schema.Union([UnknownReference, ValidationFailed]),
  }),
  Rpc.make("deleteOutsideProcessContract", {
    payload: { processCode: Code, supplierCode: AccountCode },
    success: Schema.Void,
    error: NotFound,
  }),
  Rpc.make("getLeadTimes", {
    success: LeadTimes,
  }),
  Rpc.make("setLeadTimes", {
    payload: { salesDays: LeadDays, purchaseDays: LeadDays },
    success: LeadTimes,
  }),
  Rpc.make("proposedDueDate", {
    payload: ProposedDueDateInput,
    success: Schema.Struct({ dueOn: IsoDate }),
  }),
  Rpc.make("getOrderEntrySettings", {
    success: OrderEntrySettings,
  }),
  Rpc.make("setOrderEntrySettings", {
    payload: { sendForBoardDecision: Schema.Boolean },
    success: OrderEntrySettings,
  }),
  /** Every row, in `taxPlaces` order. */
  Rpc.make("listProvinceTaxCodes", {
    success: Schema.Array(ProvinceTaxCode),
  }),
  /** The places left out keep theirs. Codes must be active. */
  Rpc.make("saveProvinceTaxCodes", {
    payload: {
      codes: Schema.NonEmptyArray(
        Schema.Struct({ place: Schema.Literals(taxPlaces), taxCode: Schema.NullOr(Code) }),
      ),
    },
    success: Schema.Array(ProvinceTaxCode),
    error: UnknownReference,
  }),
  /** `taxCode`: the delivery address's own, which wins and is only checked for a rate. */
  Rpc.make("taxForShipTo", {
    payload: {
      customerCode: AccountCode,
      region: Schema.String,
      country: Schema.String,
      taxCode: Schema.optionalKey(Code),
    },
    success: ShipToTax,
    error: NotFound,
  }),
  Rpc.make("listNumberSequences", {
    success: Schema.Array(NumberSequence),
  }),
  /** To continue imported numbers. Never lowers, and never past `maxValue`. */
  Rpc.make("setNumberSequence", {
    payload: { name: Schema.String, nextValue: PositiveInt },
    success: NumberSequence,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
).middleware(Authentication) {}
