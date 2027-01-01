import { innerSleeveOf } from "../../Lamination.ts";
import type { BoardSpec } from "../../Quote.ts";
import { CUSTOMER_BOARD_TEXT, INSERT_CHARGE_TEXT, normalizeBoardSpec } from "../board.ts";
import {
  breakGp,
  clone,
  columnLabel,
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
  OneTimeCharge,
  OrderSheet,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecRouteDraft,
} from "../types.ts";
import { carriedParts, materialPartRows } from "./boxes/material-parts.ts";
import { coloursText, normalizePrint, printColours } from "./boxes/print.ts";
import {
  type BoxesInputs,
  type FlapStyle,
  type FlatPiece,
  type PieceStockSheet,
  type PricedPiece,
  priceFlatPiece,
  priceSlottedPiece,
  readPieceStockSheet,
  type SlottedPiece,
} from "./boxes.ts";
import type { LaminationDieCutInputs } from "./lamination-die-cut.ts";
import type { LaminationSheetType } from "./lamination-die-sheet.ts";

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

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const div = (a: number, b: number) => (b && Number.isFinite(b) ? a / b : 0);
const fixedFormats = new Map<number, Intl.NumberFormat>();
const fixed = (v: number, dp: number) => {
  let nf = fixedFormats.get(dp);
  if (!nf) {
    nf = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 0, maximumFractionDigits: dp });
    fixedFormats.set(dp, nf);
  }
  return nf.format(v);
};
const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money = (v: number) => `$${money2Format.format(v)}`;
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
export const newLaminationPiece = (which: LaminationPieceKey): LaminationPiece => ({
  flaps: which === "outer" ? "HSC" : "SLEEVE",
  board: newLaminationBoard(which === "outer" ? "C" : "B"),
  L: null,
  W: null,
  D: null,
  ownSize: false,
  blankW: null,
  blankL: null,
  machine: which === "outer" ? "jumbo" : "aopack",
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

const nullableSize = (v: unknown, fallback: number | null): number | null => {
  if (v === null || v === "") return null;
  if (v === undefined) return fallback;
  const x = numOr(v, Number.NaN);
  return Number.isFinite(x) ? Math.max(0, x) : fallback;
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

const normalizePiece = (raw: unknown, which: LaminationPieceKey): LaminationPiece => {
  const d = newLaminationPiece(which);
  const o = isRecord(raw) ? raw : {};
  const flaps = LAMINATION_FLAPS.some((f) => f.value === o.flaps)
    ? (o.flaps as FlapStyle)
    : d.flaps;
  let machine: LaminationMachine =
    o.machine === "aopack" || o.machine === "jumbo" || o.machine === "jumboprint"
      ? o.machine
      : "jumbo";
  if (o.machine === undefined) machine = d.machine;
  // Only the outer is printed.
  if (which === "inner" && machine === "jumboprint") machine = "jumbo";
  const ov = numOr(o.msfOverride, 0);
  // A quote saved while the outer still followed the box inside ("auto") kept whatever size
  // had been typed before: it was not in use, so it is dropped. The inner's is read only when
  // it has a size of its own: an older quote's inner always followed the outer.
  const ownSize = which === "inner" && o.ownSize === true;
  const typed = which === "inner" ? ownSize : o.auto !== true;
  return {
    flaps,
    board: normalizeLaminationBoard(o.board, d.board),
    L: typed ? nullableSize(o.L, d.L) : null,
    W: typed ? nullableSize(o.W, d.W) : null,
    D: typed ? nullableSize(o.D, d.D) : null,
    ownSize,
    blankW: ownSize ? nullableSize(o.blankW, null) : null,
    blankL: ownSize ? nullableSize(o.blankL, null) : null,
    machine,
    glueTab: Math.max(0, numOr(o.glueTab, d.glueTab)),
    print: normalizePrint(o.print, d.print),
    msfOverride: ov > 0 ? ov : null,
    stockSheet: readPieceStockSheet(o.stockSheet),
    ...laminationPieceFlags(o),
  };
};

/** What a laminated piece or layer says beside its size and board; nothing on older quotes. */
export const laminationPieceFlags = (o: {
  readonly twoSheets?: unknown;
  readonly boardSupplied?: unknown;
}): { readonly twoSheets?: true; readonly boardSupplied?: true } => ({
  ...(o.twoSheets === true ? { twoSheets: true } : {}),
  ...(o.boardSupplied === true ? { boardSupplied: true } : {}),
});

/** The laminator's figures as saved, each missing one taking the fallback's. */
export const normalizeLaminationLam = (raw: unknown, d: LaminationLam): LaminationLam => {
  const lam = isRecord(raw) ? raw : {};
  return {
    setupMin: Math.max(0, numOr(lam.setupMin, d.setupMin)),
    crew: Math.max(0, numOr(lam.crew, d.crew)),
    ratePerPerson: Math.max(0, numOr(lam.ratePerPerson, d.ratePerPerson)),
    speed: Math.max(0, numOr(lam.speed, d.speed)),
    adhesivePerMSF: Math.max(0, numOr(lam.adhesivePerMSF, d.adhesivePerMSF)),
    spoilPct: Math.max(0, numOr(lam.spoilPct, d.spoilPct)),
  };
};

/** The laminator's figures a new quote copies from the rate table. */
export const laminationLamOf = (R: LaminationRateTable): LaminationLam => ({
  setupMin: R.setupMin,
  crew: R.crew,
  ratePerPerson: R.ratePerPerson,
  speed: R.speed,
  adhesivePerMSF: R.adhesivePerMSF,
  spoilPct: R.spoilPct,
});

/** The laminator's figures brought up to the rate table's (`copied-rates.ts`). */
export const laminationAtTodaysRates = <
  I extends { readonly lam: LaminationLam; readonly setupFigures?: SetupFigures },
>(
  I: I,
  ctx: QuotingContext,
): I => {
  const R = laminationRates(ctx);
  const figure = (key: keyof LaminationLam, perJob = true) => ({
    onQuote: I.lam[key],
    today: R[key],
    perJob,
  });
  const { values, setupFigures } = refreshFigures(
    {
      setupMin: figure("setupMin"),
      crew: figure("crew"),
      ratePerPerson: figure("ratePerPerson", false),
      speed: figure("speed"),
      adhesivePerMSF: figure("adhesivePerMSF", false),
      spoilPct: figure("spoilPct"),
    },
    I.setupFigures,
  );
  return { ...I, lam: values, setupFigures };
};

const normalize = (raw: unknown, ctx: QuotingContext): LaminationInputs => {
  const d = defaults(ctx);
  if (!isRecord(raw)) return d;
  const columns = normalizeColumns(raw.columns, d.columns);
  return {
    columns: { mode: "qty", values: columns.values },
    L: Math.max(0, numOr(raw.L, d.L)),
    W: Math.max(0, numOr(raw.W, d.W)),
    D: Math.max(0, numOr(raw.D, d.D)),
    sizeBy: raw.sizeBy === "blank" ? "blank" : "inside",
    blankW: Math.max(0, numOr(raw.blankW, d.blankW)),
    blankL: Math.max(0, numOr(raw.blankL, d.blankL)),
    outer: normalizePiece(raw.outer, "outer"),
    inner: { ...normalizePiece(raw.inner, "inner"), flaps: "SLEEVE" },
    ...(raw.handHoles === true && raw.sizeBy !== "blank" ? { handHoles: true as const } : {}),
    lam: normalizeLaminationLam(raw.lam, d.lam),
    marginPct: numOr(raw.marginPct, d.marginPct),
    ...gpByColIfAny(raw),
    ...setupFiguresPart(raw),
  };
};

// ---------------------------------------------------------------------------------------
// Sizes and pieces

export interface LaminationDims {
  readonly L: number;
  readonly W: number;
  readonly D: number;
}

/** The outer's own inside size is typed in full (else it is made to the box inside). */
export const laminationOuterTyped = (I: Pick<LaminationInputs, "outer">): boolean => {
  const p = I.outer;
  return num(p.L) > 0 && num(p.W) > 0 && (num(p.D) > 0 || p.flaps === "SLEEVE");
};

/** The inner's own inside size is typed in full (a sleeve: length, width and height). */
export const laminationInnerTyped = (I: Pick<LaminationInputs, "inner">): boolean => {
  const p = I.inner;
  return p.ownSize && num(p.L) > 0 && num(p.W) > 0 && num(p.D) > 0;
};

/** Quoted by the typed blank, not by style and inside size. */
export const laminationByBlank = (I: Pick<LaminationInputs, "sizeBy">): boolean =>
  I.sizeBy === "blank";

/** The inside size each piece is made to (rl-erp `pieceDims`). */
export const laminationPieceDims = (
  I: LaminationInputs,
): {
  readonly inner: LaminationDims;
  readonly outer: LaminationDims;
} => {
  const box = { L: I.L, W: I.W, D: I.D };
  const p = I.outer;
  const outer = laminationOuterTyped(I) ? { L: num(p.L), W: num(p.W), D: num(p.D) } : box;
  // The sleeve is the outer's size until it has its own, typed in full.
  const q = I.inner;
  const inner = laminationInnerTyped(I) ? { L: num(q.L), W: num(q.W), D: num(q.D) } : outer;
  return { outer, inner };
};

/**
 * Each piece's blank when quoted by the blank, inches (w across the flutes): the outer's is the
 * typed blank; the inner's is its own once both sides are typed, else the outer's.
 */
export const laminationPieceBlanks = (
  I: LaminationInputs,
): {
  readonly outer: { readonly w: number; readonly l: number };
  readonly inner: { readonly w: number; readonly l: number };
} => {
  const outer = { w: num(I.blankW), l: num(I.blankL) };
  const q = I.inner;
  const own = q.ownSize && num(q.blankW) > 0 && num(q.blankL) > 0;
  return { outer, inner: own ? { w: num(q.blankW), l: num(q.blankL) } : outer };
};

/**
 * The inner has a size of its own that differs from the outer's, as the quote is sized: also
 * when only one of them is joined from two sheets.
 */
export const laminationInnerOwnSize = (I: LaminationInputs): boolean => {
  if (I.inner.twoSheets !== I.outer.twoSheets) return true;
  if (laminationByBlank(I)) {
    const b = laminationPieceBlanks(I);
    return b.inner.w !== b.outer.w || b.inner.l !== b.outer.l;
  }
  if (!laminationInnerTyped(I)) return false;
  const d = laminationPieceDims(I);
  return (
    d.inner.L !== d.outer.L ||
    d.inner.W !== d.outer.W ||
    d.inner.D !== d.outer.D ||
    num(I.inner.glueTab) !== num(I.outer.glueTab)
  );
};

/**
 * The inner as priced: a sleeve, whatever an old quote saved, with its own glue tab when it
 * has its own size, else the outer's.
 */
const innerSleevePiece = (I: LaminationInputs): LaminationPiece => ({
  ...I.inner,
  flaps: "SLEEVE",
  glueTab: laminationInnerTyped(I) ? I.inner.glueTab : I.outer.glueTab,
});

const slottedPiece = (
  p: LaminationPiece,
  which: LaminationPieceKey,
  dims: LaminationDims,
  handHoles = false,
) =>
  ({
    flaps: p.flaps,
    board: p.board,
    L: dims.L,
    W: dims.W,
    D: dims.D,
    glueTab: p.glueTab,
    machine: which === "inner" && p.machine === "jumboprint" ? "jumbo" : p.machine,
    print: p.print,
    msfOverride: p.msfOverride,
    stockSheet: p.stockSheet,
    ...laminationPieceFlags(p),
    handHoles,
  }) satisfies SlottedPiece;

/**
 * The outer's blank as its style and inside size lay it out, inches (w across the flutes): what
 * the blank starts from when the quote switches to quoting by the blank size.
 */
export const laminationOuterBlank = (
  I: LaminationInputs,
  ctx: QuotingContext,
): { readonly w: number; readonly l: number } =>
  laminationPieceBlank({ ...I, sizeBy: "inside" }, "outer", ctx);

/** The laminated piece a die cuts out of a laminated sheet, when it can be laid out on one. */
export const laminationSheetType: LaminationSheetType<LaminationInputs> = {
  piece: (I) =>
    laminationByBlank(I) &&
    !laminationInnerOwnSize(I) &&
    !I.outer.twoSheets &&
    num(I.blankW) > 0 &&
    num(I.blankL) > 0
      ? { w: num(I.blankW), l: num(I.blankL) }
      : null,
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
): { readonly w: number; readonly l: number } => {
  if (laminationByBlank(I)) {
    const b = laminationPieceBlanks(I)[which];
    return I[which].twoSheets ? { w: b.w, l: b.l / 2 } : b;
  }
  const p = which === "inner" ? innerSleevePiece(I) : I.outer;
  const dims = laminationPieceDims(I)[which];
  const g = priceSlottedPiece(slottedPiece(p, which, dims), [1], ctx).geometry;
  return { w: g.blank.w, l: g.blank.l };
};

/** Good laminated pieces → pieces made, with the lamination spoilage. */
const madeOf = (I: LaminationInputs) => {
  const spoil = Math.max(0, num(I.lam.spoilPct)) / 100;
  return (q: number) => Math.ceil(q * (1 + spoil) - 1e-9);
};

/** A piece cut to its blank (`laminationPieceBlanks`). */
const flatPiece = (I: LaminationInputs, p: LaminationPiece, which: LaminationPieceKey) =>
  ({
    board: p.board,
    W: laminationPieceBlanks(I)[which].w,
    L: laminationPieceBlanks(I)[which].l,
    machine: which === "inner" && p.machine === "jumboprint" ? "jumbo" : p.machine,
    print: p.print,
    msfOverride: p.msfOverride,
    stockSheet: p.stockSheet,
    ...laminationPieceFlags(p),
  }) satisfies FlatPiece;

/**
 * Each piece priced at the made quantities: on the Slotted boxes engine, or as a flat piece
 * cut to the typed blank.
 */
const pricePieces = (I: LaminationInputs, made: ReadonlyArray<number>, ctx: QuotingContext) => {
  const dims = laminationPieceDims(I);
  if (laminationByBlank(I)) {
    const outer = priceFlatPiece(flatPiece(I, I.outer, "outer"), made, ctx);
    const inner = priceFlatPiece(flatPiece(I, I.inner, "inner"), made, ctx);
    return { dims, outer, inner } as const;
  }
  const outer = priceSlottedPiece(
    slottedPiece(I.outer, "outer", dims.outer, I.handHoles),
    made,
    ctx,
  );
  const inner = priceSlottedPiece(
    slottedPiece(innerSleevePiece(I), "inner", dims.inner, I.handHoles),
    made,
    ctx,
  );
  return { dims, outer, inner } as const;
};

const quantities = (I: LaminationInputs) =>
  [...new Set(I.columns.values.map((x) => Math.round(num(x))).filter((x) => x > 0))].sort(
    (a, b) => a - b,
  );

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

const pieceSummaryValue = (p: PricedPiece, label: string) =>
  p.result.summary.find((x) => x.label === label)?.value ?? "";

// ---------------------------------------------------------------------------------------
// Calc

const calc = (I: LaminationInputs, ctx: QuotingContext): CalcResult => {
  const L = I.lam;
  const warnings: Array<string> = [];
  const qtys = quantities(I);
  const runQ = madeOf(I);
  const { dims, outer, inner } = pricePieces(I, qtys.map(runQ), ctx);
  const P = { outer, inner } as const;
  const byBlank = laminationByBlank(I);
  for (const { key, label } of LAMINATION_PIECES) {
    for (const w of P[key].result.warnings) {
      if (/small runs/i.test(w) || /work out the blank/i.test(w)) continue;
      warnings.push(`${label}: ${w}`);
    }
  }
  const areaOf = (p: PricedPiece) => (p.geometry.sqftBlank || 0) * p.geometry.blanks;
  const glueSqft = Math.min(areaOf(outer), areaOf(inner));
  // Two halves of a product go through the laminator one after the other; two sheets on one
  // whole piece go through with it.
  const runs = laminatorRuns([I.outer, I.inner]);
  if (!(glueSqft > 0)) {
    warnings.push(
      byBlank
        ? "Enter the blank width and length to price both pieces."
        : "Enter the box size to work out both blanks.",
    );
  } else if (!byBlank && !(num(I.L) > 0 && num(I.W) > 0 && num(I.D) > 0)) {
    warnings.push("Enter the box's length, width and depth: it is described without one.");
  }
  const crewRate = num(L.crew) * num(L.ratePerPerson);

  const columns: Array<CalcColumn> = qtys.map((q, i) => {
    const po = outer.columns[i];
    const pi = inner.columns[i];
    const made = runQ(q);
    const f = q > 0 ? made / q : 1;
    const v = (c: CalcColumn | undefined, k: string) => num(c?.values[k]);
    const outerPc = num(po?.costPerPc) * f;
    const innerPc = num(pi?.costPerPc) * f;
    const lamSetup = q > 0 ? ((num(L.setupMin) / 60) * crewRate) / q : 0;
    const lamRun = runs * div(crewRate, num(L.speed)) * f;
    const glue = (glueSqft / 1000) * num(L.adhesivePerMSF) * f;
    const cost = outerPc + innerPc + lamSetup + lamRun + glue;
    const m = Math.min(0.95, Math.max(0, num(breakGp(I.gpByCol, `q${q}`, num(I.marginPct))) / 100));
    const printAdd = (v(po, "printAdd") + v(pi, "printAdd")) * f;
    const price = q > 0 ? cost / (1 - m) + printAdd : 0;
    const labourHrs =
      (q > 0 ? num(L.setupMin) / 60 + runs * div(made, num(L.speed)) : 0) * num(L.crew) +
      num(po?.labourHrs) +
      num(pi?.labourHrs);
    const values: Record<string, number | string | null> = {
      made,
      outerBoard: v(po, "material") * f,
      ...carriedParts(po, "outerBoard", f),
      outerMach:
        (num(po?.costPerPc) - v(po, "material") - v(po, "customInk") - v(po, "insertCharge")) * f,
      ...(v(po, "insertCharge") > 0 ? { outerInsert: v(po, "insertCharge") * f } : {}),
      ...(v(po, "customInk") > 0 ? { customInk: v(po, "customInk") * f } : {}),
      innerBoard: v(pi, "material") * f,
      ...carriedParts(pi, "innerBoard", f),
      innerMach: (num(pi?.costPerPc) - v(pi, "material") - v(pi, "insertCharge")) * f,
      ...(v(pi, "insertCharge") > 0 ? { innerInsert: v(pi, "insertCharge") * f } : {}),
      lamSetup,
      lamRun,
      glue,
      costShown: cost,
      marginShown: m * 100,
      printAdd,
      sell: price,
      orderTotal: price * q,
      labourHrs,
      // Hints for the form (no rows): the glue area and each piece's board MSF at this column.
      glueSqft,
      outerRule: po?.values.boardRule ?? null,
      innerRule: pi?.values.boardRule ?? null,
      outerMsf: po?.msf ?? null,
      innerMsf: pi?.msf ?? null,
    };
    return {
      key: `q${q}`,
      label: columnLabel("qty", q),
      qty: q,
      sqft: null,
      msf: null,
      costPerPc: cost,
      pricePerPc: price,
      total: price * q,
      marginPct: marginOf(price, cost),
      gpPct: m * 100,
      labourHrs,
      values,
      orderSheets: [
        ...(po?.orderSheets ?? []).map((s) => relabelLaminationSheet(s, "outer", "Outer piece")),
        ...(pi?.orderSheets ?? []).map((s) => relabelLaminationSheet(s, "inner", "Inner piece")),
      ],
      ...(po?.unpriced !== undefined
        ? { unpriced: `outer piece: ${po.unpriced}` }
        : pi?.unpriced !== undefined
          ? { unpriced: `inner piece: ${pi.unpriced}` }
          : {}),
    };
  });

  // The boxes engine's own line for it, as the outer is priced there.
  const customInkRow = outer.result.rows.find((r) => r.key === "customInk");
  const ruleRow = (key: string, which: string): ReadonlyArray<CalcRow> =>
    columns.some((c) => c.values[key])
      ? [{ key, label: `${which} — small-run board price`, fmt: "text" }]
      : [];
  const insertRow = (key: string, which: string): ReadonlyArray<CalcRow> =>
    columns.some((c) => c.values[key])
      ? [{ key, label: `${which} — ${INSERT_CHARGE_TEXT.toLowerCase()}`, fmt: "money4" }]
      : [];
  const rows: Array<CalcRow> = [
    { key: "made", label: "Pieces made (incl. spoilage)", fmt: "int", section: "Quantity" },
    { key: "outerBoard", label: "Outer — board", fmt: "money4", section: "Pieces" },
    ...materialPartRows(columns, "outerBoard", "Outer"),
    ...ruleRow("outerRule", "Outer"),
    ...insertRow("outerInsert", "Outer"),
    { key: "outerMach", label: `Outer — ${LAMINATION_MACHINES[I.outer.machine]}`, fmt: "money4" },
    ...(customInkRow ? [customInkRow] : []),
    { key: "innerBoard", label: "Inner — board", fmt: "money4" },
    ...materialPartRows(columns, "innerBoard", "Inner"),
    ...ruleRow("innerRule", "Inner"),
    ...insertRow("innerInsert", "Inner"),
    {
      key: "innerMach",
      label: `Inner — ${I.inner.machine === "aopack" ? "AOpack" : "Jumbo"}`,
      fmt: "money4",
    },
    { key: "lamSetup", label: "Laminator set-up", fmt: "money4", section: "Laminating" },
    { key: "lamRun", label: "Laminating", fmt: "money4" },
    { key: "glue", label: "Glue", fmt: "money4" },
    { key: "costShown", label: "Total cost / pc", fmt: "money4", strong: true, section: "Price" },
    { key: "marginShown", label: "Margin", fmt: "pct" },
  ];
  if (columns.some((c) => num(c.values.printAdd) > 0)) {
    rows.push({ key: "printAdd", label: "Print add-on", fmt: "money4" });
  }
  rows.push(
    { key: "sell", label: "Selling price", fmt: "money4", strong: true },
    { key: "orderTotal", label: "Total $", fmt: "money" },
    { key: "labourHrs", label: "Labour hrs", fmt: "num", hint: "Person-hours" },
  );

  const dimTxt = (d: LaminationDims) => [d.L, d.W, d.D].map(inchesText).join(" × ");
  const summary: Array<{ label: string; value: string }> = [
    { label: "Box inside", value: `${dimTxt({ L: I.L, W: I.W, D: I.D })} in (L × W × D)` },
  ];
  const ownInner = laminationInnerOwnSize(I);
  if (byBlank) {
    const b = laminationPieceBlanks(I);
    const bt = (x: { w: number; l: number }) => `${inchesText(x.w)} × ${inchesText(x.l)} in`;
    summary.push({
      label: "Quoted by blank",
      value: ownInner
        ? `outer ${bt(b.outer)}, inner ${bt(b.inner)}`
        : `${bt(b.outer)}, both pieces`,
    });
  }
  for (const { key, label } of LAMINATION_PIECES) {
    const p = P[key];
    const g = p.geometry;
    const same = key === "inner" && !ownInner;
    const said = I[key].boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : "";
    summary.push({
      label,
      value: byBlank
        ? `${ctx.board.label(I[key].board) || "—"}${said} · cut to ${same ? "the outer's blank" : key === "inner" ? "its own blank" : "the blank"}`
        : `${flapLabel(I[key].flaps)} · ${ctx.board.label(I[key].board) || "—"}${said} · inside ${dimTxt(dims[key])}${
            same ? " (same as the outer)" : ""
          }`,
    });
    const per = pieceSummaryValue(p, "$/MSF");
    summary.push({
      label: `${label} blank`,
      value: `${inchesText(g.blank.w)} × ${inchesText(g.blank.l)} in · ${fixed(g.sqftBlank, 3)} sq ft${g.blanks > 1 ? ` · ${g.blanks} sheets a box` : ""}${per ? ` · ${per}` : ""}`,
    });
  }
  summary.push({
    label: "Laminating",
    value: `${num(L.crew)} people × ${money(num(L.ratePerPerson))}/hr · set-up ${num(L.setupMin)} min · ${intText(num(L.speed))} pcs/hr · glue ${money(num(L.adhesivePerMSF))}/MSF on ${fixed(glueSqft, 3)} sq ft · spoilage ${num(L.spoilPct)}%`,
  });
  const oneTime: Array<OneTimeCharge> = [];
  const pieces = [...outer.result.oneTime, ...inner.result.oneTime].filter(
    (x) => x.kind === "plates",
  );
  const plates = oneTimeCharge(
    { key: "plates", label: "Printing plates", kind: "plates" },
    pieces.reduce((a, x) => a + x.amount, 0),
    pieces.some((x) => x.toConfirm),
    pieces[0]?.status,
  );
  for (const p of plates) summary.push({ label: "Printing plates", value: oneTimeAmountText(p) });
  oneTime.push(...plates);
  return {
    columns,
    rows,
    summary,
    warnings: [...new Set(warnings)],
    nearBreaks: [],
    oneTime,
    alternatives: [],
  };
};

// ---------------------------------------------------------------------------------------
// Describe and spec

const boxText = (I: LaminationInputs) => [I.L, I.W, I.D].map(inchesText).join(" × ");
const blankText = (I: LaminationInputs) =>
  `${inchesText(num(I.blankW))} × ${inchesText(num(I.blankL))}`;
/** A box size is typed (quoted by the blank, it is only for the description). */
const hasBox = (I: LaminationInputs) => num(I.L) > 0 && num(I.W) > 0;

const describe = (I: LaminationInputs, ctx: QuotingContext): QuoteDescription => {
  const colours = printColours(I.outer.print);
  const printed = I.outer.machine === "jumboprint";
  const labelOf = (p: LaminationPiece) =>
    `${ctx.board.label(p.board)}${p.boardSupplied ? ", supplied by you" : ""}${p.twoSheets ? ", in two sheets" : ""}`;
  const outerLabel = labelOf(I.outer);
  const innerLabel = labelOf(I.inner);
  const byBlank = laminationByBlank(I);
  const box = !byBlank || hasBox(I);
  const printedText = printed ? `, printed ${coloursText(colours, I.outer.print.inks)}` : "";
  const ownInner = laminationInnerOwnSize(I);
  const blanks = laminationPieceBlanks(I);
  const bt = (x: { w: number; l: number }) => `${inchesText(x.w)} × ${inchesText(x.l)}`;
  const innerDims = laminationPieceDims(I).inner;
  return {
    title: box ? `Laminated box ${boxText(I)} ID` : `Laminated blank ${blankText(I)}`,
    dims: box ? { length: I.L, width: I.W, depth: I.D } : null,
    dimsAre: box ? "ID" : null,
    lines: byBlank
      ? [
          box
            ? `Laminated box · ${boxText(I)} in ID (L × W × D)`
            : `Laminated blank · ${blankText(I)} in`,
          ...(ownInner
            ? [
                `Outer: blank ${bt(blanks.outer)} in, ${outerLabel}${printedText}`,
                `Inner: blank ${bt(blanks.inner)} in, ${innerLabel}`,
              ]
            : [
                `Blank ${blankText(I)} in, outer and inner`,
                `Outer: ${outerLabel}${printedText}`,
                `Inner: ${innerLabel}`,
              ]),
          "Laminated together",
        ]
      : [
          `Laminated box · ${boxText(I)} in ID (L × W × D)`,
          `Outer: ${flapLabel(I.outer.flaps)}, ${outerLabel}${printedText}`,
          ownInner
            ? `Inner: ${flapLabel(I.inner.flaps)} ${[innerDims.L, innerDims.W, innerDims.D].map(inchesText).join(" × ")} in ID, ${innerLabel}`
            : `Inner: ${flapLabel(I.inner.flaps)}, ${innerLabel}`,
          "Laminated together",
          ...(I.handHoles ? ["With hand holes"] : []),
        ],
    boardLabel: `Outer ${ctx.board.label(I.outer.board)} / inner ${ctx.board.label(I.inner.board)}`,
    colours: printed ? colours : 0,
    ...(printed && I.outer.print.inks ? { inks: I.outer.print.inks } : {}),
  };
};

/**
 * The sheets to order for the inner sleeve, worked out as the docket does (`innerSleeveOf`):
 * as tall as the outer's depth score and as long as the outer's blank, one per sheet, scored
 * across where the outer's panels are. Null when the outer has no scores to cut it to.
 */
const sleeveSheet = (
  outer: SpecDraft["scores"],
  depthIn: number,
  priced: OrderSheet | undefined,
  made: number,
  perBox: number,
  boardLabel: string,
): OrderSheet | null => {
  const s16 = (v: number) => Math.round(v * 16);
  const cross = (outer?.cross ?? []).map(s16);
  const sleeve = innerSleeveOf({
    depth16ths: s16(depthIn),
    blankLength16ths: cross.reduce((a, b) => a + b, 0),
    millScores16ths: (outer?.mill ?? []).map(s16),
    crossScores16ths: cross,
  });
  if (!sleeve) return null;
  const panels = sleeve.crossScores16ths.map((p) => p / 16);
  return sleeveOrder(
    sleeve.blankWidth16ths / 16,
    sleeve.blankLength16ths / 16,
    priced,
    made,
    perBox,
    boardLabel,
    `across at the outer's panels ${panels.map(inchesText).join(" | ")}`,
  );
};

/** The sleeve's sheets to order: one sleeve a sheet, the sheet its blank (height × length). */
const sleeveOrder = (
  height: number,
  length: number,
  priced: OrderSheet | undefined,
  made: number,
  perBox: number,
  boardLabel: string,
  scores: string,
): OrderSheet => {
  const oversPct = priced?.oversPct ?? 0;
  const net = made * perBox;
  const sheets = Math.ceil(net * (1 + oversPct / 100) - 1e-9);
  return {
    key: "inner-sleeve",
    label: "Inner sleeve",
    sheetW: height,
    sheetL: length,
    up: 1,
    piecesPerUnit: perBox,
    oversPct,
    sheetsNet: net,
    sheets,
    msf: (sheets * height * length) / 144 / 1000,
    boardLabel,
    yieldPct: null,
    scores,
  };
};

/**
 * An inner sleeve of its own size: its blank and panels as the boxes engine lays it out (its
 * inside size and glue tab), so the spec can keep them (`SpecDraft.innerSize`).
 */
const ownSleeve = (
  inner: SpecDraft,
  priced: OrderSheet | undefined,
  made: number,
  perBox: number,
  boardLabel: string,
) => {
  const cross = inner.scores?.cross ?? [];
  const height = inner.blankWidthIn;
  const length = cross.length > 0 ? cross.reduce((a, b) => a + b, 0) : inner.blankLengthIn;
  if (!(height > 0 && length > 0)) return null;
  return {
    sheet: sleeveOrder(
      height,
      length,
      priced,
      made,
      perBox,
      boardLabel,
      cross.length > 0 ? `across at its panels ${cross.map(inchesText).join(" | ")}` : "none",
    ),
    size: { blankWidthIn: height, blankLengthIn: length, crossIn: [...cross] },
  };
};

/** The sheets the sleeve is cut from: the stock sheet it was priced on, else its own blank's. */
const sleeveSheets = (
  I: LaminationInputs,
  sleeve: OrderSheet,
  priced: OrderSheet | undefined,
): OrderSheet =>
  I.inner.stockSheet && priced
    ? { ...priced, key: sleeve.key, label: sleeve.label, scores: sleeve.scores ?? "" }
    : sleeve;

const orderNote = (sheet: OrderSheet, stock = false) =>
  `  ${stock ? "Cut from stock" : "Order"}: ${intText(sheet.sheets)} sheets ${inchesText(sheet.sheetW)} × ${inchesText(sheet.sheetL)} in${sheet.up > 1 ? `, ${sheet.up} up` : ""}${sheet.oversPct > 0 ? ` (${intText(sheet.sheetsNet)} + ${sheet.oversPct}% overs)` : ""}`;

const sleeveNotes = (sheet: OrderSheet | null, order: string | null, boardLabel: string) =>
  sheet
    ? [
        `  Sleeve, the same size as the outer: ${inchesText(sheet.sheetW)} × ${inchesText(sheet.sheetL)} in, scored where the outer's panels are`,
        `  Board: ${boardLabel || "—"}`,
        ...(order ? [order] : []),
      ]
    : ["  Sleeve, the same size as the outer: cut to the outer's blank and cross scores"];

const ownSleeveNotes = (
  dims: LaminationDims,
  sleeve: ReturnType<typeof ownSleeve>,
  order: string | null,
  boardLabel: string,
) => [
  `  Sleeve, its own size: inside ${[dims.L, dims.W, dims.D].map(inchesText).join(" × ")} in${
    sleeve
      ? `, blank ${inchesText(sleeve.sheet.sheetW)} × ${inchesText(sleeve.sheet.sheetL)} in${
          sleeve.size.crossIn.length > 0
            ? `, scored at ${sleeve.size.crossIn.map(inchesText).join(" | ")}`
            : ""
        }`
      : ""
  }`,
  `  Board: ${boardLabel || "—"}`,
  ...(order ? [order] : []),
];

/** Times a product goes through the laminator: once a half when every layer is two sheets. */
export const laminatorRuns = (layers: ReadonlyArray<{ readonly twoSheets?: true }>): 1 | 2 =>
  layers.length > 0 && layers.every((l) => l.twoSheets) ? 2 : 1;

/** Sleeves glued in one box. */
const sleevesPerBox = (I: LaminationInputs) => (I.inner.twoSheets ? 2 : 1);

const laminatorStep = (I: LaminationInputs, R: LaminationRateTable): SpecRouteDraft => ({
  machineKey: "laminator",
  label: `Laminate outer and inner (${num(I.lam.crew)} people, glue at lamination)`,
  setupMinutes: num(I.lam.setupMin),
  runPerHour: num(I.lam.speed) / laminatorRuns([I.outer, I.inner]),
  basis: "pieces",
  operators: Math.max(1, num(I.lam.crew)),
  machineCode: R.machineCode,
});

/** A piece's board for the job notes, and whose it is. */
const pieceBoardLabel = (I: LaminationInputs, which: LaminationPieceKey, ctx: QuotingContext) =>
  `${ctx.board.label(I[which].board) || "—"}${I[which].boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`;

/** The board the customer sends for either piece, said on the job sheet: the item has none. */
const suppliedPieces = (
  I: LaminationInputs,
  ctx: QuotingContext,
): Pick<SpecDraft, "floorNotes"> => {
  const notes = LAMINATION_PIECES.filter(({ key }) => I[key].boardSupplied).map(
    ({ key, label }) => `${label}: ${suppliedBoardNote(ctx.board.label(I[key].board))}`,
  );
  return notes.length > 0 ? { floorNotes: notes } : {};
};

/** The inner sleeve's board and how many of each piece one box takes. */
const laminationSpecPieces = (I: LaminationInputs, ctx: QuotingContext): Partial<SpecDraft> => ({
  ...suppliedPieces(I, ctx),
  ...(I.outer.twoSheets ? { piecesPerUnit: 2 } : {}),
  ...(I.inner.twoSheets ? { innerPieces: 2 } : {}),
  // Board the customer sends is not on the item, so none is bought for it.
  ...(I.inner.boardSupplied
    ? {}
    : {
        innerBoard: {
          board: I.inner.board,
          boardLabel: ctx.board.label(I.inner.board),
          ...(I.inner.stockSheet ? { stockSheet: I.inner.stockSheet } : {}),
        },
      }),
});

/**
 * Quoted by the blank: both pieces cut to it, one to a sheet. The spec keeps the blank and the
 * inner's board; it has no scores, so the sleeve is cut once they are added to the item.
 */
const toSpecByBlank = (I: LaminationInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const R = laminationRates(ctx);
  const q = num(column.qty);
  const made = madeOf(I)(q);
  const { outer, inner } = pricePieces(I, [made], ctx);
  const P = { outer, inner } as const;
  const route: Array<SpecRouteDraft> = [];
  const sheets: Array<OrderSheet> = [];
  const notes: Array<string> = [];
  let outerDraft: SpecDraft | null = null;
  for (const { key, label } of LAMINATION_PIECES) {
    const col = P[key].columns[0];
    if (!col) continue;
    const s = P[key].toSpec(col);
    if (key === "outer") outerDraft = s;
    const stock = I[key].stockSheet !== null;
    for (const r of s.route) route.push({ ...r, label: `${label}: ${r.label}`, piece: key });
    for (const x of s.sheets)
      sheets.push(
        relabelLaminationSheet({ ...x, label: stock ? "Stock sheet" : "Blank" }, key, label),
      );
    const boardLabel = pieceBoardLabel(I, key, ctx);
    const sheet = s.sheets[0];
    const b = P[key].geometry.blank;
    notes.push(
      `${label} —`,
      `  Cut to the blank ${inchesText(b.w)} × ${inchesText(b.l)} in${I[key].twoSheets ? ", two to a box" : ""}`,
      `  Board: ${boardLabel || "—"}`,
      ...(sheet && sheet.sheets > 0 ? [orderNote(sheet, stock)] : []),
    );
  }
  route.push(laminatorStep(I, R));
  const d = describe(I, ctx);
  notes.unshift(
    `${d.title} · quoted by the blank, ${blankText(I)} in · ${intText(q)} good pieces (${intText(made)} made, ${num(I.lam.spoilPct)}% spoilage)`,
  );
  notes.push(
    `Laminate: glue at the laminator, ${num(I.lam.crew)} people, set-up ${num(I.lam.setupMin)} min`,
    "Scores: none worked out from a blank; add them on the item",
  );
  const printed = I.outer.machine === "jumboprint";
  const box = hasBox(I);
  const blank = outer.geometry.blank;
  const innerBlank = inner.geometry.blank;
  return {
    style: "Laminated",
    description: [d.title, ...d.lines.slice(1)].join(", "),
    lengthIn: box ? I.L : 0,
    widthIn: box ? I.W : 0,
    depthIn: box ? I.D : 0,
    blankWidthIn: blank.w,
    blankLengthIn: blank.l,
    numberUp: outer.geometry.orderLine.up,
    ...(outerDraft?.stockSheet && outerDraft.orderedSheet
      ? {
          stockSheet: outerDraft.stockSheet,
          orderedSheet: outerDraft.orderedSheet,
          ...(outerDraft.layout ? { layout: outerDraft.layout } : {}),
        }
      : blank.w > 0 && blank.l > 0
        ? { orderedSheet: { widthIn: blank.w, lengthIn: blank.l, custom: true } }
        : {}),
    dieCut: false,
    printed,
    colours: printed ? printColours(I.outer.print) : 0,
    ...(printed && I.outer.print.inks ? { inks: I.outer.print.inks } : {}),
    board: I.outer.boardSupplied ? null : I.outer.board,
    ...(I.outer.boardSupplied ? { suppliedBoard: I.outer.board } : {}),
    boardLabel: ctx.board.label(I.outer.board),
    route,
    sheets,
    jobNotes: notes,
    innerSleeve: true,
    // Cut to a blank there are no scores to cut the sleeve to: it keeps its blank.
    ...(innerBlank.w > 0 && innerBlank.l > 0
      ? { innerSize: { blankWidthIn: innerBlank.w, blankLengthIn: innerBlank.l, crossIn: [] } }
      : {}),
    ...laminationSpecPieces(I, ctx),
    ...(printed ? { printMethod: "flexo" as const } : {}),
  };
};

const toSpec = (I: LaminationInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  if (laminationByBlank(I)) return toSpecByBlank(I, column, ctx);
  const R = laminationRates(ctx);
  const q = num(column.qty);
  const made = madeOf(I)(q);
  const { dims, outer, inner } = pricePieces(I, [made], ctx);
  const P = { outer, inner } as const;
  const ownInner = laminationInnerOwnSize(I);
  const route: Array<SpecRouteDraft> = [];
  const sheets: Array<OrderSheet> = [];
  const notes: Array<string> = [];
  let outerDraft: SpecDraft | null = null;
  let innerSize: SpecDraft["innerSize"];
  for (const { key, label } of LAMINATION_PIECES) {
    const p = P[key];
    const col = p.columns[0];
    if (!col) continue;
    const s = p.toSpec(col);
    if (key === "outer") outerDraft = s;
    for (const r of s.route) route.push({ ...r, label: `${label}: ${r.label}`, piece: key });
    if (key === "inner" && ownInner) {
      // A sleeve of its own size: its own blank and panels.
      const innerLabel = pieceBoardLabel(I, "inner", ctx);
      const own = ownSleeve(s, s.sheets[0], made, sleevesPerBox(I), innerLabel);
      const cut = own && sleeveSheets(I, own.sheet, s.sheets[0]);
      if (own) innerSize = own.size;
      if (cut) sheets.push(cut);
      const order = cut && orderNote(cut, I.inner.stockSheet !== null);
      notes.push(`${label} —`, ...ownSleeveNotes(dims.inner, own, order, innerLabel));
      continue;
    }
    if (key === "inner") {
      // Following the outer, the sleeve is cut to the outer's blank and cross scores.
      const sleeve = sleeveSheet(
        outerDraft?.scores,
        // The depth the spec keeps, so the docket finds the same body.
        I.D,
        s.sheets[0],
        made,
        sleevesPerBox(I),
        pieceBoardLabel(I, "inner", ctx),
      );
      const cut = sleeve && sleeveSheets(I, sleeve, s.sheets[0]);
      if (cut) sheets.push(cut);
      const order = cut && orderNote(cut, I.inner.stockSheet !== null);
      notes.push(`${label} —`, ...sleeveNotes(sleeve, order, pieceBoardLabel(I, "inner", ctx)));
      continue;
    }
    for (const x of s.sheets) sheets.push(relabelLaminationSheet(x, key, label));
    notes.push(
      `${label} —`,
      ...s.jobNotes.filter((x) => x && !/^(Priced column|Freight)/.test(x)).map((x) => `  ${x}`),
    );
  }
  route.push(laminatorStep(I, R));
  notes.unshift(
    `Laminated box: ${boxText(I)} in ID · ${intText(q)} good pieces (${intText(made)} made, ${num(I.lam.spoilPct)}% spoilage)`,
  );
  notes.push(
    `Laminate: glue at the laminator, ${num(I.lam.crew)} people, set-up ${num(I.lam.setupMin)} min`,
  );
  const d = describe(I, ctx);
  const printed = I.outer.machine === "jumboprint";
  return {
    style: "Laminated",
    description: [d.title, ...d.lines.slice(1)].join(", "),
    lengthIn: I.L,
    widthIn: I.W,
    depthIn: I.D,
    blankWidthIn: outer.geometry.blank.w,
    blankLengthIn: outer.geometry.blank.l,
    numberUp: outer.geometry.orderLine.up,
    // The spec's blank, sheet and glue flap are the outer's.
    ...(outerDraft?.layout ? { layout: outerDraft.layout } : {}),
    ...(outerDraft?.orderedSheet ? { orderedSheet: outerDraft.orderedSheet } : {}),
    ...(outerDraft?.stockSheet ? { stockSheet: outerDraft.stockSheet } : {}),
    ...(outerDraft?.glueFlapIn ? { glueFlapIn: outerDraft.glueFlapIn } : {}),
    dieCut: false,
    printed,
    colours: printed ? printColours(I.outer.print) : 0,
    ...(printed && I.outer.print.inks ? { inks: I.outer.print.inks } : {}),
    board: I.outer.boardSupplied ? null : I.outer.board,
    ...(I.outer.boardSupplied ? { suppliedBoard: I.outer.board } : {}),
    boardLabel: ctx.board.label(I.outer.board),
    route,
    sheets,
    jobNotes: notes,
    // The spec's scores are the outer's; a sleeve following the outer is cut to them.
    ...(outerDraft?.scores ? { scores: outerDraft.scores } : {}),
    innerSleeve: true,
    ...(innerSize ? { innerSize } : {}),
    ...laminationSpecPieces(I, ctx),
    // The outer piece is the box: its joint, closure, pallet quantity and die.
    ...(outerDraft?.joint ? { joint: outerDraft.joint } : {}),
    ...(outerDraft?.closure ? { closure: outerDraft.closure } : {}),
    ...(outerDraft?.palletQty ? { palletQty: outerDraft.palletQty } : {}),
    ...(outerDraft?.bundleQty ? { bundleQty: outerDraft.bundleQty } : {}),
    ...(outerDraft?.dieRef ? { dieRef: outerDraft.dieRef } : {}),
    // The same as a box quote's extra: hand holes cut right out.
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
