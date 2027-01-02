import { innerSleeveOf } from "../../Lamination.ts";
import type { BoardSpec } from "../../Quote.ts";
import { CUSTOMER_BOARD_TEXT, INSERT_CHARGE_TEXT, normalizeBoardSpec } from "../board.ts";
import {
  breakGp,
  ceilInt,
  clone,
  columnLabel,
  dimsText,
  gpByColIfAny,
  inchesText,
  intText,
  marginOf,
  mergeRates,
  normalizeColumns,
  num,
  numOr,
} from "../common.ts";
import { refreshFigures, type SetupFigures, setupFiguresPart } from "../copied-rates.ts";
import { oneTimeAmountText, oneTimeCharge } from "../one-time.ts";
import { suppliedBoardNote } from "../route-notes.ts";
import type {
  CalcColumn,
  CalcResult,
  CalcRow,
  OrderSheet,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecRouteDraft,
} from "../types.ts";
import { fixed, money } from "./boxes/calc.ts";
import { carriedParts, materialPartRows } from "./boxes/material-parts.ts";
import { coloursText, normalizePrint, printColours } from "./boxes/print.ts";
import {
  type BoxesInputs,
  type FlapStyle,
  type PieceStockSheet,
  type PricedPiece,
  priceFlatPiece,
  priceSlottedPiece,
  readPieceStockSheet,
} from "./boxes.ts";
import type { LaminationDieCutInputs } from "./lamination-die-cut.ts";
import type { LaminationSheetType } from "./lamination-die-sheet.ts";
import { div, flagIf, gpFraction, isRecord, numOrNull, pickSet, recordOf } from "./shared.ts";

/**
 * Laminated (rl-erp `legacy/js/templates/laminate.js`, type 'lamination', CONTRACT-10 round 19):
 * corrugated to corrugated, an outer and an inner piece laminated face to face. Quantity columns
 * only. OWNER: lamination agent.
 *
 * Each piece is RSC / HSC / FOL / sleeve with its own board, run on the AOpack or the Jumbo (the
 * outer can be Jumbo printing: colours, coverage, plates), with its own glue tab. Each is priced
 * on the Slotted boxes engine (`priceSlottedPiece`: flute allowances, blank, scores, board price
 * books, small runs, print set-up and ink) with gluing off and no margin, at
 * made = ⌈laminated pieces × (1 + spoilage %)⌉. For Q good laminated pieces (f = made ÷ Q):
 *
 *   pieces      = (outer cost/pc + inner cost/pc) × f
 *   set-up      = set-up min ÷ 60 × crew × $/hr each ÷ Q
 *   laminating  = crew × $/hr each ÷ pieces/hr × f
 *   glue        = the smaller blank's sq ft ÷ 1000 × glue $/MSF × f
 *   price       = (pieces + set-up + laminating + glue) ÷ (1 − margin) + both pieces' print add-on × f
 *   labour hrs  = (set-up min ÷ 60 + made ÷ pieces/hr) × crew + both pieces' labour hours
 *
 * Sizes: the outer is made to its own typed inside size (the box inside until one is typed).
 * The inner is always a sleeve, glued flat to the back of the outer's body (rl-erp fitted the
 * outer over an inner box: docs/departures.md). Until staff give it its own size
 * (`inner.ownSize`) it is made to the outer's size with the outer's glue tab, and a won quote's
 * spec cuts it to the outer's blank and scores. With its own inside size and glue tab it is
 * priced on its own blank, and a won quote's spec keeps that blank and its panels
 * (`SpecDraft.innerSize`). Plates are a one-time charge. rl-erp's lamination has no kitting
 * add-on (kitting is its own quote type).
 *
 * Quoted by the blank size (`sizeBy: "blank"`, for octagons and other shapes the box formulas
 * don't lay out): the outer is cut to the typed blank and the inner to the same blank or its
 * own, each priced as a flat piece (`priceFlatPiece`) on its own board and machine; no style,
 * glue tab or scores are worked out.
 *
 * RL One additions: a manual $/MSF per piece (as on boxes, for a board the books can't price),
 * the rate table's `machineCode` for the laminator step of a won quote's route, and quoting by
 * the blank size.
 */

export type LaminationMachine = "aopack" | "jumbo" | "jumboprint";
export type LaminationPieceKey = "outer" | "inner";
export type LaminationSizeBy = "inside" | "blank";

export interface LaminationPiece {
  readonly flaps: FlapStyle;
  readonly board: BoardSpec;
  /**
   * The piece's inside size, inches; null = not typed. Until L, W (and D, unless a sleeve) are
   * typed the outer is made to the box inside. The inner reads its own only with `ownSize`.
   */
  readonly L: number | null;
  readonly W: number | null;
  readonly D: number | null;
  /**
   * The inner has a size of its own: its inside size and glue tab, or its blank when the quote
   * is quoted by the blank. False (always, for the outer): it is the outer's size. Quotes saved
   * before the inner could have its own size read as false, so they price as they did.
   */
  readonly ownSize: boolean;
  /** The inner's own blank, inches (across the flutes × along), when quoted by the blank. */
  readonly blankW: number | null;
  readonly blankL: number | null;
  /** The inner is never printed. */
  readonly machine: LaminationMachine;
  readonly glueTab: number;
  /** Jumbo printing (outer only). */
  readonly print: BoxesInputs["print"];
  /** Manual $/MSF (CAD) instead of the price books; null = price books. RL One addition. */
  readonly msfOverride: number | null;
  /** The stock sheet it is cut from; null (the usual) = its blank is ordered. */
  readonly stockSheet: PieceStockSheet | null;
  /** The piece is joined from two sheets, being too big for one; left out for one. */
  readonly twoSheets?: true;
  /** The customer supplies this piece's board: no material in the price. */
  readonly boardSupplied?: true;
}

export interface LaminationLam {
  readonly setupMin: number;
  /** People on the laminator. */
  readonly crew: number;
  /** $/hr each. */
  readonly ratePerPerson: number;
  /** Laminated pieces per hour. */
  readonly speed: number;
  /** Glue, $/MSF of the smaller blank. */
  readonly adhesivePerMSF: number;
  /** Lamination spoilage, %: pieces made per good laminated piece. */
  readonly spoilPct: number;
}

export interface LaminationInputs extends LaminationDieCutInputs {
  /** The finished box inside, inches. */
  readonly L: number;
  readonly W: number;
  readonly D: number;
  /**
   * "inside": each piece's blank is worked out from its style and inside size. "blank": both
   * pieces are cut to the typed blank (`blankW` × `blankL`), as for an octagon.
   */
  readonly sizeBy: LaminationSizeBy;
  /** The typed blank, inches: across the flutes × along. Read when `sizeBy` is "blank". */
  readonly blankW: number;
  readonly blankL: number;
  readonly outer: LaminationPiece;
  readonly inner: LaminationPiece;
  /**
   * Hand holes, cut in both pieces so they go through the laminated wall. Left out without, and
   * when quoted by the blank, which is not a box with sides to lift.
   */
  readonly handHoles?: true;
  readonly lam: LaminationLam;
  /** Margin, % of the selling price. */
  readonly marginPct: number;
}

/** The rate table "lamination" (rl-erp `settings.quoting.lamination`); new quotes copy it. */
export interface LaminationRateTable extends LaminationLam {
  readonly marginPct: number;
  /** Quantities a new quote starts with. */
  readonly columns: ReadonlyArray<number>;
  /** RL One machine the laminator step of a won quote lands on. */
  readonly machineCode: string | null;
}

/** PLACEHOLDER rates (made-up round numbers) until the owner enters the real ones. */
export const LAMINATION_DEFAULT_RATES: LaminationRateTable = {
  setupMin: 20,
  crew: 2,
  ratePerPerson: 25,
  speed: 100,
  adhesivePerMSF: 10,
  spoilPct: 5,
  marginPct: 30,
  columns: [500, 1000, 2500, 5000],
  machineCode: null,
};

export const LAMINATION_FLAPS: ReadonlyArray<{
  readonly value: FlapStyle;
  readonly label: string;
}> = [
  { value: "RSC", label: "RSC" },
  { value: "HSC", label: "HSC" },
  { value: "FOL", label: "FOL" },
  { value: "SLEEVE", label: "Sleeve" },
];

export const LAMINATION_MACHINES: Readonly<Record<LaminationMachine, string>> = {
  aopack: "AOpack",
  jumbo: "Jumbo",
  jumboprint: "Jumbo printing",
};

export const LAMINATION_PIECES: ReadonlyArray<{
  readonly key: LaminationPieceKey;
  readonly label: string;
}> = [
  { key: "outer", label: "Outer piece" },
  { key: "inner", label: "Inner piece" },
];

export const laminationRates = (ctx: QuotingContext): LaminationRateTable =>
  mergeRates(LAMINATION_DEFAULT_RATES, ctx.savedRates("lamination"));

const flapLabel = (f: FlapStyle) => LAMINATION_FLAPS.find((x) => x.value === f)?.label ?? f;

export const newLaminationBoard = (flute: string): BoardSpec => ({
  wall: "SW",
  flute,
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
});

/** A new piece (rl-erp `newPiece`): an HSC outer on C flute on the Jumbo, a sleeve inner on B flute on the AOpack. */
const newLaminationPiece = (which: LaminationPieceKey): LaminationPiece => ({
  ...(which === "outer"
    ? { flaps: "HSC", board: newLaminationBoard("C"), machine: "jumbo" }
    : { flaps: "SLEEVE", board: newLaminationBoard("B"), machine: "aopack" }),
  L: null,
  W: null,
  D: null,
  ownSize: false,
  blankW: null,
  blankL: null,
  glueTab: 1.625,
  print: { colours: 1, coverage: 25, plateCost: 0 },
  msfOverride: null,
  stockSheet: null,
});

const defaults = (ctx: QuotingContext): LaminationInputs => {
  const R = laminationRates(ctx);
  return {
    columns: { mode: "qty", values: [...R.columns] },
    L: 12,
    W: 10,
    D: 8,
    sizeBy: "inside",
    blankW: 0,
    blankL: 0,
    outer: newLaminationPiece("outer"),
    inner: newLaminationPiece("inner"),
    lam: laminationLamOf(R),
    setupFigures: { ...laminationLamOf(R) },
    marginPct: R.marginPct,
  };
};

const sizeOrNull = (v: unknown): number | null => {
  const size = numOrNull(v);
  return size === null ? null : Math.max(0, size);
};

/** A piece's board as saved, with the fallback's flute and grade where it has none. */
export const normalizeLaminationBoard = (v: unknown, fallback: BoardSpec): BoardSpec => {
  if (!isRecord(v)) return clone(fallback);
  const { extras, ...b } = normalizeBoardSpec(v);
  return {
    ...b,
    flute: b.flute ?? fallback.flute,
    grade: b.grade || fallback.grade,
    ...(extras.length ? { extras } : {}),
  };
};

const MACHINES = Object.keys(LAMINATION_MACHINES) as ReadonlyArray<LaminationMachine>;

const normalizePiece = (raw: unknown, which: LaminationPieceKey): LaminationPiece => {
  const d = newLaminationPiece(which);
  const o = recordOf(raw);
  const inner = which === "inner";
  const machine =
    o.machine === undefined ? d.machine : (MACHINES.find((m) => m === o.machine) ?? "jumbo");
  const msf = numOr(o.msfOverride, 0);
  // A quote saved while the outer still followed the box inside ("auto") kept whatever size had
  // been typed before, unused. An older quote's inner always followed the outer.
  const ownSize = inner && o.ownSize === true;
  const typed = inner ? ownSize : o.auto !== true;
  return {
    flaps: inner ? "SLEEVE" : (LAMINATION_FLAPS.find((f) => f.value === o.flaps)?.value ?? d.flaps),
    board: normalizeLaminationBoard(o.board, d.board),
    L: typed ? sizeOrNull(o.L) : null,
    W: typed ? sizeOrNull(o.W) : null,
    D: typed ? sizeOrNull(o.D) : null,
    ownSize,
    blankW: ownSize ? sizeOrNull(o.blankW) : null,
    blankL: ownSize ? sizeOrNull(o.blankL) : null,
    // Only the outer is printed.
    machine: inner && machine === "jumboprint" ? "jumbo" : machine,
    glueTab: Math.max(0, numOr(o.glueTab, d.glueTab)),
    print: normalizePrint(o.print, d.print),
    msfOverride: msf > 0 ? msf : null,
    stockSheet: readPieceStockSheet(o.stockSheet),
    ...laminationPieceFlags(o),
  };
};

/** What a laminated piece or layer says beside its size and board; nothing on older quotes. */
export const laminationPieceFlags = (o: Readonly<Record<string, unknown>>) => ({
  ...flagIf(o, "twoSheets"),
  ...flagIf(o, "boardSupplied"),
});

/** The laminator's figures, and which say how the job runs rather than a price (`copied-rates.ts`). */
const LAM_FIGURES: Readonly<Record<keyof LaminationLam, boolean>> = {
  setupMin: true,
  crew: true,
  ratePerPerson: false,
  speed: true,
  adhesivePerMSF: false,
  spoilPct: true,
};

const lamFigures = <T>(of: (key: keyof LaminationLam) => T) =>
  Object.fromEntries(
    (Object.keys(LAM_FIGURES) as Array<keyof LaminationLam>).map((key) => [key, of(key)]),
  ) as Record<keyof LaminationLam, T>;

/** The laminator's figures as saved, each missing one taking the fallback's. */
export const normalizeLaminationLam = (raw: unknown, d: LaminationLam): LaminationLam => {
  const lam = recordOf(raw);
  return lamFigures((key) => Math.max(0, numOr(lam[key], d[key])));
};

/** The laminator's figures a new quote copies from the rate table. */
export const laminationLamOf = (R: LaminationRateTable): LaminationLam => lamFigures((k) => R[k]);

/** The laminator's figures brought up to the rate table's (`copied-rates.ts`). */
export const laminationAtTodaysRates = <
  I extends { readonly lam: LaminationLam; readonly setupFigures?: SetupFigures },
>(
  I: I,
  ctx: QuotingContext,
): I => {
  const R = laminationRates(ctx);
  const { values, setupFigures } = refreshFigures(
    lamFigures((key) => ({ onQuote: I.lam[key], today: R[key], perJob: LAM_FIGURES[key] })),
    I.setupFigures,
  );
  return { ...I, lam: values, setupFigures };
};

const normalize = (raw: unknown, ctx: QuotingContext): LaminationInputs => {
  const d = defaults(ctx);
  if (!isRecord(raw)) return d;
  const sizeBy = raw.sizeBy === "blank" ? "blank" : "inside";
  return {
    columns: { mode: "qty", values: normalizeColumns(raw.columns, d.columns).values },
    L: Math.max(0, numOr(raw.L, d.L)),
    W: Math.max(0, numOr(raw.W, d.W)),
    D: Math.max(0, numOr(raw.D, d.D)),
    sizeBy,
    blankW: Math.max(0, numOr(raw.blankW, d.blankW)),
    blankL: Math.max(0, numOr(raw.blankL, d.blankL)),
    outer: normalizePiece(raw.outer, "outer"),
    inner: normalizePiece(raw.inner, "inner"),
    ...(sizeBy === "inside" ? flagIf(raw, "handHoles") : {}),
    lam: normalizeLaminationLam(raw.lam, d.lam),
    marginPct: numOr(raw.marginPct, d.marginPct),
    ...gpByColIfAny(raw),
    ...setupFiguresPart(raw),
  };
};

interface LaminationDims {
  readonly L: number;
  readonly W: number;
  readonly D: number;
}

/** The outer's own inside size is typed in full (else it is made to the box inside). */
export const laminationOuterTyped = ({ outer: p }: Pick<LaminationInputs, "outer">): boolean =>
  num(p.L) > 0 && num(p.W) > 0 && (num(p.D) > 0 || p.flaps === "SLEEVE");

/** The inner's own inside size is typed in full (a sleeve: length, width and height). */
export const laminationInnerTyped = ({ inner: p }: Pick<LaminationInputs, "inner">): boolean =>
  p.ownSize && num(p.L) > 0 && num(p.W) > 0 && num(p.D) > 0;

/** Quoted by the typed blank, not by style and inside size. */
export const laminationByBlank = (I: Pick<LaminationInputs, "sizeBy">): boolean =>
  I.sizeBy === "blank";

/** The inside size each piece is made to (rl-erp `pieceDims`). */
export const laminationPieceDims = (
  I: LaminationInputs,
): Readonly<Record<LaminationPieceKey, LaminationDims>> => {
  const typed = (p: LaminationPiece) => ({ L: num(p.L), W: num(p.W), D: num(p.D) });
  const outer = laminationOuterTyped(I) ? typed(I.outer) : { L: I.L, W: I.W, D: I.D };
  return { outer, inner: laminationInnerTyped(I) ? typed(I.inner) : outer };
};

interface Blank {
  readonly w: number;
  readonly l: number;
}

/**
 * Each piece's blank when quoted by the blank, inches (w across the flutes): the outer's is the
 * typed blank; the inner's is its own once both sides are typed, else the outer's.
 */
export const laminationPieceBlanks = (
  I: LaminationInputs,
): Readonly<Record<LaminationPieceKey, Blank>> => {
  const outer = { w: num(I.blankW), l: num(I.blankL) };
  const own = { w: num(I.inner.blankW), l: num(I.inner.blankL) };
  return { outer, inner: I.inner.ownSize && own.w > 0 && own.l > 0 ? own : outer };
};

/**
 * The inner has a size of its own that differs from the outer's, as the quote is sized: also
 * when only one of them is joined from two sheets.
 */
export const laminationInnerOwnSize = (I: LaminationInputs): boolean => {
  if (I.inner.twoSheets !== I.outer.twoSheets) return true;
  if (laminationByBlank(I)) {
    const { outer, inner } = laminationPieceBlanks(I);
    return inner.w !== outer.w || inner.l !== outer.l;
  }
  if (!laminationInnerTyped(I)) return false;
  const { outer, inner } = laminationPieceDims(I);
  return (
    inner.L !== outer.L ||
    inner.W !== outer.W ||
    inner.D !== outer.D ||
    num(I.inner.glueTab) !== num(I.outer.glueTab)
  );
};

/**
 * The outer's blank as its style and inside size lay it out, inches (w across the flutes): what
 * the blank starts from when the quote switches to quoting by the blank size.
 */
export const laminationOuterBlank = (I: LaminationInputs, ctx: QuotingContext): Blank =>
  laminationPieceBlank({ ...I, sizeBy: "inside" }, "outer", ctx);

/** The laminated piece a die cuts out of a laminated sheet, when it can be laid out on one. */
export const laminationSheetType: LaminationSheetType<LaminationInputs> = {
  piece: (I) => {
    const { outer } = laminationPieceBlanks(I);
    const one = laminationByBlank(I) && !laminationInnerOwnSize(I) && !I.outer.twoSheets;
    return one && outer.w > 0 && outer.l > 0 ? outer : null;
  },
  onSheet: (I, blankW, blankL) => ({
    ...I,
    blankW,
    blankL,
    inner: { ...I.inner, ownSize: false },
  }),
};

/** One piece's blank as priced, inches (w across the flutes): what a stock sheet is cut into. */
export const laminationPieceBlank = (
  I: LaminationInputs,
  which: LaminationPieceKey,
  ctx: QuotingContext,
): Blank => {
  if (laminationByBlank(I)) {
    const b = laminationPieceBlanks(I)[which];
    return I[which].twoSheets ? { w: b.w, l: b.l / 2 } : b;
  }
  const { w, l } = pricePiece(I, which, [1], ctx).geometry.blank;
  return { w, l };
};

/**
 * A piece priced at the made quantities: on the Slotted boxes engine, or as a flat piece cut to
 * the typed blank.
 */
const pricePiece = (
  I: LaminationInputs,
  which: LaminationPieceKey,
  made: ReadonlyArray<number>,
  ctx: QuotingContext,
): PricedPiece => {
  const p = I[which];
  if (laminationByBlank(I)) {
    const { w, l } = laminationPieceBlanks(I)[which];
    return priceFlatPiece({ ...p, W: w, L: l }, made, ctx);
  }
  // The inner takes the outer's glue tab until it has its own size.
  const { glueTab } = which === "inner" && laminationInnerTyped(I) ? p : I.outer;
  const dims = laminationPieceDims(I)[which];
  return priceSlottedPiece({ ...p, ...dims, glueTab, handHoles: I.handHoles }, made, ctx);
};

const pricePieces = (I: LaminationInputs, made: ReadonlyArray<number>, ctx: QuotingContext) => ({
  outer: pricePiece(I, "outer", made, ctx),
  inner: pricePiece(I, "inner", made, ctx),
});

// Shared with Custom laminated (`custom-lamination.ts`).

/** What either laminated type's columns are worked out from. */
type Laminated = Pick<LaminationInputs, "columns" | "gpByCol" | "lam" | "marginPct">;

/** Good laminated pieces → pieces made, with the lamination spoilage. */
export const laminationMade = (I: Laminated, q: number) =>
  ceilInt(q * (1 + Math.max(0, num(I.lam.spoilPct)) / 100));

/** The quantity columns, smallest first. */
export const laminationQuantities = (I: Pick<LaminationInputs, "columns">) =>
  [...new Set(I.columns.values.map((x) => Math.round(num(x))).filter((x) => x > 0))].sort(
    (a, b) => a - b,
  );

/** Times a product goes through the laminator: once a half when every layer is two sheets. */
export const laminatorRuns = (layers: ReadonlyArray<{ readonly twoSheets?: true }>): 1 | 2 =>
  layers.length > 0 && layers.every((l) => l.twoSheets) ? 2 : 1;

/** A piece's sheet to order, keyed and labelled by the piece it is for. */
export const relabelLaminationSheet = (
  s: OrderSheet,
  which: string,
  label: string,
): OrderSheet => ({
  ...s,
  key: `${which}-${s.key}`,
  label: `${label}: ${s.label}`,
});

/** A piece's own warnings, but for the two the laminated quote says for itself. */
export const laminationPieceWarnings = (p: PricedPiece, label: string) =>
  p.result.warnings
    .filter((w) => !/small runs|work out the blank/i.test(w))
    .map((w) => `${label}: ${w}`);

/** One quantity: its pieces' figures, and what laminating them and the margin add. */
export const laminationColumn = (
  I: Laminated,
  qty: number,
  pieces: {
    /** Per good laminated piece. */
    readonly cost: number;
    readonly printAdd: number;
    /** Person-hours of each piece. */
    readonly labourHrs: ReadonlyArray<number>;
    /** Their rows, and hints for the form. */
    readonly values: CalcColumn["values"];
    readonly orderSheets: ReadonlyArray<OrderSheet>;
    readonly unpriced: string | undefined;
  },
  /** Joins between layers, passes through the laminator, and square feet glued at each join. */
  work: { readonly joins: number; readonly runs: number; readonly glueSqft: number },
): CalcColumn => {
  const L = I.lam;
  const made = laminationMade(I, qty);
  const f = made / qty;
  const crewRate = num(L.crew) * num(L.ratePerPerson);
  const lamSetup = (work.joins * (num(L.setupMin) / 60) * crewRate) / qty;
  const lamRun = work.runs * div(crewRate, num(L.speed)) * f;
  const glue = work.joins * (work.glueSqft / 1000) * num(L.adhesivePerMSF) * f;
  const cost = pieces.cost + lamSetup + lamRun + glue;
  const margin = gpFraction(num(breakGp(I.gpByCol, `q${qty}`, num(I.marginPct))));
  const price = cost / (1 - margin) + pieces.printAdd;
  const labourHrs = pieces.labourHrs.reduce(
    (a, hrs) => a + hrs,
    ((work.joins * num(L.setupMin)) / 60 + work.runs * div(made, num(L.speed))) * num(L.crew),
  );
  return {
    key: `q${qty}`,
    label: columnLabel("qty", qty),
    qty,
    sqft: null,
    msf: null,
    costPerPc: cost,
    pricePerPc: price,
    total: price * qty,
    marginPct: marginOf(price, cost),
    gpPct: margin * 100,
    labourHrs,
    values: {
      made,
      ...pieces.values,
      lamSetup,
      lamRun,
      glue,
      costShown: cost,
      marginShown: margin * 100,
      printAdd: pieces.printAdd,
      sell: price,
      orderTotal: price * qty,
      labourHrs,
    },
    orderSheets: pieces.orderSheets,
    ...(pieces.unpriced === undefined ? {} : { unpriced: pieces.unpriced }),
  };
};

/** The rows under a piece's board, from its `<key>Board…`, `<key>Rule` and `<key>Insert` values. */
export const laminationBoardRows = (
  columns: ReadonlyArray<CalcColumn>,
  key: string,
  label: string,
): ReadonlyArray<CalcRow> => {
  const rows: ReadonlyArray<CalcRow> = [
    { key: `${key}Rule`, label: `${label} — small-run board price`, fmt: "text" },
    { key: `${key}Insert`, label: `${label} — ${INSERT_CHARGE_TEXT.toLowerCase()}`, fmt: "money4" },
  ];
  return [
    ...materialPartRows(columns, `${key}Board`, label),
    ...rows.filter((r) => columns.some((c) => c.values[r.key])),
  ];
};

/** The laminator's figures in words; `setupNote` and `glueNote` say what those two are for. */
export const laminatingText = (L: LaminationLam, setupNote: string, glueNote: string) =>
  `${num(L.crew)} people × ${money(num(L.ratePerPerson))}/hr · set-up ${num(L.setupMin)} min${setupNote} · ${intText(num(L.speed))} pcs/hr · glue ${money(num(L.adhesivePerMSF))}/MSF${glueNote} · spoilage ${num(L.spoilPct)}%`;

/** The whole calculation: the pieces' rows with the laminating and price rows, and the plates. */
export const laminationResult = (
  pieces: ReadonlyArray<PricedPiece>,
  columns: ReadonlyArray<CalcColumn>,
  pieceRows: ReadonlyArray<CalcRow>,
  summary: CalcResult["summary"],
  warnings: ReadonlyArray<string>,
): CalcResult => {
  const plates = pieces.flatMap((p) => p.result.oneTime).filter((x) => x.kind === "plates");
  const oneTime = oneTimeCharge(
    { key: "plates", label: "Printing plates", kind: "plates" },
    plates.reduce((a, x) => a + x.amount, 0),
    plates.some((x) => x.toConfirm),
    plates[0]?.status,
  );
  const printAdd: CalcRow = { key: "printAdd", label: "Print add-on", fmt: "money4" };
  return {
    columns,
    rows: [
      { key: "made", label: "Pieces made (incl. spoilage)", fmt: "int", section: "Quantity" },
      ...pieceRows,
      { key: "lamSetup", label: "Laminator set-up", fmt: "money4", section: "Laminating" },
      { key: "lamRun", label: "Laminating", fmt: "money4" },
      { key: "glue", label: "Glue", fmt: "money4" },
      { key: "costShown", label: "Total cost / pc", fmt: "money4", strong: true, section: "Price" },
      { key: "marginShown", label: "Margin", fmt: "pct" },
      ...(columns.some((c) => num(c.values.printAdd) > 0) ? [printAdd] : []),
      { key: "sell", label: "Selling price", fmt: "money4", strong: true },
      { key: "orderTotal", label: "Total $", fmt: "money" },
      { key: "labourHrs", label: "Labour hrs", fmt: "num", hint: "Person-hours" },
    ],
    summary: [
      ...summary,
      ...oneTime.map((x) => ({ label: "Printing plates", value: oneTimeAmountText(x) })),
    ],
    warnings: [...new Set(warnings)],
    nearBreaks: [],
    oneTime,
    alternatives: [],
  };
};

/** A board for the job notes, and whose it is. */
export const laminationBoardText = (
  p: Pick<LaminationPiece, "board" | "boardSupplied">,
  ctx: QuotingContext,
) => `${ctx.board.label(p.board) || "—"}${p.boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`;

/** "Order: 1,050 sheets 40 × 48 in (1,000 + 5% overs)". */
export const laminationOrderText = (sheet: OrderSheet, stock: boolean) =>
  `${stock ? "Cut from stock" : "Order"}: ${intText(sheet.sheets)} sheets ${dimsText(sheet.sheetW, sheet.sheetL)} in${sheet.up > 1 ? `, ${sheet.up} up` : ""}${sheet.oversPct > 0 ? ` (${intText(sheet.sheetsNet)} + ${sheet.oversPct}% overs)` : ""}`;

/** The sheet a flat piece is cut from as the item keeps it: its stock sheet, else its own blank. */
export const laminationSheetOf = (
  spec: SpecDraft,
  blank: Blank,
): Pick<SpecDraft, "stockSheet" | "orderedSheet" | "layout"> => {
  if (spec.stockSheet && spec.orderedSheet)
    return pickSet(spec, ["stockSheet", "orderedSheet", "layout"]);
  return blank.w > 0 && blank.l > 0
    ? { orderedSheet: { widthIn: blank.w, lengthIn: blank.l, custom: true } }
    : {};
};

/** One pass through the laminator on the route. */
export const laminatorStep = (
  L: LaminationLam,
  what: string,
  layers: ReadonlyArray<{ readonly twoSheets?: true }>,
  ctx: QuotingContext,
): SpecRouteDraft => ({
  machineKey: "laminator",
  label: `Laminate ${what} (${num(L.crew)} people, glue at lamination)`,
  setupMinutes: num(L.setupMin),
  runPerHour: num(L.speed) / laminatorRuns(layers),
  basis: "pieces",
  operators: Math.max(1, num(L.crew)),
  machineCode: laminationRates(ctx).machineCode,
});

/** A piece's figures on the laminated piece, `f` of them made for each good one. */
const pieceValues = (
  which: LaminationPieceKey,
  c: CalcColumn | undefined,
  f: number,
): CalcColumn["values"] => {
  const [board, ink, insert] = ["material", "customInk", "insertCharge"].map((k) =>
    num(c?.values[k]),
  ) as [number, number, number];
  return {
    [`${which}Board`]: board * f,
    ...carriedParts(c, `${which}Board`, f),
    [`${which}Mach`]: (num(c?.costPerPc) - board - ink - insert) * f,
    ...(insert > 0 ? { [`${which}Insert`]: insert * f } : {}),
    ...(ink > 0 ? { customInk: ink * f } : {}),
    [`${which}Rule`]: c?.values.boardRule ?? null,
    [`${which}Msf`]: c?.msf ?? null,
  };
};

const calc = (I: LaminationInputs, ctx: QuotingContext): CalcResult => {
  const qtys = laminationQuantities(I);
  const priced = pricePieces(
    I,
    qtys.map((q) => laminationMade(I, q)),
    ctx,
  );
  const byBlank = laminationByBlank(I);
  const warnings = LAMINATION_PIECES.flatMap(({ key, label }) =>
    laminationPieceWarnings(priced[key], label),
  );
  const areaOf = ({ geometry: g }: PricedPiece) => (g.sqftBlank || 0) * g.blanks;
  const glueSqft = Math.min(areaOf(priced.outer), areaOf(priced.inner));
  if (!(glueSqft > 0)) {
    warnings.push(
      byBlank
        ? "Enter the blank width and length to price both pieces."
        : "Enter the box size to work out both blanks.",
    );
  } else if (!byBlank && !(num(I.L) > 0 && num(I.W) > 0 && num(I.D) > 0)) {
    warnings.push("Enter the box's length, width and depth: it is described without one.");
  }

  const work = { joins: 1, runs: laminatorRuns([I.outer, I.inner]), glueSqft };
  const columns = qtys.map((q, i) => {
    const f = laminationMade(I, q) / q;
    const cols = LAMINATION_PIECES.map(({ key, label }) => ({
      key,
      label,
      col: priced[key].columns[i],
    }));
    const unpriced = cols.find(({ col }) => col?.unpriced !== undefined);
    return laminationColumn(
      I,
      q,
      {
        cost: cols.reduce((a, { col }) => a + num(col?.costPerPc) * f, 0),
        printAdd: cols.reduce((a, { col }) => a + num(col?.values.printAdd), 0) * f,
        labourHrs: cols.map(({ col }) => num(col?.labourHrs)),
        values: Object.assign(
          { glueSqft },
          ...cols.map(({ key, col }) => pieceValues(key, col, f)),
        ),
        orderSheets: cols.flatMap(({ key, label, col }) =>
          (col?.orderSheets ?? []).map((s) => relabelLaminationSheet(s, key, label)),
        ),
        unpriced: unpriced && `${unpriced.label.toLowerCase()}: ${unpriced.col?.unpriced}`,
      },
      work,
    );
  });

  const rowsOf = (key: LaminationPieceKey, label: string): ReadonlyArray<CalcRow> => [
    {
      key: `${key}Board`,
      label: `${label} — board`,
      fmt: "money4",
      ...(key === "outer" ? { section: "Pieces" } : {}),
    },
    ...laminationBoardRows(columns, key, label),
    {
      key: `${key}Mach`,
      label: `${label} — ${LAMINATION_MACHINES[I[key].machine]}`,
      fmt: "money4",
    },
  ];
  const rows = [
    ...rowsOf("outer", "Outer"),
    // The boxes engine's own line for it, as the outer is priced there.
    ...priced.outer.result.rows.filter((r) => r.key === "customInk"),
    ...rowsOf("inner", "Inner"),
  ];

  const summary: Array<{ label: string; value: string }> = [
    { label: "Box inside", value: `${boxText(I)} in (L × W × D)` },
  ];
  const ownInner = laminationInnerOwnSize(I);
  if (byBlank) {
    const { outer, inner } = laminationPieceBlanks(I);
    summary.push({
      label: "Quoted by blank",
      value: ownInner
        ? `outer ${blankText(outer)} in, inner ${blankText(inner)} in`
        : `${blankText(outer)} in, both pieces`,
    });
  }
  const dims = laminationPieceDims(I);
  for (const { key, label } of LAMINATION_PIECES) {
    const { geometry: g, result } = priced[key];
    const { L, W, D } = dims[key];
    const same = key === "inner" && !ownInner;
    const board = laminationBoardText(I[key], ctx);
    const cutTo = same ? "the outer's blank" : key === "inner" ? "its own blank" : "the blank";
    const perMsf = result.summary.find((x) => x.label === "$/MSF")?.value;
    summary.push(
      {
        label,
        value: byBlank
          ? `${board} · cut to ${cutTo}`
          : `${flapLabel(I[key].flaps)} · ${board} · inside ${dimsText(L, W, D)}${same ? " (same as the outer)" : ""}`,
      },
      {
        label: `${label} blank`,
        value: `${blankText(g.blank)} in · ${fixed(g.sqftBlank, 3)} sq ft${g.blanks > 1 ? ` · ${g.blanks} sheets a box` : ""}${perMsf ? ` · ${perMsf}` : ""}`,
      },
    );
  }
  summary.push({
    label: "Laminating",
    value: laminatingText(I.lam, "", ` on ${fixed(glueSqft, 3)} sq ft`),
  });
  return laminationResult([priced.outer, priced.inner], columns, rows, summary, warnings);
};

const boxText = (I: LaminationInputs) => dimsText(I.L, I.W, I.D);
const blankText = (b: Blank) => dimsText(b.w, b.l);
/** A box size is typed (quoted by the blank, it is only for the description). */
const hasBox = (I: LaminationInputs) => num(I.L) > 0 && num(I.W) > 0;

const describe = (I: LaminationInputs, ctx: QuotingContext): QuoteDescription => {
  const printed = I.outer.machine === "jumboprint";
  const colours = printColours(I.outer.print);
  const byBlank = laminationByBlank(I);
  const box = !byBlank || hasBox(I);
  const ownInner = laminationInnerOwnSize(I);
  const blanks = laminationPieceBlanks(I);
  const { L, W, D } = laminationPieceDims(I).inner;
  const labelOf = (p: LaminationPiece) =>
    `${ctx.board.label(p.board)}${p.boardSupplied ? ", supplied by you" : ""}${p.twoSheets ? ", in two sheets" : ""}`;
  const outer = `${labelOf(I.outer)}${printed ? `, printed ${coloursText(colours, I.outer.print.inks)}` : ""}`;
  const inner = labelOf(I.inner);
  let pieces = [
    `Outer: ${flapLabel(I.outer.flaps)}, ${outer}`,
    `Inner: ${flapLabel(I.inner.flaps)}${ownInner ? ` ${dimsText(L, W, D)} in ID` : ""}, ${inner}`,
  ];
  if (byBlank)
    pieces = ownInner
      ? [
          `Outer: blank ${blankText(blanks.outer)} in, ${outer}`,
          `Inner: blank ${blankText(blanks.inner)} in, ${inner}`,
        ]
      : [
          `Blank ${blankText(blanks.outer)} in, outer and inner`,
          `Outer: ${outer}`,
          `Inner: ${inner}`,
        ];
  return {
    title: box ? `Laminated box ${boxText(I)} ID` : `Laminated blank ${blankText(blanks.outer)}`,
    dims: box ? { length: I.L, width: I.W, depth: I.D } : null,
    dimsAre: box ? "ID" : null,
    lines: [
      box
        ? `Laminated box · ${boxText(I)} in ID (L × W × D)`
        : `Laminated blank · ${blankText(blanks.outer)} in`,
      ...pieces,
      "Laminated together",
      ...(I.handHoles ? ["With hand holes"] : []),
    ],
    boardLabel: `Outer ${ctx.board.label(I.outer.board)} / inner ${ctx.board.label(I.inner.board)}`,
    colours: printed ? colours : 0,
    ...(printed && I.outer.print.inks ? { inks: I.outer.print.inks } : {}),
  };
};

/** What one piece puts on a won quote's spec. */
interface PieceCut {
  readonly sheets: ReadonlyArray<OrderSheet>;
  readonly notes: ReadonlyArray<string>;
  readonly innerSize?: NonNullable<SpecDraft["innerSize"]> | undefined;
}

/**
 * A sleeve's blank (height × length) and the panels scored across it, inches. Of its own size it
 * is as the boxes engine lays it out; following the outer, as the docket works it out
 * (`innerSleeveOf`): as tall as the outer's depth score, as long as its blank and scored where its
 * panels are. Null when there is no size or the outer has no scores to cut it to.
 */
const sleeveBlank = (I: LaminationInputs, outer: SpecDraft, inner: SpecDraft) => {
  if (laminationInnerOwnSize(I)) {
    const cross = inner.scores?.cross ?? [];
    const w = inner.blankWidthIn;
    const l = cross.length > 0 ? cross.reduce((a, b) => a + b, 0) : inner.blankLengthIn;
    return w > 0 && l > 0 ? { w, l, cross } : null;
  }
  const s16 = (v: number) => Math.round(v * 16);
  const cross = (outer.scores?.cross ?? []).map(s16);
  const sleeve = innerSleeveOf({
    // The depth the spec keeps, so the docket finds the same body.
    depth16ths: s16(I.D),
    blankLength16ths: cross.reduce((a, b) => a + b, 0),
    millScores16ths: (outer.scores?.mill ?? []).map(s16),
    crossScores16ths: cross,
  });
  return (
    sleeve && {
      w: sleeve.blankWidth16ths / 16,
      l: sleeve.blankLength16ths / 16,
      cross: sleeve.crossScores16ths.map((p) => p / 16),
    }
  );
};

/** The inner sleeve, cut one to a sheet its blank's size or from its stock sheet. */
const sleeveCut = (
  I: LaminationInputs,
  outer: SpecDraft,
  inner: SpecDraft,
  made: number,
  ctx: QuotingContext,
): PieceCut => {
  const own = laminationInnerOwnSize(I);
  const blank = sleeveBlank(I, outer, inner);
  const boardLabel = laminationBoardText(I.inner, ctx);
  const panels = blank?.cross.map(inchesText).join(" | ");
  const { L, W, D } = laminationPieceDims(I).inner;
  const size = blank && `${blankText(blank)} in`;
  const said = own
    ? `its own size: inside ${dimsText(L, W, D)} in${size ? `, blank ${size}` : ""}${panels ? `, scored at ${panels}` : ""}`
    : `the same size as the outer: ${size ? `${size}, scored where the outer's panels are` : "cut to the outer's blank and cross scores"}`;
  const notes = [`  Sleeve, ${said}`, ...(own || blank ? [`  Board: ${boardLabel}`] : [])];
  if (!blank) return { sheets: [], notes };

  const priced = inner.sheets[0];
  const perBox = I.inner.twoSheets ? 2 : 1;
  const oversPct = priced?.oversPct ?? 0;
  const sheets = ceilInt(made * perBox * (1 + oversPct / 100));
  const sheet: OrderSheet = {
    ...(I.inner.stockSheet && priced
      ? priced
      : {
          sheetW: blank.w,
          sheetL: blank.l,
          up: 1,
          piecesPerUnit: perBox,
          oversPct,
          sheetsNet: made * perBox,
          sheets,
          msf: (sheets * blank.w * blank.l) / 144 / 1000,
          boardLabel,
          yieldPct: null,
        }),
    key: "inner-sleeve",
    label: "Inner sleeve",
    scores: panels ? `across at ${own ? "its" : "the outer's"} panels ${panels}` : "none",
  };
  return {
    sheets: [sheet],
    notes: [...notes, `  ${laminationOrderText(sheet, I.inner.stockSheet !== null)}`],
    ...(own
      ? {
          innerSize: {
            blankWidthIn: blank.w,
            blankLengthIn: blank.l,
            crossIn: [...blank.cross],
          },
        }
      : {}),
  };
};

/** Quoted by the blank, a piece is cut to it, one to a sheet. */
const blankCut = (
  I: LaminationInputs,
  which: LaminationPieceKey,
  label: string,
  blank: Blank,
  spec: SpecDraft,
  ctx: QuotingContext,
): PieceCut => {
  const p = I[which];
  const stock = p.stockSheet !== null;
  const sheet = spec.sheets[0];
  return {
    sheets: spec.sheets.map((s) =>
      relabelLaminationSheet({ ...s, label: stock ? "Stock sheet" : "Blank" }, which, label),
    ),
    notes: [
      `  Cut to the blank ${blankText(blank)} in${p.twoSheets ? ", two to a box" : ""}`,
      `  Board: ${laminationBoardText(p, ctx)}`,
      ...(sheet && sheet.sheets > 0 ? [`  ${laminationOrderText(sheet, stock)}`] : []),
    ],
    ...(which === "inner" && blank.w > 0 && blank.l > 0
      ? { innerSize: { blankWidthIn: blank.w, blankLengthIn: blank.l, crossIn: [] } }
      : {}),
  };
};

/**
 * The spec is the outer's, with the inner sleeve's board and, when it doesn't follow the outer's
 * scores, its size. Quoted by the blank it has no scores, so the sleeve keeps its blank.
 */
const toSpec = (I: LaminationInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const q = num(column.qty);
  const made = laminationMade(I, q);
  const priced = pricePieces(I, [made], ctx);
  const specOf = (p: PricedPiece) => p.toSpec(p.columns[0] as CalcColumn);
  const specs = { outer: specOf(priced.outer), inner: specOf(priced.inner) };
  const { outer } = specs;
  const byBlank = laminationByBlank(I);
  const cutOf = (which: LaminationPieceKey, label: string): PieceCut => {
    if (byBlank) return blankCut(I, which, label, priced[which].geometry.blank, specs[which], ctx);
    if (which === "inner") return sleeveCut(I, outer, specs.inner, made, ctx);
    return {
      sheets: outer.sheets.map((s) => relabelLaminationSheet(s, which, label)),
      notes: outer.jobNotes
        .filter((x) => x && !/^(Priced column|Freight)/.test(x))
        .map((x) => `  ${x}`),
    };
  };
  const pieces = LAMINATION_PIECES.map(({ key, label }) => ({
    label,
    ...cutOf(key, label),
    route: specs[key].route.map((r) => ({ ...r, label: `${label}: ${r.label}`, piece: key })),
  }));
  const supplied = LAMINATION_PIECES.filter(({ key }) => I[key].boardSupplied);
  const innerSize = pieces[1]?.innerSize;
  const d = describe(I, ctx);
  const printed = I.outer.machine === "jumboprint";
  const { blank } = priced.outer.geometry;
  const box = !byBlank || hasBox(I);
  const title = byBlank
    ? `${d.title} · quoted by the blank, ${blankText(laminationPieceBlanks(I).outer)} in`
    : `Laminated box: ${boxText(I)} in ID`;
  return {
    style: "Laminated",
    description: [d.title, ...d.lines.slice(1)].join(", "),
    lengthIn: box ? I.L : 0,
    widthIn: box ? I.W : 0,
    depthIn: box ? I.D : 0,
    blankWidthIn: blank.w,
    blankLengthIn: blank.l,
    numberUp: priced.outer.geometry.orderLine.up,
    // The outer piece is the box: its sheet, scores, joint, closure, pallet quantity and die.
    ...(byBlank
      ? laminationSheetOf(outer, blank)
      : pickSet(outer, [
          "layout",
          "orderedSheet",
          "stockSheet",
          "glueFlapIn",
          "scores",
          "joint",
          "closure",
          "palletQty",
          "bundleQty",
          "dieRef",
        ])),
    dieCut: false,
    printed,
    colours: printed ? printColours(I.outer.print) : 0,
    ...pickSet(d, ["inks"]),
    board: I.outer.boardSupplied ? null : I.outer.board,
    ...(I.outer.boardSupplied ? { suppliedBoard: I.outer.board } : {}),
    boardLabel: ctx.board.label(I.outer.board),
    route: [
      ...pieces.flatMap((p) => p.route),
      laminatorStep(I.lam, "outer and inner", [I.outer, I.inner], ctx),
    ],
    sheets: pieces.flatMap((p) => p.sheets),
    jobNotes: [
      `${title} · ${intText(q)} good pieces (${intText(made)} made, ${num(I.lam.spoilPct)}% spoilage)`,
      ...pieces.flatMap((p) => [`${p.label} —`, ...p.notes]),
      `Laminate: glue at the laminator, ${num(I.lam.crew)} people, set-up ${num(I.lam.setupMin)} min`,
      ...(byBlank ? ["Scores: none worked out from a blank; add them on the item"] : []),
    ],
    innerSleeve: true,
    ...(innerSize ? { innerSize } : {}),
    // The item has no board for a piece the customer sends, so the job sheet says it.
    ...(supplied.length > 0
      ? {
          floorNotes: supplied.map(
            ({ key, label }) => `${label}: ${suppliedBoardNote(ctx.board.label(I[key].board))}`,
          ),
        }
      : {}),
    ...(I.outer.twoSheets ? { piecesPerUnit: 2 } : {}),
    ...(I.inner.twoSheets ? { innerPieces: 2 } : {}),
    ...(I.inner.boardSupplied
      ? {}
      : {
          innerBoard: {
            board: I.inner.board,
            boardLabel: ctx.board.label(I.inner.board),
            ...(I.inner.stockSheet ? { stockSheet: I.inner.stockSheet } : {}),
          },
        }),
    ...(I.handHoles ? { handHoles: "full_cut" as const } : {}),
    ...(printed ? { printMethod: "flexo" as const } : {}),
  };
};

/** Laminated (rl-erp legacy/js/templates/laminate.js, 'lamination'). Rates key "lamination". */
export const laminationEngine: QuoteEngine<LaminationInputs> = {
  id: "lamination",
  title: "Laminated",
  sub: "An outer and an inner piece laminated together",
  group: "Laminated & kitted",
  order: 90,
  ratesKey: "lamination",
  columnModes: ["qty"],
  unit: "pieces",
  defaults,
  normalize,
  atTodaysRates: laminationAtTodaysRates,
  calc,
  describe,
  toSpec,
  defaultRates: () => clone(LAMINATION_DEFAULT_RATES),
  rates: laminationRates,
};
