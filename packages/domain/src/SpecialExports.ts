import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import { AccountCode, Code } from "./Common.ts";
import { SpecStatus } from "./Spec.ts";

/**
 * The exports on OrderlineBOX's Special Routines menu, each a CSV file Excel opens:
 *
 * - `exportSpecifications` (`PCKs011` Export Specifications): every current item, latest
 *   version, one row per quantity break. Selling prices are blank without `prices.view`;
 *   costs are never exported.
 * - `exportCustomerContacts` (`SOPs016` Export Customer Contacts): customer and prospect
 *   contacts, or only those with an email, or only the accounts with no contacts.
 * - `exportSupplierContacts` (`PCKs023` Export Supplier Contacts).
 * - `exportMarketingContacts` (`PCKs027` Export Marketing Campaign Data): contacts to mail,
 *   by account type, sector and lapsed accounts; it leaves out contacts excluded from
 *   mailshots and accounts marked no further contact.
 *
 * The customer exports hold contact details, so they also need `contacts.view` (`Forbidden`).
 * The text comes from `csvOf` (Csv.ts); the browser saves it with a byte-order mark.
 */

/** A CSV file to save: its suggested name, its text, and how many data rows it holds. */
export class CsvFile extends Schema.Class<CsvFile>("CsvFile")({
  filename: Schema.String,
  csv: Schema.String,
  rows: Schema.Int,
}) {}

export const ExportSpecificationsInput = Schema.Struct({
  /** One customer's items only (OrderlineBOX's only filter). */
  customerCode: Schema.optionalKey(AccountCode),
  /** Items whose latest version has this status. */
  status: Schema.optionalKey(SpecStatus),
});
export type ExportSpecificationsInput = typeof ExportSpecificationsInput.Type;

export const ExportCustomerContactsInput = Schema.Struct({
  /** Only contacts with an email address, as name and email ("Export Email Addresses Only?"). */
  emailOnly: Schema.optionalKey(Schema.Boolean),
  /** Only the accounts with no contacts, one row each ("Export Accounts With no Contacts Only?"). */
  withoutContactsOnly: Schema.optionalKey(Schema.Boolean),
  /** Leave out inactive accounts (they are included by default, as OrderlineBOX does). */
  activeOnly: Schema.optionalKey(Schema.Boolean),
});
export type ExportCustomerContactsInput = typeof ExportCustomerContactsInput.Type;

export const ExportSupplierContactsInput = Schema.Struct({
  /** Leave out inactive suppliers. */
  activeOnly: Schema.optionalKey(Schema.Boolean),
});
export type ExportSupplierContactsInput = typeof ExportSupplierContactsInput.Type;

/** Which accounts a campaign goes to (OrderlineBOX B, P and C). */
export const MarketingAccountType = Schema.Literals(["both", "prospect", "customer"]);
export type MarketingAccountType = typeof MarketingAccountType.Type;

export const ExportMarketingContactsInput = Schema.Struct({
  /** Defaults to `both`. */
  accountType: Schema.optionalKey(MarketingAccountType),
  /** Accounts in this sector (a `sector` code). */
  sectorCode: Schema.optionalKey(Code),
  /** Only lapsed accounts: those with a lapsed reason recorded. */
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
