import {
  type BoardPriceBand,
  BoardPriceBandRow,
  type PriceCurrency,
  preferredBoardSupplier,
  type QuotingSetup,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";
import { boardSupplierRules } from "./BoardSupplierRules.ts";
import { bandsIn, buyingRates } from "./buyingRate.ts";
import { lastPaidPrices } from "./lastPaid.ts";
import { PRICE_BOOK_CODE, priceBookBands } from "./priceBookBands.ts";

const TermsFields = {
  supplierCode: Schema.String,
  supplierName: Schema.String,
  currencyCode: Schema.String,
  minMsf: Schema.Number,
  smallOrderPremium: Schema.NullOr(Schema.Number),
  breaksPerOrder: Schema.Boolean,
  leadDays: Schema.NullOr(Schema.Number),
  coverWeeks: Schema.NullOr(Schema.Number),
  maxCoverWeeks: Schema.NullOr(Schema.Number),
};
/** `TermsFields`, from supplier `su`. */
const TERMS = `su.code AS "supplierCode", su.name AS "supplierName",
  su.currency_code AS "currencyCode",
  su.board_min_msf::float8 AS "minMsf",
  su.board_small_order_premium::float8 AS "smallOrderPremium",
  su.board_breaks_per_order AS "breaksPerOrder", su.board_lead_days AS "leadDays",
  su.board_cover_weeks::float8 AS "coverWeeks",
  su.board_max_cover_weeks::float8 AS "maxCoverWeeks"`;
const readTerms = rowsOf(TermsFields);
const readSellers = rowsOf({
  ...TermsFields,
  materialId: Schema.Int,
  supplierRef: Schema.String,
  /** The currency its prices for the grade are kept in, usually its own. */
  priceCurrencyCode: Schema.String,
  tolerancePct: Schema.Number,
  bands: Schema.Array(BoardPriceBandRow),
  /** The active price book linked to the supplier: it prices a grade with no bands of its own. */
  priceBookCode: Schema.NullOr(Schema.String),
});

/** The price bands (`BoardPriceBandRow`) of supplier price `sm`. */
export const PRICE_BANDS = `coalesce((
  SELECT json_agg(json_build_object('fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
           'pricePerMsf', b.price_per_msf::float8) ORDER BY b.from_ft2)
  FROM supplier_material_price_bands b WHERE b.supplier_material_id = sm.id), '[]'::json)`;

/** Board terms of the suppliers named, whether or not they sell the grade. */
export const supplierTerms = (sql: SqlClient.SqlClient, codes: ReadonlyArray<string>) =>
  codes.length === 0
    ? Effect.succeed([])
    : sql`SELECT ${sql.literal(TERMS)} FROM suppliers su WHERE su.code IN ${sql.in(codes)}`.pipe(
        readTerms,
      );

/** A sheet of board to price. */
interface Sheet {
  readonly materialId: number;
  readonly grade: string;
  readonly fluteCode: string | null;
  readonly width16ths: number;
  readonly length16ths: number;
}

/**
 * Who sells these grades, as Board to order and the stock sheets' re-order both price them: in
 * the currency each supplier's PO is in, which is its own but for `po`, the PO being added to.
 */
export const boardSuppliers = Effect.fn("boardSuppliers")(function* (
  sql: SqlClient.SqlClient,
  quotingSetup: Effect.Effect<QuotingSetup>,
  materialIds: ReadonlyArray<number>,
  po?: { readonly supplierCode: string; readonly currency: PriceCurrency },
) {
  const rows = yield* sql`
    SELECT sm.material_id AS "materialId", ${sql.literal(TERMS)},
           sm.supplier_ref AS "supplierRef", sm.currency_code AS "priceCurrencyCode",
           su.board_tolerance_pct::float8 AS "tolerancePct",
           ${sql.literal(PRICE_BANDS)} AS bands, ${sql.literal(PRICE_BOOK_CODE)} AS "priceBookCode"
    FROM supplier_materials sm JOIN suppliers su ON su.code = sm.supplier_code
    WHERE sm.material_id IN ${sql.in(materialIds)} AND sm.active AND NOT su.inactive
    ORDER BY su.name
  `.pipe(readSellers);
  const rules = yield* boardSupplierRules(sql, materialIds);
  const rates = yield* buyingRates(sql);
  const suppliers = rows.map((s) => {
    const currency = po?.supplierCode === s.supplierCode ? po.currency : rates(s.currencyCode);
    return {
      ...s,
      ...currency,
      ownCurrency: currency.currencyCode === s.currencyCode,
      bands: bandsIn(s.bands, rates(s.priceCurrencyCode), currency),
    };
  });
  type Seller = (typeof suppliers)[number] & { readonly priceBook?: string };
  // A supplier with no price bands of its own for a grade is priced from its price book
  // (Setup › Board prices), one band per tier for each sheet size.
  const fromBooks = suppliers.some((s) => s.bands.length === 0 && s.priceBookCode !== null);
  const bookBands = fromBooks ? priceBookBands(yield* quotingSetup) : null;
  const lastPaidTo = yield* lastPaidPrices(sql, materialIds);

  /** The suppliers that sell a sheet's grade, with their prices for the sheet. */
  const sellersOf = (sheet: Sheet): ReadonlyArray<Seller> =>
    suppliers
      .filter((s) => s.materialId === sheet.materialId)
      .map((s) => {
        if (s.bands.length > 0 || s.priceBookCode === null || bookBands === null) return s;
        const book = bookBands(sheet, s.priceBookCode);
        const bands = bandsIn<BoardPriceBand>(book.bands, rates(book.currency), s).map(
          (b) => new BoardPriceBandRow(b),
        );
        return bands.length === 0 ? s : { ...s, bands, priceBook: s.priceBookCode };
      });

  /** Which of `sellers` the grade's rules (Setup > Board grades) buy the sheets from first. */
  const byRule = (
    sheets: Sheet & { readonly msf: number; readonly customerCode?: string | null },
    sellers: ReadonlyArray<Seller>,
  ) =>
    preferredBoardSupplier(rules, sheets, (code) => sellers.some((s) => s.supplierCode === code));

  /** What a seller with no price was last paid, in its own currency: not for a PO in another. */
  const lastPaid = (
    s: Pick<Seller, "ownCurrency" | "supplierCode" | "materialId">,
    price: number | null,
  ) => (s.ownCurrency ? lastPaidTo(s.supplierCode, s.materialId, price) : {});

  return { sellersOf, byRule, lastPaid };
});
