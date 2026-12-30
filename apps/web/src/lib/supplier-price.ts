import type { BoardSpec } from "@rl-one/domain";
import { MAX_ONE_TIME_CHARGES, MAX_PRICE_EXTRAS } from "@rl-one/domain/quoting";

/** How many a unit's price is for; null for a unit that says nothing about one sheet. */
const PIECES: Readonly<Record<string, number>> = { EAC: 1, HUN: 100, THO: 1000 };

/** Whether a price in this unit is for sheets of a size, so the size is needed to compare it. */
export const pricedBySheet = (unitCode: string) => unitCode in PIECES || unitCode === "LOT";

/**
 * A supplier's price per MSF (1,000 sq ft), which is how a quote and the price books keep board:
 * as given, or worked out from a price for sheets of a size in inches. Null when it can't be.
 */
export const perMsf = (
  price: { readonly price: number; readonly unitCode: string; readonly quantity: number },
  sheet: { readonly width: number; readonly length: number } | null,
): number | null => {
  if (price.unitCode === "MSF") return price.price;
  if (price.unitCode === "FT2") return round(price.price * 1000);
  if (!pricedBySheet(price.unitCode) || sheet === null) return null;
  const area = (sheet.width * sheet.length) / 144;
  const each = price.price / (PIECES[price.unitCode] ?? price.quantity);
  return area > 0 && Number.isFinite(each) ? round((each / area) * 1000) : null;
};

const round = (v: number) => Math.round(v * 100) / 100;

const isBoard = (v: unknown): v is BoardSpec =>
  typeof v === "object" &&
  v !== null &&
  "wall" in v &&
  "grade" in v &&
  "liner" in v &&
  "upgrades" in v;

export interface BoardPlace {
  readonly path: ReadonlyArray<string | number>;
  readonly board: BoardSpec;
}

/** Every board a quote's inputs price, and where each is. */
export const boardPlaces = (
  inputs: unknown,
  path: ReadonlyArray<string | number> = [],
): ReadonlyArray<BoardPlace> => {
  if (isBoard(inputs)) return [{ path, board: inputs }];
  if (Array.isArray(inputs)) return inputs.flatMap((v, i) => boardPlaces(v, [...path, i]));
  if (typeof inputs !== "object" || inputs === null) return [];
  return Object.entries(inputs).flatMap(([key, v]) => boardPlaces(v, [...path, key]));
};

/** The inputs with the board at `path` replaced. */
export const withBoardAt = (
  inputs: unknown,
  path: ReadonlyArray<string | number>,
  board: BoardSpec,
): unknown => {
  const [key, ...rest] = path;
  if (key === undefined) return board;
  if (Array.isArray(inputs)) {
    return inputs.map((v, i) => (i === key ? withBoardAt(v, rest, board) : v));
  }
  const fields = inputs as Record<string, unknown>;
  return { ...fields, [key]: withBoardAt(fields[key], rest, board) };
};

/** What a supplier's price goes on a quote as, when it is not for board. */
export type SupplierCostUse = "outside" | "bought_in" | "one_time";

/** What a supplier's price is for on a quote. */
export type PriceUse = "board" | SupplierCostUse;

/** What a price is most likely for, from its unit and what was asked for; staff change it. */
export const guessPriceUse = (description: string, unitCode: string): PriceUse =>
  unitCode === "MSF" || unitCode === "FT2"
    ? "board"
    : /\b(dies?|plates?|tooling|cylinders?)\b/i.test(description)
      ? "one_time"
      : /\b(boards?|sheets?|corrugated|corrugate|ect\s?\d+)\b/i.test(description)
        ? "board"
        : "bought_in";

/** A supplier's price as a cost on a quote: for one piece, for the order, or charged once. */
export interface SupplierCost {
  readonly amount: number;
  readonly per: "piece" | "order" | "once";
}

/**
 * What a supplier's price comes to in CAD. Outside work and bought-in parts cost it a piece, or
 * for the order when it is a price for the lot; a die or plates cost what all of them come to.
 * Null when its unit says nothing about pieces (MSF, a pallet). `cadPer` is the CAD one unit of
 * the supplier's currency costs.
 */
export const supplierCost = (
  price: { readonly price: number; readonly unitCode: string; readonly quantity: number },
  use: SupplierCostUse,
  cadPer: number,
): SupplierCost | null => {
  const cad = price.price * cadPer;
  if (price.unitCode === "LOT") {
    return { amount: round(cad), per: use === "one_time" ? "once" : "order" };
  }
  const pieces = PIECES[price.unitCode];
  if (pieces === undefined) return null;
  return use === "one_time"
    ? { amount: round((cad / pieces) * price.quantity), per: "once" }
    : { amount: Math.round((cad / pieces) * 10000) / 10000, per: "piece" };
};

const list = (v: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x) => typeof x === "object" && x !== null) : [];

const sameName = (a: unknown, b: string) =>
  typeof a === "string" && a.trim().toLowerCase() === b.trim().toLowerCase();

/** `rows` with `row` in place of the one of its name, else at the end; null when it is full. */
const withRow = (
  rows: ReadonlyArray<Record<string, unknown>>,
  row: Record<string, unknown>,
  isIt: (row: Record<string, unknown>) => boolean,
  max: number,
) => {
  const at = rows.findIndex(isIt);
  if (at >= 0) {
    return rows.map((r, i) => {
      if (i !== at) return r;
      const { toConfirm: _, ...kept } = r;
      return { ...kept, ...row };
    });
  }
  return rows.length >= max ? null : [...rows, row];
};

/**
 * The inputs of a quote with a supplier's cost on it: with the one-time charges, or with the
 * extras every type has. A row already called `name` is replaced, also one in the list of its own
 * an older Custom or Kitted quote has, so using a price twice doesn't count it twice. Null when the quote holds no more of them.
 */
export const withSupplierCost = (
  quote: { readonly quoteType: string; readonly inputs: unknown },
  use: SupplierCostUse,
  name: string,
  cost: SupplierCost,
  markup: boolean,
): Record<string, unknown> | null => {
  const inputs = (quote.inputs ?? {}) as Record<string, unknown>;
  const put = (key: string, rows: ReadonlyArray<Record<string, unknown>> | null) =>
    rows === null ? null : { ...inputs, [key]: rows };
  const perOrder = cost.per !== "piece";
  if (use === "one_time") {
    const row = { label: name, amount: cost.amount };
    return put(
      "oneTimeCharges",
      withRow(
        list(inputs.oneTimeCharges),
        row,
        (r) => sameName(r.label, name),
        MAX_ONE_TIME_CHARGES,
      ),
    );
  }
  const inOwn = (rows: unknown) => list(rows).some((r) => sameName(r.desc, name));
  if (quote.quoteType === "custom" && inOwn(inputs.extras)) {
    const row = { desc: name, cost: cost.amount, per: perOrder ? "job" : "unit", markup };
    return put(
      "extras",
      withRow(list(inputs.extras), row, (r) => sameName(r.desc, name), Number.POSITIVE_INFINITY),
    );
  }
  if (quote.quoteType === "kitting" && inOwn(inputs.costs)) {
    const row = { desc: name, amount: cost.amount, per: perOrder ? "job" : "kit" };
    return put(
      "costs",
      withRow(list(inputs.costs), row, (r) => sameName(r.desc, name), Number.POSITIVE_INFINITY),
    );
  }
  const row = {
    kind: use,
    label: name,
    cost: cost.amount,
    per: perOrder ? "order" : "piece",
    markup,
  };
  return put(
    "priceExtras",
    withRow(
      list(inputs.priceExtras),
      row,
      (r) => r.kind === use && sameName(r.label, name),
      MAX_PRICE_EXTRAS,
    ),
  );
};

/**
 * The one-time charges a quote's own fields still have to be confirmed (a die where it is die
 * cut, plates where it prints): their price is typed in that field, not added beside it.
 */
export const fieldsToConfirm = (results: unknown): ReadonlyArray<string> =>
  list((results as { readonly oneTime?: unknown } | null)?.oneTime)
    .filter((c) => c.toConfirm === true && !/^extra\d+$/.test(String(c.key)))
    .map((c) => String(c.label));
