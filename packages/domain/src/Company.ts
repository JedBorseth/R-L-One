import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { Authentication, Forbidden } from "./Auth.ts";
import { ValidationFailed } from "./Common.ts";
import { PrepayOrders } from "./Customer.ts";

/**
 * RL Packaging's own details, printed on invoices, credit notes and despatch notes: one
 * record, edited on Setup > Company.
 */

/** A tax registration printed on documents, e.g. GST and its business number. */
export const TaxRegistration = Schema.Struct({
  /** "GST", "PST", "QST". */
  name: Schema.NonEmptyString,
  number: Schema.NonEmptyString,
});
export type TaxRegistration = typeof TaxRegistration.Type;

const companyFields = {
  name: Schema.NonEmptyString,
  addressLines: Schema.Array(Schema.String).check(Schema.isMaxLength(4)),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String,
  phone: Schema.String,
  email: Schema.String,
  taxRegistrations: Schema.Array(TaxRegistration).check(Schema.isMaxLength(6)),
};

/** How customers pay: bank details, who cheques are payable to. Printed under "Remit to". */
const PaymentInstructions = Schema.String.check(Schema.isMaxLength(500));

/** A line printed on invoices for goods going to the United States; "" prints nothing. */
const InvoiceMark = Schema.String.check(Schema.isMaxLength(200));

/** Invoiced goods per labour hour the plant aims for (the morning numbers), CAD. */
const RevenueTarget = Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }));

/** The most extra stock board that can be chosen for a job, percent, and the standard's limit. */
export const MAX_BOARD_OVERAGE_PCT = 10;

/** Extra stock sheets issued to a job beyond what it needs, percent. */
export const BoardOveragePct = Schema.Number.check(
  Schema.isBetween({ minimum: 0, maximum: MAX_BOARD_OVERAGE_PCT }),
);

export const CompanySettings = Schema.Struct({
  ...companyFields,
  paymentInstructions: Schema.String,
  /**
   * Printed by themselves on an invoice for goods going to the United States: where they were
   * made ("Product of Canada"), for goods whose origin is Canada, and by whom ("Manufactured
   * by …"), for goods made here (docs/departures.md, "Invoices to the United States").
   */
  usInvoiceOrigin: Schema.String,
  usInvoiceMaker: Schema.String,
  /** Null until set, and for staff without `prices.view`. */
  revenuePerLabourHourTarget: Schema.NullOr(Schema.Number),
  /**
   * Stock board is issued to a job with this many percent more sheets than it needs, rounded
   * up, unless the person issuing chooses another percent (docs/departures.md, "Stock board is
   * issued with an overage"). 5 unless changed.
   */
  stockBoardOveragePct: Schema.Number,
  /**
   * How far a job's good and scrap may be from what its board should give, percent, before
   * booking its last to stock or reconciling it asks why (`CloseOut.ts`). 5 unless changed.
   */
  yieldTolerancePct: Schema.Number,
  /**
   * Ink to order flags an ink whose on hand was not counted in this many days
   * (`DEFAULT_INK_COUNT_DAYS`, 30, unless changed).
   */
  inkCountDays: Schema.Int,
  /**
   * How many of its first orders a customer pays for before they ship once it is put on pro forma,
   * unless it is given its own number (`Customer.prepayOrders`). 2 unless changed.
   */
  prepayOrdersDefault: PrepayOrders,
  updatedAt: Schema.Date,
});
export type CompanySettings = typeof CompanySettings.Type;

/**
 * What to change in the company's details: a field left out keeps what is saved, so two people
 * changing different fields don't undo each other.
 */
export const UpdateCompanySettingsPayload = Schema.Struct({
  ...companyFields,
  paymentInstructions: PaymentInstructions,
  usInvoiceOrigin: InvoiceMark,
  usInvoiceMaker: InvoiceMark,
  /** Null clears it. */
  revenuePerLabourHourTarget: Schema.NullOr(RevenueTarget),
  stockBoardOveragePct: BoardOveragePct,
  yieldTolerancePct: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 50 })),
  inkCountDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 })),
  prepayOrdersDefault: PrepayOrders,
}).mapFields(Struct.map(Schema.optionalKey));
export type UpdateCompanySettingsPayload = typeof UpdateCompanySettingsPayload.Type;

export class CompanyRpcs extends RpcGroup.make(
  Rpc.make("getCompanySettings", {
    success: CompanySettings,
  }),
  /** Changes the fields given. `company.tax` alone may change only `taxRegistrations`. */
  Rpc.make("updateCompanySettings", {
    payload: UpdateCompanySettingsPayload,
    success: CompanySettings,
    error: Schema.Union([ValidationFailed, Forbidden]),
  }),
).middleware(Authentication) {}
