import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import { AccountCode, Code } from "./Common.ts";
import { SpecStatus } from "./Spec.ts";

/**
 * OrderlineBOX's Special Routines menu, each a CSV file Excel opens: `PCKs011` Export
 * Specifications, `SOPs016` Export Customer Contacts, `PCKs023` Export Supplier Contacts and
 * `PCKs027` Export Marketing Campaign Data. Every current item's latest version is exported, one
 * row per quantity break: selling prices are blank without `prices.view`, and costs are never
 * exported. Marketing contacts leave out those excluded from mailshots and accounts marked no
 * further contact. The customer exports hold contact details, so they also need `contacts.view`
 * (`Forbidden`). The text comes from `csvOf` (Csv.ts); the browser saves it with a byte-order mark.
 */

export class CsvFile extends Schema.Class<CsvFile>("CsvFile")({
  filename: Schema.String,
  csv: Schema.String,
  rows: Schema.Int,
}) {}

export const ExportSpecificationsInput = Schema.Struct({
  /** OrderlineBOX's only filter. */
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(SpecStatus),
});
export type ExportSpecificationsInput = typeof ExportSpecificationsInput.Type;

export const ExportCustomerContactsInput = Schema.Struct({
  /** As name and email ("Export Email Addresses Only?"). */
  emailOnly: Schema.optionalKey(Schema.Boolean),
  /** One row each ("Export Accounts With no Contacts Only?"). */
  withoutContactsOnly: Schema.optionalKey(Schema.Boolean),
  activeOnly: Schema.optionalKey(Schema.Boolean),
});
export type ExportCustomerContactsInput = typeof ExportCustomerContactsInput.Type;

export const ExportSupplierContactsInput = Schema.Struct({
  activeOnly: Schema.optionalKey(Schema.Boolean),
});
export type ExportSupplierContactsInput = typeof ExportSupplierContactsInput.Type;

/** OrderlineBOX B, P and C. */
export const MarketingAccountType = Schema.Literals(["both", "prospect", "customer"]);
export type MarketingAccountType = typeof MarketingAccountType.Type;

export const ExportMarketingContactsInput = Schema.Struct({
  /** Defaults to `both`. */
  accountType: Schema.optionalKey(MarketingAccountType),
  sectorCode: Schema.optionalKey(Code),
  /** With a lapsed reason recorded. */
  lapsedOnly: Schema.optionalKey(Schema.Boolean),
});
export type ExportMarketingContactsInput = typeof ExportMarketingContactsInput.Type;

export class SpecialExportRpcs extends RpcGroup.make(
  Rpc.make("exportSpecifications", {
    payload: ExportSpecificationsInput,
    success: CsvFile,
  }),
  Rpc.make("exportCustomerContacts", {
    payload: ExportCustomerContactsInput,
    success: CsvFile,
    error: Forbidden,
  }),
  Rpc.make("exportSupplierContacts", {
    payload: ExportSupplierContactsInput,
    success: CsvFile,
  }),
  Rpc.make("exportMarketingContacts", {
    payload: ExportMarketingContactsInput,
    success: CsvFile,
    error: Forbidden,
  }),
).middleware(Authentication) {}
