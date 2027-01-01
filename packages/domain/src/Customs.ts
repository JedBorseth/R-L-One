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

const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

/** "the United States", "Mexico". */
const withArticle = (country: string) =>
  /^(United |Netherlands|Philippines)/.test(country) ? `the ${country}` : country;

/**
 * What an invoice for goods going to the United States says of an item: where it is made and by
 * whom. The company's own wording speaks for goods made in Canada, and for goods made here; an
 * item made elsewhere names its country, and one whose origin nobody knows says nothing.
 */
export const originMarks = (
  item: { readonly originCountry: string | null; readonly boughtIn: boolean },
  wording: { readonly usInvoiceOrigin: string; readonly usInvoiceMaker: string },
): ReadonlyArray<string> => {
  const origin = originOf(item);
  return [
    origin === null
      ? ""
      : origin === "CA"
        ? wording.usInvoiceOrigin
        : `Product of ${withArticle(countryNames.of(origin) ?? origin)}`,
    item.boughtIn ? "" : wording.usInvoiceMaker,
  ].filter((mark) => mark.trim() !== "");
};

const cents = (value: number) => Math.round(value * 100);

/**
 * One piece's share of goods sold for one sum, to 3 decimals, or as many more (7 at most) as it
 * takes for the pieces at that price to come to the sum: $450 over 700 pieces is 0.64286 each.
 */
export const lotUnitValue = (value: number, quantity: number): number => {
  if (quantity === 0) return 0;
  const rounded = [3, 4, 5, 6, 7].map((places) => Number((value / quantity).toFixed(places)));
  return rounded.find((each) => cents(each * quantity) === cents(value)) ?? value / quantity;
};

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
   * What one piece is billed at, surcharge and discount included, or the order's price when no
   * invoice bills it; where no one price fits, as for a lot, the value over the pieces
   * (`lotUnitValue`). Null for staff without `prices.view`.
   */
  unitValue: Schema.NullOr(Schema.Number),
  /**
   * What the customer is billed for the goods shipped; a lot price counts by the share of the lot
   * shipped. Null for staff without `prices.view`.
   */
  value: Schema.NullOr(Schema.Number),
});
export type CustomsLine = typeof CustomsLine.Type;

/** What a BOL's commercial invoice for customs says. */
export const DespatchCustoms = Schema.Struct({
  destinationCountry: Country,
  /** The customer's tax number, who imports the goods; "" when nobody recorded it. */
  importerTaxNo: Schema.optionalKey(Schema.String),
  /** The orders' currency; every value is in it. */
  currencyCode: Schema.String,
  lines: Schema.Array(CustomsLine),
  /** The lines' values added up; null for staff without `prices.view`. */
  total: Schema.NullOr(Schema.Number),
});
export type DespatchCustoms = typeof DespatchCustoms.Type;
