import {
  boardUse,
  CurrentUser,
  doubtfulCharge,
  doubtfulOvers,
  doubtsAbout,
  doubtsAboutBreak,
  type ItemOnSheets,
  itemOverLayout,
  jobSheetsOf,
  type MaterialIssue,
  NeedsConfirming,
  onRecord,
  type Quote,
  questionOf,
  SANE,
  type SheetSize16ths,
  type SpecDetail,
  tooManyOvers,
  tooManySheets,
  tooMuchForOneLine,
  ValidationFailed,
  type WorksOrder,
} from "@rl-one/domain";
import {
  newlyOver,
  overLayoutDoubt,
  oversWordOf,
  storedOneTime,
  storedOverLayout,
  unpricedColumns,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { purchaseValueSql } from "../purchasing/purchaseValues.ts";
import { LINE_VALUE } from "./LineValue.ts";

/**
 * "Is that right?", asked by the server (docs/surprising-numbers.md): a save that holds a number
 * that is probably a slip is refused with the question, until it comes back with a yes.
 */

/** The questions whoever is saving said yes to; null when no person's save is running. */
export const SaidYes = Context.Reference<ReadonlyArray<string> | null>("rl-one/shared/SaidYes", {
  defaultValue: () => null,
});

/** Refuses the save with `doubts` as one question, unless it was answered yes. */
export const askFirst = Effect.fn("askFirst")(function* (doubts: ReadonlyArray<string>) {
  const said = yield* SaidYes;
  const question = questionOf(doubts);
  if (said === null || question === null || said.includes(question)) return;
  return yield* new NeedsConfirming({ question });
});

/** A line as it stands, with the most and the dearest its item has been on other records. */
interface StandingLine {
  readonly id: number;
  /** What tells lines of the same thing: its item, or the part bought. */
  readonly thing: number | null;
  readonly name: string;
  readonly quantity: number;
  readonly each: number;
  readonly value: number;
  readonly most: number;
  readonly dearest: number;
}

interface StandingCharge {
  readonly what: string;
  readonly amount: number;
}

interface Standing {
  readonly lines: ReadonlyArray<StandingLine>;
  readonly charges: ReadonlyArray<StandingCharge>;
}

const NOTHING: Standing = { lines: [], charges: [] };

/**
 * What a save made surprising: lines and charges that grew past what was there `before` it, so a
 * date changed on a big line never asks again.
 */
const doubtsOf = (before: Standing, after: Standing, seesMoney: boolean) => {
  const lines = after.lines.flatMap((line) => {
    const was = before.lines.find((b) => b.id === line.id);
    const more = was === undefined || line.quantity > was.quantity;
    const dearer = was === undefined || line.each > was.each;
    if (!more && !dearer) return [];
    const same = before.lines.filter(
      (b) => b.id === line.id || (b.thing !== null && b.thing === line.thing),
    );
    return doubtsAbout({
      name: line.name,
      quantity: line.quantity,
      each: seesMoney ? line.each : null,
      value: seesMoney ? line.value : null,
      // Only what went up is held against what there was.
      most: more
        ? onRecord(line.most, Math.max(0, ...same.map((b) => b.quantity)), SANE.quantity)
        : line.quantity,
      dearest: dearer
        ? onRecord(line.dearest, Math.max(0, ...same.map((b) => b.each)), SANE.priceEach)
        : line.each,
    });
  });
  const left = before.charges.map((c) => c.amount);
  const charges = after.charges.flatMap(({ what, amount }) => {
    const kept = left.indexOf(amount);
    if (kept >= 0) {
      left.splice(kept, 1);
      return [];
    }
    return (seesMoney ? doubtfulCharge(what, amount) : null) ?? [];
  });
  return [...lines, ...charges];
};

/** Refuses a line whose quantity and price each pass, but together can't be meant. */
const refuseTooMuch = (standing: Standing) =>
  Effect.forEach(
    standing.lines,
    (line) => {
      const why = tooMuchForOneLine(line.quantity, line.each, line.value);
      return why === null ? Effect.void : new ValidationFailed({ message: why });
    },
    { discard: true },
  );

/**
 * Runs `save`, then asks about what it made of the records `read` reads: a refusal undoes the
 * save, whose transaction it is in (`asActor`). `before` are the records as they were, none for
 * a new one.
 */
const asking =
  <K>(read: (key: K) => Effect.Effect<Standing>, money: "prices.view" | "costs.view") =>
  <A, E, R>(
    existing: K | null,
    save: Effect.Effect<A, E, R>,
    keysOf: (saved: A) => ReadonlyArray<K>,
  ) =>
    Effect.gen(function* () {
      if ((yield* SaidYes) === null) return yield* save;
      const before = existing === null ? NOTHING : yield* read(existing);
      const saved = yield* save;
      const user = yield* CurrentUser;
      const doubts: Array<string> = [];
      for (const key of keysOf(saved)) {
        const after = yield* read(key);
        yield* refuseTooMuch(after);
        doubts.push(...doubtsOf(before, after, user.can(money)));
      }
      yield* askFirst(doubts);
      return saved;
    });

/** Asks about the lines and charges of a sales order a save wrote, by order number. */
export const askAboutOrder = (sql: SqlClient.SqlClient) =>
  asking<number>(
    (orderNo) =>
      Effect.gen(function* () {
        const each = (l: string) => `(${LINE_VALUE(l)} / ${l}.quantity)::float8`;
        const lines = yield* sql<StandingLine>`
          SELECT l.id, v.spec_id AS thing, p.part_no AS name, l.quantity::float8 AS quantity,
                 ${sql.literal(each("l"))} AS each,
                 ${sql.literal(LINE_VALUE("l"))}::float8 AS value,
                 greatest(other.most, breaks.most, 0)::float8 AS most,
                 greatest(other.dearest, breaks.dearest, 0)::float8 AS dearest
          FROM sales_order_lines l
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN LATERAL (
            SELECT max(o.quantity) AS most, max(${sql.literal(each("o"))}) AS dearest
            FROM sales_order_lines o JOIN parts op ON op.id = o.part_id
            LEFT JOIN spec_versions ov ON ov.id = op.spec_version_id
            WHERE (o.part_id = l.part_id OR ov.spec_id = v.spec_id)
              AND o.order_no <> l.order_no AND o.status <> 'cancelled') other ON true
          LEFT JOIN LATERAL (
            SELECT max(b.quantity) AS most, max(b.price_each) AS dearest
            FROM spec_qty_breaks b JOIN spec_versions bv ON bv.id = b.spec_version_id
            WHERE bv.spec_id = v.spec_id) breaks ON true
          WHERE l.order_no = ${orderNo} AND l.status <> 'cancelled'
          ORDER BY l.line_no`;
        const charges = yield* sql<StandingCharge>`
          SELECT description AS what, value::float8 AS amount FROM sales_order_charges
          WHERE order_no = ${orderNo} ORDER BY id`;
        return { lines, charges };
      }).pipe(Effect.orDie),
    "prices.view",
  );

/** Every overs % in a quote's inputs, wherever its type keeps them. */
const oversIn = (value: unknown): ReadonlyArray<number> =>
  value === null || typeof value !== "object"
    ? []
    : Object.entries(value).flatMap(([key, held]) =>
        key === "oversPct" && typeof held === "number" ? [held] : oversIn(held),
      );

/** The overs a save raised to, null when it didn't: a quote that held more keeps what it has. */
const raisedOvers = (before: Quote, after: Quote): number | null => {
  const overs = Math.max(0, ...oversIn(after.inputs));
  return overs > Math.max(0, ...oversIn(before.inputs)) ? overs : null;
};

/** What a save made surprising on a quote; a price already asked about isn't again. */
const doubtsOnQuote = (before: Quote, after: Quote, seesMoney: boolean) => {
  const shown = (quote: Quote) => {
    const unpriced = unpricedColumns(quote.results).map((c) => c.qty);
    // A Custom quote's costs are typed by hand, often only some of them, and a board with no
    // price is left out: the typed price is then the real one, and what it works out at isn't.
    const partly = (quantity: number) =>
      quote.quoteType === "custom" || unpriced.includes(quantity);
    return (b: Quote["breaks"][number]) => {
      if (!seesMoney) return { ...b, unitPrice: null, calcUnitPrice: null, total: null };
      return partly(b.quantity) ? { ...b, calcUnitPrice: null } : b;
    };
  };
  const highest = Math.max(0, ...before.breaks.map((b) => b.unitPrice ?? 0));
  const prices = after.breaks.flatMap((b) => {
    const now = shown(after)(b);
    // A price the quote already had, at another quantity now, is no new one.
    const moved = (b.unitPrice ?? 0) <= highest;
    const doubts = doubtsAboutBreak(moved ? { ...now, calcUnitPrice: null } : now);
    const was = before.breaks.find((old) => old.quantity === b.quantity);
    const asked =
      was !== undefined &&
      doubtsAboutBreak(shown(before)(was)).length >= doubts.length &&
      (b.unitPrice ?? 0) <= (was.unitPrice ?? 0) * 2;
    return asked ? [] : doubts;
  });
  const chargesOf = (quote: Quote) => storedOneTime(quote.results);
  const had = chargesOf(before).map((c) => c.amount);
  const charges = seesMoney
    ? chargesOf(after)
        .filter((c) => !had.includes(c.amount))
        .map((c) => doubtfulCharge(c.label, c.amount))
    : [];
  const overs = raisedOvers(before, after);
  const more =
    overs === null ? null : doubtfulOvers(overs, oversWordOf(after.quoteType, after.inputs));
  const over = newlyOver(storedOverLayout(before.results), storedOverLayout(after.results));
  return [...over.map(overLayoutDoubt), ...prices, ...charges, more].filter(
    (doubt) => doubt !== null,
  );
};

/** Asks about the prices, charges, overs and numbers a sheet of a quote a save wrote. */
export const askAboutQuote = <E, R, E2, R2>(
  current: Effect.Effect<Quote, E, R>,
  save: Effect.Effect<Quote, E2, R2>,
) =>
  Effect.gen(function* () {
    if ((yield* SaidYes) === null) return yield* save;
    const before = yield* current;
    const saved = yield* save;
    const tooMany = tooManyOvers(
      raisedOvers(before, saved) ?? 0,
      oversWordOf(saved.quoteType, saved.inputs),
    );
    if (tooMany !== null) return yield* new ValidationFailed({ message: tooMany });
    const user = yield* CurrentUser;
    yield* askFirst(doubtsOnQuote(before, saved, user.can("prices.view")));
    return saved;
  });

/** Asks about the numbers a sheet a save put on an item above what its sheets hold. */
export const askAboutItem =
  (sql: SqlClient.SqlClient) =>
  <E, R, E2, R2>(
    current: Effect.Effect<ItemOnSheets, E, R>,
    save: Effect.Effect<SpecDetail, E2, R2>,
  ) => {
    const overOf = Effect.fn("askAboutItem.overOf")(function* (item: ItemOnSheets) {
      // A sheet size on the item is the one its jobs run; without one, its stock board's is.
      const [stock] =
        item.stockBoardPartId === null
          ? []
          : yield* sql<{ readonly deckle: number; readonly chop: number }>`
              SELECT coalesce(deckle_16ths, 0) AS deckle, coalesce(chop_16ths, 0) AS chop
              FROM parts WHERE id = ${item.stockBoardPartId}`.pipe(Effect.orDie);
      return itemOverLayout(item, stock ?? null);
    });
    return Effect.gen(function* () {
      if ((yield* SaidYes) === null) return yield* save;
      const before = yield* overOf(yield* current);
      const saved = yield* save;
      yield* askFirst(newlyOver(before, yield* overOf(saved)).map(overLayoutDoubt));
      return saved;
    });
  };

/**
 * Asks when an issue gives a job far more sheets than it is to be issued, counted in the job's own
 * sheets as the issue window counts them. Not when what it needs isn't known, nor for ink or rolls.
 */
export const askAboutIssue =
  (sql: SqlClient.SqlClient) =>
  <E, R, E2, R2>(
    woNo: number,
    save: Effect.Effect<ReadonlyArray<MaterialIssue>, E, R>,
    current: Effect.Effect<WorksOrder, E2, R2>,
  ) =>
    Effect.gen(function* () {
      if ((yield* SaidYes) === null) return yield* save;
      const [before] = yield* sql<{ readonly last: number }>`
        SELECT coalesce(max(id), 0)::int AS last FROM material_issues WHERE wo_no = ${woNo}
      `.pipe(Effect.orDie);
      const saved = yield* save;
      // A retry that got back what was issued before adds nothing.
      if (!saved.some((i) => i.isBoard && i.id > (before?.last ?? 0))) return saved;
      const job = yield* current;
      const { boardRequiredQty: needs, boardTargetQty: target, boardLayout: layout } = job;
      if (!needs || target === null) return saved;
      const sheets = yield* sql<SheetSize16ths & { readonly id: number; readonly sheets: number }>`
        SELECT p.id, p.deckle_16ths AS "width16ths", p.chop_16ths AS "length16ths",
               sum(i.quantity)::float8 AS sheets
        FROM material_issues i JOIN parts p ON p.id = i.part_id
        WHERE i.wo_no = ${woNo} AND p.kind = 'board'
        GROUP BY p.id
      `.pipe(Effect.orDie);
      const issued = sheets.reduce((sum, s) => {
        const use = layout && boardUse(layout, needs, s, s.id === job.boardPartId);
        return sum + jobSheetsOf(s.sheets, use, needs, job.boardOveragePct);
      }, 0);
      const counted = sheets.reduce((sum, s) => sum + s.sheets, 0);
      const doubt = tooManySheets(woNo, target, issued, Math.abs(issued - counted) > 0.5);
      yield* askFirst(doubt === null ? [] : [doubt]);
      return saved;
    });

/** Asks about the lines and charges of a purchase order a save wrote, by PO number. */
export const askAboutPurchase = (sql: SqlClient.SqlClient) =>
  asking<number>(
    (poNo) =>
      Effect.gen(function* () {
        const { lineValue } = purchaseValueSql(sql);
        const lines = yield* sql<StandingLine>`
          SELECT l.id, l.part_id AS thing, coalesce(p.part_no, l.description) AS name,
                 l.quantity::float8 AS quantity, (l.value / l.quantity)::float8 AS each,
                 l.value::float8 AS value, coalesce(other.most, 0)::float8 AS most,
                 coalesce(other.dearest, 0)::float8 AS dearest
          FROM (SELECT l.*, ${lineValue} AS value FROM purchase_order_lines l
                WHERE l.po_no = ${poNo} AND l.status <> 'cancelled') l
          LEFT JOIN parts p ON p.id = l.part_id
          LEFT JOIN LATERAL (
            SELECT max(o.quantity) AS most, max(o.value / o.quantity) AS dearest
            FROM (SELECT l2.quantity, l2.value FROM (
                    SELECT l.quantity, ${lineValue} AS value FROM purchase_order_lines l
                    WHERE l.part_id = p.id AND l.po_no <> ${poNo} AND l.status <> 'cancelled') l2
                 ) o) other ON true
          ORDER BY l.line_no`;
        const charges = yield* sql<StandingCharge>`
          SELECT description AS what, value::float8 AS amount FROM purchase_order_charges
          WHERE po_no = ${poNo} ORDER BY id`;
        return { lines, charges };
      }).pipe(Effect.orDie),
    "costs.view",
  );
