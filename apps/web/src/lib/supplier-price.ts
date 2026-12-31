import {
  type BoardSpec,
  LB_PER_TON,
  perTonToPerMsf,
  poundsIn,
  type RollFit,
  rollFitAt,
} from "@rl-one/domain";
import {
  MAX_ONE_TIME_CHARGES,
  MAX_PRICE_EXTRAS,
  PARTITION_CHIP_BRACKETS,
} from "@rl-one/domain/quoting";

/** How many a unit's price is for; null for a unit that says nothing about one sheet. */
const PIECES: Readonly<Record<string, number>> = { EAC: 1, HUN: 100, THO: 1000 };

/** Whether a price in this unit is for sheets of a size, so the size is needed to compare it. */
export const pricedBySheet = (unitCode: string) => unitCode in PIECES || unitCode === "LOT";

/** Whether a price in this unit is for a weight, so what the stock weighs is needed to use it. */
export const pricedByWeight = (unitCode: string) => poundsIn(unitCode) !== null;

/** What roll stock priced by weight weighs, and what the job trims off the roll. */
export interface RollStock {
  /** Pounds per MSF. */
  readonly lbPerMsf: number | null;
  /** The part of the roll that is waste, 0 to 1; 0 when no roll width is given. */
  readonly trim: number;
}

/**
 * A supplier's price per MSF (1,000 sq ft), which is how a quote and the price books keep board:
 * as given, worked out from a price for sheets of a size in inches, or from a price by weight
 * and what the stock weighs. Null when it can't be.
 */
export const perMsfExact = (
  price: { readonly price: number; readonly unitCode: string; readonly quantity: number },
  sheet: { readonly width: number; readonly length: number } | null,
  roll: RollStock = NO_ROLL,
): number | null => {
  if (price.unitCode === "MSF") return withTrim(price.price, roll);
  if (price.unitCode === "FT2") return withTrim(price.price * 1000, roll);
  const pounds = poundsIn(price.unitCode);
  if (pounds !== null) {
    return (roll.lbPerMsf ?? 0) > 0
      ? withTrim(perTonToPerMsf((price.price / pounds) * LB_PER_TON, roll.lbPerMsf ?? 0), roll)
      : null;
  }
  if (!pricedBySheet(price.unitCode) || sheet === null) return null;
  const area = (sheet.width * sheet.length) / 144;
  const each = price.price / (PIECES[price.unitCode] ?? price.quantity);
  return area > 0 && Number.isFinite(each) ? (each / area) * 1000 : null;
};
/** `perMsfExact` to the cent, as a board's price is kept. */
export const perMsf = (...of: Parameters<typeof perMsfExact>): number | null => {
  const exact = perMsfExact(...of);
  return exact === null ? null : round(exact);
};

const NO_ROLL: RollStock = { lbPerMsf: null, trim: 0 };
const round = (v: number) => Math.round(v * 100) / 100;
/** The price of what is used: the trim off the roll is paid for too. */
const withTrim = (price: number, { trim }: RollStock) => (trim < 1 ? price / (1 - trim) : price);

/**
 * How the quote's sheet comes off a roll of a width, as roll stock is planned (`rollFitAt`): for
 * a long run, so a part row at the end doesn't count. Null when the sheet doesn't fit.
 */
export const rollTrimOf = (
  sheet: { readonly width: number; readonly length: number },
  rollWidthIn: number,
): RollFit | null =>
  rollFitAt({
    sheetWidthIn: sheet.width,
    sheetLengthIn: sheet.length,
    sheets: 100_000,
    widthIn: rollWidthIn,
    directional: false,
  });

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const positive = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);

/** What a quote made from roll stock says of it, to start from. */
export interface QuoteRoll {
  /** What it weighs, lb per MSF; null when the quote doesn't say. */
  readonly lbPerMsf: number | null;
  /** The sheet cut off it, inches; null when it has none yet. */
  readonly sheet: { readonly width: number; readonly length: number } | null;
  /** The quote prices the trim off the roll itself, so a price goes on it without. */
  readonly pricesTrim?: true;
}

/**
 * The roll stock a quote is made from: a sheeter quote's, a chipboard partition's, or that of
 * pads off a roll; null on every other, which prices board. `chipLbPerMsf` is what Setup says chipboard weighs.
 */
export const quoteRoll = (
  quote: { readonly quoteType: string; readonly inputs: unknown; readonly results: unknown },
  chipLbPerMsf: number,
): QuoteRoll | null => {
  const inputs = isRecord(quote.inputs) ? quote.inputs : {};
  const size = (width: unknown, length: unknown) => {
    const [w, l] = [positive(width), positive(length)];
    return w === null || l === null ? null : { width: w, length: l };
  };
  if (quote.quoteType === "sheeter") {
    return {
      lbPerMsf: positive(inputs.weightPerMSF),
      sheet: size(inputs.sheetW, inputs.sheetL),
    };
  }
  if (quote.quoteType === "pad" && isRecord(inputs.rollStock)) {
    return { lbPerMsf: positive(inputs.rollStock.weightPerMSF), sheet: null, pricesTrim: true };
  }
  if (quote.quoteType !== "partition" || inputs.material !== "chip") return null;
  const column = list(isRecord(quote.results) ? quote.results.columns : undefined)[0];
  const sheet = list(column?.orderSheets)[0];
  return { lbPerMsf: positive(chipLbPerMsf), sheet: size(sheet?.sheetW, sheet?.sheetL) };
};

/**
 * The inputs with a supplier's roll price on them, in CAD: a sheeter quote and pads off a roll
 * keep it per ton with what the stock weighs, a chipboard partition per MSF, at every sq ft bracket (the supplier gave
 * the one price). Null on a quote not made from roll stock.
 */
export const withRollPrice = (
  quote: { readonly quoteType: string; readonly inputs: unknown },
  name: string,
  cadPerMsf: number,
  lbPerMsf: number,
): Record<string, unknown> | null => {
  const inputs = isRecord(quote.inputs) ? quote.inputs : {};
  const perTon = {
    material: name,
    costPerTon: round((cadPerMsf * LB_PER_TON) / lbPerMsf),
    weightPerMSF: lbPerMsf,
  };
  if (quote.quoteType === "sheeter") return { ...inputs, ...perTon };
  if (quote.quoteType === "pad" && isRecord(inputs.rollStock)) {
    return { ...inputs, rollStock: { ...inputs.rollStock, ...perTon } };
  }
  if (quote.quoteType !== "partition" || inputs.material !== "chip") return null;
  const price = round(cadPerMsf);
  return {
    ...inputs,
    chipLabel: name,
    chipPrices: PARTITION_CHIP_BRACKETS.map(() => price),
  };
};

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
export type PriceUse = "board" | "roll" | SupplierCostUse;

/** What a price is most likely for, from its unit and what was asked for; staff change it. */
export const guessPriceUse = (description: string, unitCode: string): PriceUse =>
  pricedByWeight(unitCode)
    ? "roll"
    : unitCode === "MSF" || unitCode === "FT2"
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
  /** Each quantity's own price, smallest first, when the supplier gave more than one. */
  readonly costs?: ReadonlyArray<{ readonly quantity: number; readonly cost: number }>;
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

/**
 * Outside work or a bought-in part at every price the supplier gave, each for its own quantity. Null
 * when they can't go on one line: a unit with no pieces, or some for a piece and some for the lot.
 */
export const supplierCostByQuantity = (
  prices: ReadonlyArray<{
    readonly price: number;
    readonly unitCode: string;
    readonly quantity: number;
  }>,
  use: Exclude<SupplierCostUse, "one_time">,
  cadPer: number,
): SupplierCost | null => {
  const at = prices
    .map((p) => ({ quantity: p.quantity, cost: supplierCost(p, use, cadPer) }))
    .sort((a, b) => a.quantity - b.quantity);
  const first = at[0]?.cost;
  if (!first) return null;
  const costs = at.flatMap(({ quantity, cost }) =>
    cost !== null && cost.per === first.per && quantity > 0
      ? [{ quantity, cost: cost.amount }]
      : [],
  );
  const quantities = new Set(costs.map((c) => c.quantity));
  if (costs.length !== prices.length || quantities.size !== costs.length) return null;
  return { ...first, ...(costs.length > 1 ? { costs } : {}) };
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
      // One price now where there were several is that price at every quantity.
      const { toConfirm: _, costs: __, ...kept } = r;
      return { ...kept, ...row };
    });
  }
  return rows.length >= max ? null : [...rows, row];
};

/**
 * The inputs of a quote with a supplier's cost on it: with the one-time charges, or with the
 * extras every type has. A row already called `name` is replaced, also one in the list of its own
 * an older Custom or Kitted quote has, so using a price twice doesn't count it twice. That list
 * holds one cost a row, so prices by quantity take the row's place among the extras. Null when the
 * quote holds no more of them.
 */
export const withSupplierCost = (
  quote: { readonly quoteType: string; readonly inputs: unknown },
  use: SupplierCostUse,
  name: string,
  cost: SupplierCost,
  markup: boolean,
): Record<string, unknown> | null => {
  const saved = (quote.inputs ?? {}) as Record<string, unknown>;
  const ownList = { custom: "extras", kitting: "costs" }[quote.quoteType];
  const inputs =
    cost.costs && ownList && saved[ownList] !== undefined && use !== "one_time"
      ? { ...saved, [ownList]: list(saved[ownList]).filter((r) => !sameName(r.desc, name)) }
      : saved;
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
    ...(cost.costs ? { costs: cost.costs } : {}),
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
