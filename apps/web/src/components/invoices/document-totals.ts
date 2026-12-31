import {
  chargedTaxes,
  type InvoiceLine,
  type ReferenceCode,
  roundMoney,
  taxOnTotal,
  toCents,
} from "@rl-one/domain";
import { taxCodeAttributes } from "./tax-codes";

/** A line as a form has it, in dollars. */
export interface DocumentLine {
  /** NaN while a box it comes from can't be read. */
  readonly goods: number;
  readonly taxCode: string | null;
  readonly ratePct: number;
  /** Its tax stays as it is (a deposit taken off, a line already credited). */
  readonly fixedTax?: number | undefined;
  /** The most tax it can take: on a credit note, what is left to credit. */
  readonly mostTax?: number | undefined;
}

const dollars = (cents: number) => cents / 100;
const cents = (value: number | undefined) => (value === undefined ? undefined : toCents(value));

/**
 * An invoice's or credit note's goods and tax as the server will work them out: each tax on the
 * total it is charged on (`taxOnTotal`). Both are NaN, which shows as a dash, while a line can't be
 * read: a total that left it out would look like the real one.
 */
export const documentTotals = (
  taxCodes: ReadonlyArray<ReferenceCode>,
  lines: ReadonlyArray<DocumentLine>,
): { readonly goods: number; readonly tax: number } => {
  if (lines.some((line) => Number.isNaN(line.goods))) return { goods: Number.NaN, tax: Number.NaN };
  const taxes = taxOnTotal(
    lines.map((line) => {
      const code = taxCodes.find((c) => c.code === line.taxCode);
      return {
        taxCode: line.taxCode,
        ratePct: line.ratePct,
        taxes: chargedTaxes(
          code && { name: code.description, attributes: taxCodeAttributes(code) },
          line.ratePct,
        ),
        goods: toCents(line.goods),
        fixedTax: cents(line.fixedTax),
        mostTax: cents(line.mostTax),
      };
    }),
  );
  return {
    goods: dollars(lines.reduce((sum, line) => sum + toCents(line.goods), 0)),
    tax: dollars(taxes.reduce((sum, tax) => sum + tax, 0)),
  };
};

/** A money total for display: null, a dash, while it can't be worked out. */
export const known = (value: number) => (Number.isNaN(value) ? null : value);

/**
 * What a line bills at another quantity or price, as the server works it out (`priced_value`): a
 * charge is its quantity times its price, none of a lot is nothing, and a lot's price is its
 * price whatever the quantity (`perValue` 0).
 */
export const billedGoods = (
  line: Pick<InvoiceLine, "isCharge" | "plussagePct" | "discountPct">,
  quantity: number,
  price: number,
  perValue: number,
) =>
  roundMoney(
    line.isCharge
      ? quantity * price
      : (quantity === 0 ? 0 : perValue === 0 ? price : (quantity / perValue) * price) *
          (1 + line.plussagePct / 100) *
          (1 - line.discountPct / 100),
  );
