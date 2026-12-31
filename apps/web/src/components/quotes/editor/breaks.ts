import {
  type BaseInputs,
  type CalcColumn,
  type CalcResult,
  type ColumnsInput,
  isStalePrice,
  type PricedBreak,
  type PriceOverrides,
  priceBreaks,
  priceMarksAt,
  type TypedPrice,
  typedPriceAt,
  withoutPriceAt,
  withPriceMoved,
} from "@rl-one/domain/quoting";

/**
 * The rows of "Quantities and prices": one per quantity (or total-sq-ft bracket) typed on the
 * quote, each with the column the engine priced it at. A break's margin and Send tick are kept
 * by its column key (`CalcColumn.key`), so they follow the break as its quantity is edited.
 */

/** Which break of `ColumnsInput`: its place in `values`, or the sq ft mode's small-run column. */
export type BreakPlace = number | "small";

export interface BreakRow {
  readonly place: BreakPlace;
  /** The quantity, or the sq ft bracket, as typed. */
  readonly value: number;
  readonly key: string;
  readonly column: CalcColumn | undefined;
  readonly priced: PricedBreak | undefined;
  /** Its own gross profit %, when it has one (`BaseInputs.gpByCol`). */
  readonly ownGp: number | undefined;
  /** The same quantity as a row above, which is the one that counts. */
  readonly duplicate: boolean;
  /** Its price typed or carried over, and whether the job changed after that; null when neither. */
  readonly typed: (TypedPrice & { readonly stale: boolean }) | null;
  /** The typed price as it is kept, to go with the quantity (`OwnChoices.price`). */
  readonly marks: PriceOverrides;
}

/** The engines' key of a column (`q1000`, `s20000`). */
export const breakKey = (mode: ColumnsInput["mode"], value: number) =>
  mode === "qty" ? `q${Math.round(value)}` : `s${value}`;

/** Every break's key, in the order the rows show. */
const breakKeys = (columns: ColumnsInput): ReadonlyArray<string> => [
  ...(columns.mode === "sqft" && columns.small?.show !== false ? ["small"] : []),
  ...columns.values.map((v) => breakKey(columns.mode, v)),
];

export const breakRows = (
  columns: ColumnsInput,
  gpByCol: BaseInputs["gpByCol"],
  result: CalcResult,
  overrides: Readonly<Record<string, number>>,
): ReadonlyArray<BreakRow> => {
  const priced = priceBreaks(result, overrides);
  const at = new Map(result.columns.map((c, i) => [c.key, i]));
  const seen = new Set<string>();
  const row = (place: BreakPlace, value: number, key: string): BreakRow => {
    const i = at.get(key);
    const duplicate = seen.has(key);
    seen.add(key);
    const column = i === undefined || duplicate ? undefined : result.columns[i];
    const breakPriced = column === undefined ? undefined : priced[i ?? 0];
    const typed = column === undefined ? null : typedPriceAt(overrides, column.qty);
    return {
      place,
      value,
      key,
      column,
      priced: breakPriced,
      ownGp: gpByCol?.[key],
      duplicate,
      typed:
        typed === null || breakPriced === undefined
          ? null
          : { ...typed, stale: isStalePrice(typed, breakPriced.calcUnitPrice) },
      marks: column === undefined ? {} : priceMarksAt(overrides, column.qty),
    };
  };
  const small =
    columns.mode === "sqft" && columns.small?.show !== false && at.has("small")
      ? [row("small", columns.small?.qty ?? result.columns[at.get("small")!]!.qty, "small")]
      : [];
  return [...small, ...columns.values.map((v, i) => row(i, v, breakKey(columns.mode, v)))];
};

/** What the rows leave on the quote: `inputs`, the breaks not sent and the typed prices. */
export interface Breaks {
  readonly inputs: BaseInputs;
  /** Column keys of the breaks that don't go to the customer. */
  readonly unsent: ReadonlyArray<string>;
  /** Manual prices by quantity, with their marks (`quoting/typed-prices.ts`). */
  readonly overrides: PriceOverrides;
}

/** Only the margins of breaks still on the quote (a removed break's doesn't come back). */
const keepGp = (gpByCol: BaseInputs["gpByCol"], keys: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(gpByCol ?? {}).filter(([k]) => keys.includes(k)));

/** `inputs` with one break's gross profit set. */
export const withBreakGp = (
  inputs: BaseInputs,
  columns: ColumnsInput,
  key: string,
  gpPct: number,
): BaseInputs => ({
  ...inputs,
  gpByCol: { ...keepGp(inputs.gpByCol, breakKeys(columns)), [key]: gpPct },
});

/** A break's own margin, Send tick and typed price, as its quantity began to be edited. */
export interface OwnChoices {
  readonly gpPct: number | undefined;
  readonly sent: boolean;
  /** The quantity it was, and the price typed for it (`priceMarksAt`; empty with none). */
  readonly price?: { readonly quantity: number; readonly marks: PriceOverrides };
}

/**
 * The quantity at `place` changed to `value`, taking its own margin, Send tick and typed price
 * with it: the price stays as typed and says the quantity it was typed for (never repriced silently).
 * They come from `own` because typing passes through other quantities on the way (1, 10, 100).
 */
export const withBreakValue = (
  { inputs, unsent, overrides }: Breaks,
  columns: ColumnsInput,
  place: BreakPlace,
  value: number,
  own: OwnChoices,
): Breaks => {
  if (place === "small") {
    return {
      inputs: {
        ...inputs,
        columns: { ...columns, small: { show: true, qty: value } },
      },
      unsent,
      overrides,
    };
  }
  const was = breakKey(columns.mode, columns.values[place] ?? value);
  const next = { ...columns, values: columns.values.map((v, i) => (i === place ? value : v)) };
  const others = breakKeys({ ...columns, values: columns.values.filter((_, i) => i !== place) });
  const key = breakKey(columns.mode, value);
  const taken = others.includes(key);
  const gpByCol = {
    ...keepGp(inputs.gpByCol, others),
    ...(taken || own.gpPct === undefined ? {} : { [key]: own.gpPct }),
  };
  return {
    inputs: {
      ...inputs,
      columns: next,
      ...(inputs.gpByCol === undefined && Object.keys(gpByCol).length === 0 ? {} : { gpByCol }),
    },
    unsent: [
      ...unsent.filter((k) => (k !== was && k !== key) || others.includes(k)),
      ...(taken || own.sent ? [] : [key]),
    ],
    overrides:
      columns.mode === "qty"
        ? movedPrice(overrides, columns.values, place, taken ? null : value, own)
        : overrides,
  };
};

/** The typed prices with the one at `place` moved to `to`; dropped at a quantity another row has. */
const movedPrice = (
  overrides: PriceOverrides,
  values: ReadonlyArray<number>,
  place: number,
  to: number | null,
  { price }: OwnChoices,
): PriceOverrides => {
  if (price === undefined || Object.keys(price.marks).length === 0) return overrides;
  const at = values[place];
  const shared = values.some((v, i) => i !== place && v === at);
  const left = at === undefined || shared ? overrides : withoutPriceAt(overrides, at);
  return to === null ? left : withPriceMoved(left, price.marks, price.quantity, to);
};

/** The break at `place` taken off the quote. */
export const withoutBreak = (
  { inputs, unsent, overrides }: Breaks,
  columns: ColumnsInput,
  place: BreakPlace,
): Breaks => {
  if (place === "small") {
    return {
      inputs: {
        ...inputs,
        columns: { ...columns, small: { show: false, qty: columns.small?.qty ?? 0 } },
      },
      unsent,
      overrides,
    };
  }
  const next = { ...columns, values: columns.values.filter((_, i) => i !== place) };
  const keys = breakKeys(next);
  return {
    inputs: {
      ...inputs,
      columns: next,
      ...(inputs.gpByCol === undefined ? {} : { gpByCol: keepGp(inputs.gpByCol, keys) }),
    },
    unsent: unsent.filter((k) => keys.includes(k)),
    // Its typed price goes with it: the quantity added again is worked out afresh.
    overrides:
      columns.mode === "qty" && !next.values.includes(columns.values[place] ?? 0)
        ? withoutPriceAt(overrides, columns.values[place] ?? 0)
        : overrides,
  };
};

/** The quantities of the breaks not sent, as the quote keeps them (`copy.hiddenQuantities`). */
export const hiddenQuantitiesOf = (
  columns: ReadonlyArray<CalcColumn>,
  unsent: ReadonlyArray<string>,
): ReadonlyArray<number> =>
  columns
    .filter((c) => c.qty > 0 && unsent.includes(c.key))
    .map((c) => c.qty)
    .sort((a, b) => a - b);

/**
 * The breaks a saved quote doesn't send, as column keys. Matched by place against the saved
 * breaks: a sq ft bracket's quantity can come out different under today's rates.
 */
export const unsentKeys = (
  hiddenQuantities: ReadonlyArray<number>,
  savedQuantities: ReadonlyArray<number>,
  columns: ReadonlyArray<CalcColumn>,
): ReadonlyArray<string> => {
  const same = savedQuantities.length === columns.length;
  const hidden = new Set(hiddenQuantities.map((q) => Math.round(q * 100)));
  return columns
    .filter((c, i) => hidden.has(Math.round((same ? (savedQuantities[i] ?? c.qty) : c.qty) * 100)))
    .map((c) => c.key);
};
