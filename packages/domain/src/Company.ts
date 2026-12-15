import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { ValidationFailed } from "./Common.ts";

/**
 * RL Packaging's own details, printed on invoices and credit notes: one record, edited on
 * Setup > Company.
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

export const CompanySettings = Schema.Struct({
  ...companyFields,
  updatedAt: Schema.Date,
});
export type CompanySettings = typeof CompanySettings.Type;

export const UpdateCompanySettingsPayload = Schema.Struct(companyFields);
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
