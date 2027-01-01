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
 * The small code tables (reps, units, tax codes, delivery codes, ...), kept
 * in one table keyed by `(kind, code)`, and the document number sequences.
 */

/** The `reference_codes.kind` values. Keep in step with the migration's CHECK list. */
export const ReferenceCodeKind = Schema.Literals(referenceCodeKinds);
export type ReferenceCodeKind = typeof ReferenceCodeKind.Type;

/** A unit of sale or purchase: what it measures and how many it prices per (THO = 1000). */
export const UnitAttributes = Schema.Struct({
  /** What it measures. `pcent` is a percentage (of a price or quantity), as OrderlineBOX has it. */
  unitType: Schema.Literals(["quantity", "measure", "weight", "volume", "pallet", "pcent"]),
  /** Quantity one price covers: 1 each, 100, 1000. 0 = a lot price for the whole line. */
  perValue: NonNegative,
});

/** A tax rate, percent of the price before tax. */
const TaxRatePct = NonNegativeUpTo(100);

/** One tax inside a combined tax code, printed on its own line (GST and PST in BC). */
export const TaxComponent = Schema.Struct({
  /** Printed name: "GST", "PST". */
  name: Schema.NonEmptyString,
  ratePct: TaxRatePct,
  /** The registration number printed with it, e.g. the GST/HST business number. */
  registrationNo: Schema.optionalKey(Schema.String),
});
export type TaxComponent = typeof TaxComponent.Type;

/**
 * A sales or purchase tax rate. A combined code (GST + PST) lists its `components`, whose
 * rates add up to `ratePct`; invoices print each component's tax on its own line.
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

/** Free text, trimmed and not blank: a ledger account or other code typed by hand. */
const TrimmedText = Schema.Trimmed.check(Schema.isNonEmpty());

/**
 * A customer classification with its target margin range and the nominal (ledger) code its
 * sales post to. The nominal is free text: the ledger lives in QuickBooks, so RL One has no
 * chart of accounts to pick it from (docs/departures.md, "Supplier buyers, nominal
 * codes and order addresses").
 */
export const ClassificationAttributes = Schema.Struct({
  marginFromPct: Schema.Number,
  marginToPct: Schema.Number,
  nominal: Schema.optionalKey(TrimmedText),
});

/** A pallet type and what an empty one weighs, in kilograms. */
export const PalletTypeAttributes = Schema.Struct({
  weightKg: Schema.optionalKey(NonNegative),
});

/**
 * A warehouse. Exactly one active warehouse is the default (`isDefault`); marking another
 * moves the flag, and the server never leaves the warehouses without one.
 */
export const WarehouseAttributes = Schema.Struct({
  isDefault: Schema.optionalKey(Schema.Boolean),
});

/**
 * A stock location. `customerCode` makes it a customer location: a site of that customer's
 * own where RL keeps the customer's finished stock (OrderlineBOX `PCKt019`, `PCKp048`). It
 * holds only that customer's finished parts; automatic despatch and invoice picking never take
 * stock from it, and it stays in RL's stock valuation (docs/departures.md, "Customer
 * locations are RL's stock at the customer").
 */
export const LocationAttributes = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
});

/**
 * A cost centre: its default stock location, the costing percentages OrderlineBOX keeps on it
 * (material, overhead and subcontract uplifts), its daily order-intake and despatch budgets
 * (CAD), and whether it is the default cost centre (one at most, as for warehouses).
 */
export const CostCentreAttributes = Schema.Struct({
  isDefault: Schema.optionalKey(Schema.Boolean),
  /** A `location` code; checked against the active stock locations. */
  locationCode: Schema.optionalKey(Code),
  materialPct: Schema.optionalKey(NonNegative),
  overheadPct: Schema.optionalKey(NonNegative),
  subcontractPct: Schema.optionalKey(NonNegative),
  dailyOrderBudget: Schema.optionalKey(NonNegative),
  dailyDespatchBudget: Schema.optionalKey(NonNegative),
});

/**
 * An operation code's flags: its time is entered by hand rather than timed (`manualTime`),
 * several can be booked at once (`multiOp`), it is done by a supplier (`outsideProcess`).
 * OrderlineBOX's "password required" flag is not kept: RL One has no screen passwords
 * (docs/departures.md, "Fixed roles, not security groups").
 */
export const OperationCodeAttributes = Schema.Struct({
  manualTime: Schema.optionalKey(Schema.Boolean),
  multiOp: Schema.optionalKey(Schema.Boolean),
  outsideProcess: Schema.optionalKey(Schema.Boolean),
});

/**
 * An outside process: up to three expense (nominal) codes its purchases post to. Which
 * suppliers do it, at what cost, are its contracts (`listOutsideProcessContracts`).
 */
export const OutsideProcessAttributes = Schema.Struct({
  expenseCodes: Schema.optionalKey(Schema.Array(TrimmedText).check(Schema.isMaxLength(3))),
});

/**
 * A CRM task type: OrderlineBOX's "Initial Default Task?" (`defaulttask`). The task type
 * marked so is the one raised to follow a quote up when it is sent (`QuoteRepo.raiseFollowUp`);
 * at most one is marked, and marking one clears the others. With none marked, the follow-up
 * takes the task type in the quoting settings.
 */
export const CrmTaskTypeAttributes = Schema.Struct({
  defaultTask: Schema.optionalKey(Schema.Boolean),
});

/**
 * An income account: an account in QuickBooks that sales are charged to, as accounting keys
 * it (the code is its number or name there, the description what it is). Invoice lines carry
 * one; accounting keys each line to it. Exactly one active account is the default (`isDefault`),
 * which any line with no account of its own, and none from the map (`IncomeAccountRule`), is
 * charged to. RL One keeps no
 * chart of accounts of its own: accounting adds the accounts it uses
 * (docs/finance.md, "Income accounts and charge items").
 */
export const IncomeAccountAttributes = Schema.Struct({
  isDefault: Schema.optionalKey(Schema.Boolean),
});

/**
 * A charge item (a `charge_type` code): something billed that is not a part, such as an admin
 * fee, a tariff charge or freight, as QuickBooks and Sage keep service items. Picked on a manual
 * invoice line, it fills the line's description, price, unit and tax code, and charges the line
 * to its income account. Each value is optional; the line's own values win.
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
   * The one-time charges of a quote that become this item when the quote is made an order. One
   * item has each kind: saving a kind here takes it off the item that had it.
   */
  quoteCharges: Schema.optionalKey(Schema.Array(Schema.Literals(quoteChargeKinds))),
});
export type ChargeTypeAttributes = typeof ChargeTypeAttributes.Type;

/**
 * A supplier charge: something a supplier bills that is not goods received (freight, a tariff, a
 * setup), with the expense account accounting keys it to. Picked on a supplier invoice's charge,
 * it fills the description and the account. Free text, as every expense account here is.
 */
export const SupplierChargeAttributes = Schema.Struct({
  nominal: Schema.optionalKey(TrimmedText),
});

/** The kinds where exactly one active code is the default (`isDefault`). */
export const singleDefaultKinds: ReadonlyArray<ReferenceCodeKind> = [
  "warehouse",
  "cost_centre",
  "income_account",
];

/**
 * The code tables accounting keeps as well as whoever edits setup: staff with
 * `invoicing.edit` may add, change and retire these codes on Setup > Codes.
 */
export const invoicingCodeKinds: ReadonlyArray<ReferenceCodeKind> = [
  "income_account",
  "charge_type",
  "supplier_charge",
];

/** A delivery code or transport zone with its delivery price per unit. */
export const DeliveryPriceAttributes = Schema.Struct({
  price: Schema.optionalKey(NonNegative),
  /** Unit code the price is per (e.g. "PAL"); must be an active unit code. */
  priceUnit: Schema.optionalKey(Code),
});

/**
 * A rep: the email and phone printed with their name on the customer's copy of a quote, so the
 * customer knows who to ask, and the percentage of their commission base they are paid
 * (`salesByRep`; `commissionPct` is left out for staff without `periods.close`). All optional.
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

/** Attributes of kinds that carry none in particular: any JSON object. */
export const LooseAttributes = Schema.Record(Schema.String, Schema.Unknown);

/** The attribute schema `upsertReferenceCode` checks each kind against. */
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
   * Kind-specific values; see `referenceAttributesSchema`. A delivery price is left out for
   * staff without `prices.view`, and a classification's margins and a cost centre's costing
   * percentages without `costs.view`, and a rep's commission without `periods.close`.
   */
  attributes: LooseAttributes,
  sortOrder: Schema.Int,
  active: Schema.Boolean,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
}) {}

/** A document number series and the number it hands out next. */
export class NumberSequence extends Schema.Class<NumberSequence>("NumberSequence")({
  name: Schema.String,
  nextValue: PositiveInt,
  /** The last number the series may hand out, so it never runs into another; null = none. */
  maxValue: Schema.NullOr(PositiveInt),
}) {}

/**
 * A supplier who does an outside process, at a cost per unit (OrderlineBOX `WIPm007l`). At
 * most one supplier per process is preferred. `cost` is null for staff without `costs.view`.
 */
export class OutsideProcessContract extends Schema.Class<OutsideProcessContract>(
  "OutsideProcessContract",
)({
  processCode: Code,
  supplierCode: AccountCode,
  supplierName: Schema.String,
  /** Per `unitCode`, in the supplier's currency. */
  cost: Schema.NullOr(NonNegative),
  /** The supplier's currency. */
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
 * Lead times (OrderlineBOX PCKs014), kept with the system parameters: the days added to today
 * to propose the due date of a new sales order line (`salesDays`) and of a purchase order line
 * entered without one (`purchaseDays`). 0 proposes nothing, as at RL Packaging.
 */
export class LeadTimes extends Schema.Class<LeadTimes>("LeadTimes")({
  salesDays: Schema.Int,
  purchaseDays: Schema.Int,
  updatedAt: Schema.Date,
}) {}

/**
 * How a new order is filled in before anyone changes it, kept with the system parameters.
 * `sendForBoardDecision`: its jobs that need board are ticked to go to whoever decides where the
 * board comes from (Board decisions), on order entry and when a quote is converted.
 */
export class OrderEntrySettings extends Schema.Class<OrderEntrySettings>("OrderEntrySettings")({
  sendForBoardDecision: Schema.Boolean,
}) {}

/** The tax code goods delivered to one province take (Setup > Tax by province). */
export class ProvinceTaxCode extends Schema.Class<ProvinceTaxCode>("ProvinceTaxCode")({
  place: Schema.Literals(taxPlaces),
  /** Null: none set, so goods sent there take the customer's code, with a warning. */
  taxCode: Schema.NullOr(Code),
  updatedAt: Schema.Date,
  updatedBy: Schema.NullOr(Schema.String),
}) {}

/**
 * The tax code goods delivered to a place take when the address has none of its own, and why:
 *
 * - `customer`: the customer's; the place is in its billing province, or one is not known.
 * - `exempt`: the customer's 0% code, which goes with it anywhere in its own country.
 * - `province`: the province's, from Setup.
 * - `none`: Setup has none for the place, so the customer's; staff should check it.
 */
export const ShipToTax = Schema.Struct({
  taxCode: Schema.NullOr(Schema.String),
  basis: Schema.Literals(["customer", "exempt", "province", "none"]),
  /** What is wrong with that code there (`taxProblems`); null when nothing is. */
  problem: Schema.NullOr(Schema.Literals(taxProblems)),
  /** The code Setup > Tax by province has for the place; null when it has none. */
  placeTaxCode: Schema.NullOr(Schema.String),
});
export type ShipToTax = typeof ShipToTax.Type;

/**
 * A due date to suggest: `days` calendar days from `from`, the sales lead time when left out.
 * Days the plant is shut by date on the production calendar (closures and holidays) are not
 * counted, and the answer is a day it is open.
 */
export const ProposedDueDateInput = Schema.Struct({
  from: IsoDate,
  days: Schema.optionalKey(LeadDays),
  /** A lead time given to a customer, in the days the plant works; in place of `days`. */
  workingDays: Schema.optionalKey(LeadDays),
});
export type ProposedDueDateInput = typeof ProposedDueDateInput.Type;

/** `from` plus `days` calendar days, as an ISO date. */
export const addLeadDays = (from: string, days: number): string => {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Records that still take a code: how many, and what they are called. */
export const ReferenceCodeUse = Schema.Struct({
  one: Schema.String,
  many: Schema.String,
  count: Schema.Int,
});
export type ReferenceCodeUse = typeof ReferenceCodeUse.Type;

export class ReferenceRpcs extends RpcGroup.make(
  /**
   * Codes of one kind by sort order, active only unless `includeInactive`. All of them unless
   * `limit` is given: a picker that left codes out would hide them.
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
   * Add a code or change one. Omitted fields keep their value (new codes get defaults).
   * `attributes` replaces the stored attributes and must match the kind's schema; an
   * attribute the caller may not see (a price or margin) keeps its stored value. Staff with
   * `invoicing.edit` but not `setup.edit` may change only `invoicingCodeKinds` (`Forbidden`).
   */
  Rpc.make("upsertReferenceCode", {
    payload: {
      kind: ReferenceCodeKind,
      code: Code,
      /** Adding a code: refused when the table has it already, so it can't write over that one. */
      create: Schema.optionalKey(Schema.Boolean),
      description: Schema.optionalKey(Schema.String),
      attributes: Schema.optionalKey(LooseAttributes),
      /**
       * The attributes the form opened with: an attribute still the same in `attributes` keeps
       * what is saved now, so two people changing different ones don't undo each other.
       */
      seenAttributes: Schema.optionalKey(LooseAttributes),
      sortOrder: Schema.optionalKey(WholeNumber),
    },
    success: ReferenceCode,
    error: Schema.Union([ValidationFailed, Forbidden]),
  }),
  /**
   * What still uses a code, most first, for the warning before it is retired: accounts,
   * addresses, items, setup and open documents. History isn't counted.
   */
  Rpc.make("referenceCodeUses", {
    payload: { kind: ReferenceCodeKind, code: Code },
    success: Schema.Array(ReferenceCodeUse),
  }),
  /**
   * Retire (`active: false`) or restore a code. Codes are never deleted. As for
   * `upsertReferenceCode`, `invoicing.edit` alone reaches only `invoicingCodeKinds`.
   */
  Rpc.make("setReferenceCodeActive", {
    payload: { kind: ReferenceCodeKind, code: Code, active: Schema.Boolean },
    success: ReferenceCode,
    error: Schema.Union([NotFound, Forbidden]),
  }),
  /** The supplier contracts of one outside process, or of all; preferred first. */
  Rpc.make("listOutsideProcessContracts", {
    payload: { processCode: Schema.optionalKey(Code) },
    success: Schema.Array(OutsideProcessContract),
  }),
  /**
   * Add or change a supplier's contract for an outside process. The process, the supplier
   * and the unit must be active.
   */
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
  /** Setup > Tax by province: every row, in `taxPlaces` order. */
  Rpc.make("listProvinceTaxCodes", {
    success: Schema.Array(ProvinceTaxCode),
  }),
  /** Change the tax code of the places given; the others keep theirs. Codes must be active. */
  Rpc.make("saveProvinceTaxCodes", {
    payload: {
      codes: Schema.NonEmptyArray(
        Schema.Struct({ place: Schema.Literals(taxPlaces), taxCode: Schema.NullOr(Code) }),
      ),
    },
    success: Schema.Array(ProvinceTaxCode),
    error: UnknownReference,
  }),
  /**
   * What a customer's goods are taxed at when delivered somewhere, and whether that code fits
   * the place. `taxCode`: the delivery address's own, which wins and is only checked for a rate.
   */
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
  /**
   * Raise the next number of a series (to continue imported numbers). Never lowers,
   * and never past the series' `maxValue`.
   */
  Rpc.make("setNumberSequence", {
    payload: { name: Schema.String, nextValue: PositiveInt },
    success: NumberSequence,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
).middleware(Authentication) {}
