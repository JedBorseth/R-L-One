/**
 * The stock list `pnpm import:inventory` loads (docs/inventory-import.md): one entry per item
 * of the accounting system, already matched to what it is in RL One. The program that writes
 * it reads live business data, so it and the list stay outside this repository.
 */
import * as Schema from "effect/Schema";

const Text = Schema.String.pipe(Schema.check(Schema.isMinLength(1)));
const Positive = Schema.Number.pipe(Schema.check(Schema.isGreaterThan(0)));
const NotNegative = Schema.Number.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const Sixteenths = Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)));

/** What an entry is in RL One. */
export const StockTarget = Schema.Union([
  /** A part RL One already has (an empty pallet size, say). Never created. */
  Schema.Struct({ kind: Schema.Literal("part"), partNo: Text }),
  /** A board sheet: the part of that grade, width and length, made if there is none. */
  Schema.Struct({
    kind: Schema.Literal("board"),
    /** The board grade as RL One names it. */
    grade: Text,
    /** Lets a grade RL One lacks be added, with this flute. */
    flute: Schema.optionalKey(Text),
    width16ths: Sixteenths,
    length16ths: Sixteenths,
    /** A new part is a stock sheet (any job may use it), not one item's own sheet. */
    stockSheet: Schema.Boolean,
  }),
  /** A chipboard or liner roll, in pounds. Its grade must be in Setup > Roll grades. */
  Schema.Struct({ kind: Schema.Literal("roll"), grade: Text, widthIn: Positive }),
  /**
   * A finished item. Until RL One has an item of that number its stock is held on a part
   * that is no item ("SAGE ZZ1"); a run after the item is made moves it over.
   */
  Schema.Struct({ kind: Schema.Literal("item"), itemNo: Text }),
  /** Anything else bought or kept (tape, corner board): a part named after its number. */
  Schema.Struct({ kind: Schema.Literal("other"), unitCode: Schema.optionalKey(Text) }),
]);
export type StockTarget = typeof StockTarget.Type;

export const StockListItem = Schema.Struct({
  /** The item's number in the accounting system. */
  no: Text,
  description: Schema.String,
  quantity: NotNegative,
  /** Cost of one unit; null when the list has none. */
  unitCost: Schema.NullOr(NotNegative),
  /**
   * The accounts the accounting system has the item on, kept as the item's own
   * (`item_accounts`). Left out: nothing is known of them, and what RL One has stays.
   */
  accounts: Schema.optionalKey(
    Schema.Struct({
      asset: Schema.optionalKey(Schema.String),
      /** Kept only when it is an income account code in RL One. */
      revenue: Schema.optionalKey(Schema.String),
      cost: Schema.optionalKey(Schema.String),
    }),
  ),
  target: StockTarget,
});
export type StockListItem = typeof StockListItem.Type;

export const StockList = Schema.Struct({
  /** The system the list came from: "Sage". Names the parts made for it. */
  source: Text,
  /** The day its quantities were true, YYYY-MM-DD. */
  asOf: Schema.String.pipe(Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))),
  items: Schema.Array(StockListItem),
});
export type StockList = typeof StockList.Type;
