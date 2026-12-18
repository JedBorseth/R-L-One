import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { ValidationFailed } from "./Common.ts";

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
  updatedAt: Schema.Date,
});
export type CompanySettings = typeof CompanySettings.Type;

export const UpdateCompanySettingsPayload = Schema.Struct({
  ...companyFields,
  /** Omitted keeps the instructions already saved. */
  paymentInstructions: Schema.optionalKey(PaymentInstructions),
  /** Omitted keeps the target already saved; null clears it. */
  revenuePerLabourHourTarget: Schema.optionalKey(Schema.NullOr(RevenueTarget)),
  /** Omitted keeps the percentage already saved. */
  stockBoardOveragePct: Schema.optionalKey(BoardOveragePct),
  /** Omitted keeps the tolerance already saved. */
  yieldTolerancePct: Schema.optionalKey(
    Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 50 })),
  ),
});
export type UpdateCompanySettingsPayload = typeof UpdateCompanySettingsPayload.Type;

export class CompanyRpcs extends RpcGroup.make(
  Rpc.make("getCompanySettings", {
    success: CompanySettings,
  }),
  /** Replaces the whole record. */
  Rpc.make("updateCompanySettings", {
    payload: UpdateCompanySettingsPayload,
    success: CompanySettings,
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
