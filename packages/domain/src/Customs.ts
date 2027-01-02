import * as Schema from "effect/Schema";
import { Country, RowId } from "./Common.ts";

/**
 * Shipments out of Canada (docs/transport.md, "Cross-border"). The commercial invoice is for the
 * border only: what the customer owes is on the invoice, as for any other shipment.
 */

/** Goods going to `country` leave Canada, so they need customs paperwork. */
export const isCrossBorder = (country: string): boolean => country !== "" && country !== "CA";

/** An item's tariff code; "" when not known. */
export const HsCode = Schema.String.check(Schema.isPattern(/^[0-9.]{0,14}$/));

/** Kept on the item so every version has it. */
export const SpecCustomsFields = {
  hsCode: HsCode,
  /**
   * Null when nobody has said: Canada for an item made here, not known for one bought in
   * (`originOf`).
   */
  originCountry: Schema.NullOr(Country),
};

/** As recorded, else Canada for one made here; null when not known. */
export const originOf = (
  item: { readonly originCountry: string | null } & { readonly boughtIn: boolean },
): string | null => item.originCountry ?? (item.boughtIn ? null : "CA");

const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

/** "the United States", "Mexico". */
const withArticle = (country: string) =>
  /^(United |Netherlands|Philippines)/.test(country) ? `the ${country}` : country;

/**
 * What an invoice for goods going to the United States says of an item. The company's own wording
 * speaks for goods made in Canada, and for goods made here; an item made elsewhere names its
 * country, and one whose origin nobody knows says nothing.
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
 * takes for the pieces to come to the sum: $450 over 700 pieces is 0.64286 each.
 */
export const lotUnitValue = (value: number, quantity: number): number => {
  if (quantity === 0) return 0;
  const rounded = [3, 4, 5, 6, 7].map((places) => Number((value / quantity).toFixed(places)));
  return rounded.find((each) => cents(each * quantity) === cents(value)) ?? value / quantity;
};

/** One line of the BOL. */
export const CustomsLine = Schema.Struct({
  despatchLineId: RowId,
  description: Schema.String,
  quantity: Schema.Number,
  /** "" when the item has none: the page leaves room to write it in. */
  hsCode: Schema.String,
  /** Null when it is not known. */
  originCountry: Schema.NullOr(Country),
  /**
   * What one piece is billed at, surcharge and discount included, or the order's price when no
   * invoice bills it; for a lot, the value over the pieces (`lotUnitValue`). Null without
   * `prices.view`.
   */
  unitValue: Schema.NullOr(Schema.Number),
  /**
   * What the customer is billed for the goods shipped; a lot price by the share of the lot shipped.
   * Null without `prices.view`.
   */
  value: Schema.NullOr(Schema.Number),
});
export type CustomsLine = typeof CustomsLine.Type;

/** A BOL's commercial invoice. */
export const DespatchCustoms = Schema.Struct({
  destinationCountry: Country,
  /** The customer's tax number, who imports the goods; "" when nobody recorded it. */
  importerTaxNo: Schema.optionalKey(Schema.String),
  /** Every value is in it. */
  currencyCode: Schema.String,
  lines: Schema.Array(CustomsLine),
  /** Null without `prices.view`. */
  total: Schema.NullOr(Schema.Number),
});
export type DespatchCustoms = typeof DespatchCustoms.Type;
