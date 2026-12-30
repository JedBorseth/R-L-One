import * as Schema from "effect/Schema";
import { Country, RowId } from "./Common.ts";

/**
 * Shipments out of Canada (docs/transport.md, "Cross-border"): what marks one, and what its
 * commercial invoice says of the goods. The commercial invoice is for the border only. What the
 * customer owes is on the invoice, as for any other shipment.
 */

/** Whether goods going to `country` leave Canada, so they need customs paperwork. */
export const isCrossBorder = (country: string): boolean => country !== "" && country !== "CA";

/** An item's tariff (HS) code: digits and dots, up to 14 characters; "" when not known. */
export const HsCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9.]{0,14}$/)));

/** What customs asks of an item, kept on the item so every version has it. */
export const SpecCustomsFields = {
  hsCode: HsCode,
  /**
   * Where the goods are made. Null when nobody has said: Canada for an item made here, and not
   * known for one bought in (`originOf`).
   */
  originCountry: Schema.NullOr(Country),
};

/** Where an item is made: as recorded, else Canada for one made here; null when not known. */
export const originOf = (
  item: { readonly originCountry: string | null } & { readonly boughtIn: boolean },
): string | null => item.originCountry ?? (item.boughtIn ? null : "CA");

/** A line of the commercial invoice: one line of the BOL. */
export const CustomsLine = Schema.Struct({
  despatchLineId: RowId,
  description: Schema.String,
  quantity: Schema.Number,
  /** "" when the item has none: the page leaves room to write it in. */
  hsCode: Schema.String,
  /** Null when it is not known (a bought-in item nobody has set). */
  originCountry: Schema.NullOr(Country),
  /**
   * What the goods shipped are worth at the order's price; a lot price counts by the share of
   * the lot shipped. Null for staff without `prices.view`.
   */
  value: Schema.NullOr(Schema.Number),
});
export type CustomsLine = typeof CustomsLine.Type;

/** What a BOL's commercial invoice for customs says. */
export const DespatchCustoms = Schema.Struct({
  destinationCountry: Country,
  /** The orders' currency; every value is in it. */
  currencyCode: Schema.String,
  lines: Schema.Array(CustomsLine),
  /** The lines' values added up; null for staff without `prices.view`. */
  total: Schema.NullOr(Schema.Number),
});
export type DespatchCustoms = typeof DespatchCustoms.Type;
