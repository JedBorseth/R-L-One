import { expect } from "vitest";
import type { BoardSpec, PriceBook, PriceBookBody, QuoteTypeId } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS, emptyResult, makeQuotingContext } from "../../src/quoting/common.ts";
import { quoteEngine, quoteEngines, runQuote } from "../../src/quoting/index.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  OrderSheet,
  QuoteEngine,
  QuotingContext,
} from "../../src/quoting/types.ts";

/** What the quoting tests share: made-up ZZ boards, books and rates, and an engine to quote on. */

/** 32 ECT, C flute, kraft, from whichever supplier is cheapest. */
export const boardSpec = (over: Partial<BoardSpec> = {}): BoardSpec => ({
  wall: "SW",
  flute: "C",
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
  ...over,
});

/** What ZZ Board answers for a board at `price` a MSF: no adders, no set-up, no next tier. */
export const boardAnswer = (
  price: number,
  over: Partial<BoardResolution> = {},
): BoardResolution => ({
  ok: true,
  bookCode: "ZZBOOK",
  supplier: "ZZ Board",
  currency: "CAD",
  tier: null,
  basePerMSF: price,
  adders: [],
  surchargePct: 0,
  perMSF: price,
  perMSFCAD: price,
  setupCharge: 0,
  label: `ZZ Board: $${price}/MSF`,
  warnings: [],
  nextTier: null,
  ...over,
});

/** One supplier that answers as `resolve` does. */
export const pricerOf = (
  resolve: BoardPricer["resolve"],
  label: BoardPricer["label"] = (spec) => `${spec.flute} flute ${spec.grade}`,
): BoardPricer => ({
  books: [],
  resolve,
  compare: (spec, msf) => [resolve(spec, msf)],
  label,
  grades: () => [],
  flutes: () => [],
  upgrades: () => [],
});

/** For tests that must never ask what a board costs. */
export const noBoard: BoardPricer = {
  ...pricerOf(
    () => {
      throw new Error("not priced here");
    },
    () => "",
  ),
  compare: () => [],
};

/** Wages with nothing on top, so a price can be worked by hand. */
export const NO_BENEFITS = { cpp: 0, ei: 0, wcb: 0, holidays: 0, stat: 0, misc: 0 };

/** A row of the Boxes rates' machines: nothing an hour but its wages. */
export const machineRow = (
  key: string,
  wages: number,
  setupHrs: number,
  pcsPerHr: number,
  over: object = {},
) => ({ key, wages, glue: 0, dies: 0, hydro: 0, ink: 0, setupHrs, pcsPerHr, ...over });

/** The default settings but for `settings`, on `board`, with `rates` as the saved tables. */
export const contextOn = (
  board: BoardPricer,
  rates: Readonly<Record<string, unknown>> = {},
  settings: Partial<QuotingContext["settings"]> = {},
): QuotingContext => ({
  settings: { ...DEFAULT_SETTINGS, ...settings },
  savedRates: (key) => rates[key],
  board,
  today: "2026-12-12",
});

/** Nothing entered in Setup but `setup`: placeholder rates, and no price books. */
export const contextWith = (
  setup: Partial<Parameters<typeof makeQuotingContext>[0]> = {},
  today = "2026-12-01",
): QuotingContext => makeQuotingContext({ settings: {}, rates: {}, books: [], ...setup }, today);

/** A supplier's price list: CAD, and no adders, surcharges or set-up but what `body` has. */
export const priceBook = (
  body: Pick<PriceBookBody, "tiers" | "grades"> & Partial<PriceBookBody>,
  over: { readonly [K in keyof PriceBook]?: unknown } = {},
): PriceBook =>
  ({
    code: "ZZBOOK",
    name: "ZZ Board",
    supplierCode: null,
    currency: "CAD",
    effectiveDate: "2026-12-01",
    body: { adders: [], surcharges: [], sizeAdders: [], setup: [], ...body },
    active: true,
    updatedAt: new Date(0),
    updatedBy: null,
    ...over,
  }) as PriceBook;

type Grade = PriceBookBody["grades"][number];
/** A grade of a price book: 32 ECT, single wall, C flute, kraft but for `over`. */
export const priceGrade = (
  prices: ReadonlyArray<number | null>,
  over: Partial<Grade> = {},
): Grade => ({
  id: over.key ?? "ECT32",
  key: "ECT32",
  label: "ZZ 32",
  wall: "SW",
  flutes: ["C"],
  liner: "kraft",
  mediums: 1,
  prices,
  ...over,
});

/** Price breaks at these quantities. */
export const qty = (...values: ReadonlyArray<number>) => ({ mode: "qty" as const, values });

/**
 * One quote type on one set-up. `inputs` is a quote as it is read back: the type's defaults, what
 * every quote of the test `start`s with (`undefined` for what it was saved without), and its own
 * `patch`.
 */
export const quoting = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  ctx: QuotingContext,
  start: { readonly [K in keyof I]?: I[K] | undefined } = {},
) => {
  const read = (patch: object = {}): I =>
    engine.normalize({ ...engine.defaults(ctx), ...start, ...patch }, ctx);
  const inputs: (patch?: Partial<I>) => I = read;
  const calc = (I: I) => engine.calc(I, ctx);
  const column = (I: I, at = 0) => {
    const found = calc(I).columns[at];
    if (!found) throw new Error("no column");
    return found;
  };
  return {
    /** As `inputs`, for what nobody could type on the screen. */
    read,
    inputs,
    calc,
    column,
    price: (patch?: Partial<I>) => calc(inputs(patch)),
    describe: (I: I) => engine.describe(I, ctx),
    /** What the item is made from when the break at `at` is won. */
    spec: (I: I, at = 0) => engine.toSpec(I, column(I, at), ctx),
  };
};

/** Quotes of every type on one set-up, each its type's defaults and its own `patch`. */
export const quotesOn = (ctx: QuotingContext) => {
  const run = (type: QuoteTypeId, patch: object = {}) =>
    runQuote(type, { ...quoteEngine(type).defaults(ctx), ...patch }, ctx);
  const first = (type: QuoteTypeId, patch?: object) => run(type, patch).result.columns[0]!;
  /** What the item is made from when its first break is won. */
  const draft = (type: QuoteTypeId, patch?: object) => {
    const { inputs, result } = run(type, patch);
    return quoteEngine(type).toSpec(inputs, result.columns[0]!, ctx);
  };
  return { run, first, draft };
};

/** The types a price, a die or a print must work the same on. */
export const QUOTE_TYPES = quoteEngines().map(({ id }) => id);
export const LAMINATED = ["lamination", "custom_lamination"] as const;

/** The line of the quote's summary called `label`. */
export const summaryLine = (result: CalcResult, label: string) =>
  result.summary.find((s) => s.label === label)?.value;

/** For `toMatchObject` and `toEqual`: each number to `digits` decimals, as `toBeCloseTo` has it. */
export const near = <const T extends Readonly<Record<string, number>>>(
  numbers: T,
  digits = 9,
): { readonly [K in keyof T]: number } =>
  Object.fromEntries(
    Object.entries(numbers).map(([key, n]) => [key, expect.closeTo(n, digits)]),
  ) as never;

/** One break of a worked-out quote: `qty` at a dollar, half of it cost, but for `over`. */
export const calcColumn = (over: Partial<CalcColumn> = {}): CalcColumn => {
  const { qty: pieces = 1000, pricePerPc = 1 } = over;
  return {
    key: `q${pieces}`,
    label: over.key ?? `q${pieces}`,
    qty: pieces,
    sqft: null,
    msf: null,
    costPerPc: pricePerPc / 2,
    pricePerPc,
    total: pricePerPc * pieces,
    marginPct: 50,
    gpPct: 50,
    labourHrs: 1,
    values: {},
    orderSheets: [],
    ...over,
  };
};

/** A worked-out quote of these breaks, with nothing else to say. */
export const resultOf = (...columns: ReadonlyArray<CalcColumn>): CalcResult => ({
  ...emptyResult(),
  columns,
});

/** What a costing reads off an item that is a slotted box on C flute, with nothing else said. */
export const plainItem = {
  blankLayout: "rsc",
  dimsMode: "calculated",
  fluteCode: "C",
  bookCode: null,
  printed: false,
  colours: 0,
  dieRef: "",
  numberUp: 1,
  sheetWidthIn: 0,
  sheetLengthIn: 0,
  routeMachineCodes: [],
} as const;

/** `sheets` of w × l to order, one up, with no overs. */
export const sheetOrder = (
  sheets: number,
  w: number,
  l: number,
  over: Partial<OrderSheet> = {},
): OrderSheet => ({
  key: "blank",
  label: "blank",
  sheetW: w,
  sheetL: l,
  up: 1,
  piecesPerUnit: 1,
  oversPct: 0,
  sheetsNet: sheets,
  sheets,
  msf: (sheets * w * l) / 144 / 1000,
  boardLabel: "",
  yieldPct: null,
  ...over,
});
