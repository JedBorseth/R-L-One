import { hexThickness } from "../../board.ts";
import { num, round3, round16 } from "../../common.ts";
import {
  type DieSheet,
  type DieSheetLayout,
  dieOnSheet,
  dieSheetLayout,
  newDieSheet,
  withNumberOut,
  withSheetSize,
} from "./die-sheet.ts";
import type { BoxesInputs, BoxStyleId, DieCutter, FlapStyle } from "./inputs.ts";
import type { BoxesRates, FluteAllowance } from "./rates.ts";
import { withBlankOverride } from "./score-override.ts";

/**
 * Box geometry, ported from rl-erp legacy/js/templates/boxpad.js: box
 * types and their blank formulas, the quote-type styles, flute allowances with ID/OD, the
 * corrugator score and slotter panel layout for the order, and the number-up layout on a sheet.
 * Blank `w` is across the flaps (the corrugator direction), `l` is around the box.
 */

interface BoxType {
  readonly key: string;
  readonly label: string;
  /** Free-text style for the spec. */
  readonly style: string;
  /** Which sizes the formula reads: L, W, D, T (glue tab). */
  readonly uses: "LW" | "LWD" | "LWDT";
  readonly f: (L: number, W: number, D: number, T: number) => { l: number; w: number };
}

const typeOf = (
  key: string,
  label: string,
  style: string,
  uses: BoxType["uses"],
  f: BoxType["f"],
): BoxType => ({ key, label, style, uses, f });

/** The blank is the sizes typed. */
const asTyped: BoxType["f"] = (L, W) => ({ l: L, w: W });

/** All round the box with its glue tab and `extra`, by `across` the flaps. */
const slotted = (
  key: string,
  label: string,
  style: string,
  extra: number,
  across: (W: number, D: number) => number,
): BoxType =>
  typeOf(key, label, style, "LWDT", (L, W, D, T) => ({
    l: (L + W) * 2 + extra + T,
    w: across(W, D),
  }));

/** rl-erp BOX_TYPES (the jumbo.xlsm blank formulas), used where a style has no allowances. */
export const BOX_TYPES: ReadonlyArray<BoxType> = [
  typeOf("pad", "Pad", "Pad", "LW", asTyped),
  typeOf("diecut", "Die cut", "Die-cut", "LW", asTyped),
  typeOf("tray-staple", "Tray", "Tray", "LWD", (L, W, D) => ({
    l: L + D * 2 + 1,
    w: W + D * 2 + 1,
  })),
  typeOf("tray-rollover", "Roll-over tuck tray", "Tray", "LWD", (L, W, D) => ({
    l: L + D * 4 + 0.5 + 1,
    w: W + D * 2 + 1,
  })),
  slotted("sw-rsc", "SW RSC", "RSC", 1, (W, D) => W + D + 0.5),
  slotted("sw-hsc", "SW HSC", "HSC", 1, (W, D) => W / 2 + D + 0.25),
  slotted("sw-fol", "SW FOL", "FOL", 1, (W, D) => 2 * W + D + 0.5),
  slotted("dw-rsc", "DW RSC", "RSC", 1.25, (W, D) => W + D + 1),
  slotted("dw-hsc", "DW HSC", "HSC", 1.25, (W, D) => W / 2 + D + 0.5),
  slotted("dw-fol", "DW FOL", "FOL", 1.25, (W, D) => 2 * W + D + 1),
  slotted(
    "dw-fol-rsc",
    "DW FOL top RSC bottom",
    "FOL top RSC bottom",
    1.25,
    (W, D) => 1.5 * W + D + 0.5,
  ),
  typeOf("two-piece", "Two piece", "Two piece", "LWD", (L, W, D) => ({
    l: (L + W) * 2 + 2.875 + 1.5,
    w: W + D + 0.5,
  })),
  typeOf("manual", "Manual", "Manual blank", "LW", asTyped),
  typeOf("mailer", "Die-cut mailer", "Die-cut mailer", "LWD", (L, W, D) => ({
    l: W * 2 + D * 3 + 1,
    w: L + (D * 4 + 1.5),
  })),
  typeOf("5pw-sw", "5PW SW", "5-panel wrap", "LWD", (L, W, D) => ({
    l: D + W * 2 + 0.5,
    w: L * 2 + W * 3 + 1,
  })),
  typeOf("5pw-dw", "5PW DW", "5-panel wrap", "LWD", (L, W, D) => ({
    l: D + W * 2 + 1,
    w: L * 2 + W * 3 + 2,
  })),
  slotted("sw-sleeve", "SW SLEEVE", "Sleeve", 1, (_W, D) => D),
  slotted("dw-sleeve", "DW SLEEVE", "Sleeve", 1.25, (_W, D) => D),
];

export const boxType = (key: string): BoxType =>
  BOX_TYPES.find((b) => b.key === key) ?? (BOX_TYPES[3] as BoxType);

interface FlapSpec {
  readonly label: string;
  readonly SW: string;
  readonly DW: string;
  /** Flaps across the blank. */
  readonly flaps: number;
  /** Flap length as a fraction of W'. */
  readonly flapW: number;
  /** Scores on the depth panel (each takes half the depth allowance). */
  readonly depthScores: number;
  /** Board layers top + bottom, for OD depth. */
  readonly layers: number;
}

export const FLAP_STYLES: Readonly<Record<FlapStyle, FlapSpec>> = {
  RSC: {
    label: "RSC",
    SW: "sw-rsc",
    DW: "dw-rsc",
    flaps: 2,
    flapW: 0.5,
    depthScores: 2,
    layers: 4,
  },
  HSC: {
    label: "HSC",
    SW: "sw-hsc",
    DW: "dw-hsc",
    flaps: 1,
    flapW: 0.5,
    depthScores: 1,
    layers: 2,
  },
  FOL: { label: "FOL", SW: "sw-fol", DW: "dw-fol", flaps: 2, flapW: 1, depthScores: 2, layers: 6 },
  SLEEVE: {
    label: "Sleeve",
    SW: "sw-sleeve",
    DW: "dw-sleeve",
    flaps: 0,
    flapW: 0,
    depthScores: 0,
    layers: 0,
  },
};

export interface BoxStyle {
  readonly id: BoxStyleId;
  /** Box types the style may use (the first is the default). */
  readonly types: ReadonlyArray<string>;
  /** Sizes are inside sizes plus the flute allowances. */
  readonly allowance: boolean;
  /** Has the print card (colours, coverage, plates). */
  readonly print: boolean;
  /** Has the extras (handholes). */
  readonly extras: boolean;
  /** Cut several up from a stock / custom sheet. */
  readonly padSheet: boolean;
  readonly dieCut: boolean;
  /** Machines the form offers; null = every machine in the rate table. */
  readonly machineKeys: ReadonlyArray<string> | null;
  /** Those of them most jobs don't run on: the form keeps these behind "More". */
  readonly lessUsedMachineKeys?: ReadonlyArray<string>;
  /** The quote type's title, for the job ticket. */
  readonly title: string;
  /** Singular and plural unit words: "box" / "boxes". */
  readonly one: string;
  readonly many: string;
}

/** What the made-up boxes share; the styles below say where they differ. */
const MADE_UP = {
  allowance: true,
  print: true,
  extras: true,
  padSheet: false,
  dieCut: false,
  machineKeys: ["slitter", "guillotine", "aopack", "jumbo", "jumboprint", "stapling", "gluing"],
  lessUsedMachineKeys: ["slitter", "guillotine", "stapling", "gluing"],
};

export const BOX_STYLES: Readonly<Record<BoxStyleId, BoxStyle>> = {
  slotted: {
    ...MADE_UP,
    id: "slotted",
    title: "Slotted boxes",
    one: "box",
    many: "boxes",
    types: ["sw-rsc", "dw-rsc", "sw-hsc", "dw-hsc", "sw-fol", "dw-fol", "sw-sleeve", "dw-sleeve"],
    lessUsedMachineKeys: ["slitter", "guillotine", "stapling"],
  },
  pad: {
    id: "pad",
    title: "Pads",
    one: "pad",
    many: "pads",
    types: ["pad"],
    allowance: false,
    print: true,
    extras: false,
    padSheet: true,
    dieCut: false,
    machineKeys: ["guillotine", "slitter", "aopack", "sheeter", "jumbo", "jumboprint"],
    lessUsedMachineKeys: ["slitter", "jumbo"],
  },
  tray: {
    ...MADE_UP,
    id: "tray",
    title: "Trays",
    one: "tray",
    many: "trays",
    types: ["tray-staple"],
  },
  wrap: {
    ...MADE_UP,
    id: "wrap",
    title: "5-panel wraps",
    one: "wrap",
    many: "wraps",
    types: ["5pw-sw", "5pw-dw"],
  },
  specialty: {
    id: "specialty",
    title: "Specialty boxes",
    one: "box",
    many: "boxes",
    types: ["two-piece", "dw-fol-rsc", "manual"],
    allowance: false,
    print: false,
    extras: true,
    padSheet: false,
    dieCut: false,
    machineKeys: null,
  },
  diecut: {
    id: "diecut",
    title: "Die cut",
    one: "piece",
    many: "pieces",
    types: ["diecut", "mailer", "tray-rollover"],
    allowance: true,
    print: true,
    extras: false,
    padSheet: true,
    dieCut: true,
    machineKeys: ["gluing"],
  },
};

export const DIE_CUTTERS = ["rotary", "jumbo", "flatbed", "handfed"] as const;

export const DIE_CUTTER_LABELS: Readonly<Record<DieCutter, string>> = {
  rotary: "Rotary",
  jumbo: "Jumbo",
  flatbed: "Flatbed",
  handfed: "Handfed",
};

/** The waste is stripped by hand, and it prints nothing. */
export const strippedByHand = (cutter: DieCutter): boolean =>
  cutter === "flatbed" || cutter === "handfed";

/**
 * It prices its colours, ink and plates: a specialty box only when its quote says so, as those
 * saved before RL One could price it keep the price they were given.
 */
export const pricesPrint = (inp: Pick<BoxesInputs, "style" | "pricedPrint">): boolean =>
  BOX_STYLES[inp.style].print || (inp.style === "specialty" && inp.pricedPrint === true);

/** It is printed: a die cut on its cutter, anything else on the Jumbo. */
export const isPrinted = (
  inp: Pick<BoxesInputs, "style" | "dcPrinted" | "dcMachine" | "machines">,
): boolean =>
  BOX_STYLES[inp.style].dieCut
    ? inp.dcPrinted && !strippedByHand(inp.dcMachine)
    : inp.machines.jumboprint === true;

/** Pads alone are counted and banded. */
export const isBanded = (inp: Pick<BoxesInputs, "style" | "band">): boolean =>
  inp.style === "pad" && inp.band;

/**
 * A box too big for one sheet, joined from two equal pieces: a slotted or specialty box, or a
 * laminated product's flat piece (a pad on a sheet set by hand). Pads, trays, wraps and die
 * cuts are one piece.
 */
export const canBeTwoSheets = (inp: Pick<BoxesInputs, "style" | "padSheet">): boolean =>
  inp.style === "slotted" ||
  inp.style === "specialty" ||
  (inp.style === "pad" && inp.padSheet.mode === "manual");

export const blanksPerBox = (inp: Pick<BoxesInputs, "style" | "padSheet" | "twoSheets">): 1 | 2 =>
  inp.twoSheets === true && canBeTwoSheets(inp) ? 2 : 1;

export const isDw = (inp: Pick<BoxesInputs, "board">) =>
  String(inp.board.wall).toUpperCase() === "DW";

/** The table's row for a flute, written either way round on double wall (CB is BC); else null. */
const allowanceRow = (inp: Pick<BoxesInputs, "board">, R: BoxesRates): string | null => {
  const f = String(inp.board.flute ?? "").toUpperCase();
  const turned = [...f].reverse().join("");
  return R.allow[f] ? f : R.allow[turned] ? turned : null;
};

/** The allowance row for the board's flute (else C, or BC on double wall: `fluteNotListed`). */
const fluteKey = (inp: Pick<BoxesInputs, "board">, R: BoxesRates): string =>
  allowanceRow(inp, R) ?? (isDw(inp) ? "BC" : "C");

/**
 * What to say when the board's flute has no row in the allowance table, so another flute's
 * figures are used; null when it has one, or the board has no flute to look up (hex).
 */
export const fluteNotListed = (
  inp: Pick<BoxesInputs, "board">,
  R: BoxesRates,
  what: string,
): string | null => {
  const flute = String(inp.board.flute ?? "")
    .trim()
    .toUpperCase();
  if (flute === "" || hexThickness(inp.board.grade) !== null || allowanceRow(inp, R)) return null;
  return `${flute} flute isn't in the flute allowances: ${what} uses ${fluteKey(inp, R)}'s. Add it on Quoting rates, under Boxes, or check the size.`;
};

/** Hex has no flute: it is as thick as its grade says, with no allowance. */
export const allowanceOf = (inp: Pick<BoxesInputs, "board">, R: BoxesRates): FluteAllowance => {
  const hex = hexThickness(inp.board.grade);
  if (hex !== null) return { l: 0, w: 0, d: 0, cal: hex };
  return R.allow[fluteKey(inp, R)] ?? { l: 0, w: 0, d: 0, cal: 0 };
};

/** Sizes are inside sizes plus flute allowances (die cut: only mailers and roll-over trays). */
export const usesAllow = (inp: BoxesInputs): boolean => {
  const st = BOX_STYLES[inp.style];
  return st.allowance && !(st.dieCut && inp.dcShape === "flat");
};

export interface Dims {
  readonly L: number;
  readonly W: number;
  readonly D: number;
}

/**
 * The sizes a box quote needs that are not above 0 ("length", "length and depth"); null when
 * it has them all, and for the inputs of another kind of quote. Reads stored inputs
 * tolerantly (`unknown` JSON).
 */
export const missingBoxSize = (inputs: unknown): string | null => {
  if (typeof inputs !== "object" || inputs === null) return null;
  const { boxType: key, L, W, D } = inputs as Readonly<Record<string, unknown>>;
  const type = BOX_TYPES.find((t) => t.key === key);
  if (type === undefined) return null;
  const needs = { length: L, width: W, ...(type.uses === "LW" ? {} : { depth: D }) };
  const missing = Object.entries(needs).flatMap(([size, v]) => (num(v) > 0 ? [] : [size]));
  return missing.length === 0 ? null : missing.join(" and ");
};

/** The scores on the depth panel and the board layers under it, for a style with allowances. */
const depthOf = (inp: BoxesInputs): Pick<FlapSpec, "depthScores" | "layers"> => {
  if (inp.style === "slotted") return FLAP_STYLES[inp.flaps];
  if (inp.style === "wrap") return { depthScores: 2, layers: 2 };
  return { depthScores: 1, layers: inp.style === "diecut" && inp.dcShape === "mailer" ? 2 : 1 };
};

/** Inside and outside sizes from what was typed (`dimsAre`). OD = ID + 2 calipers (L, W), + layers × caliper (D). */
export const dimsOf = (
  inp: BoxesInputs,
  R: BoxesRates,
): { readonly id: Dims; readonly od: Dims; readonly flute: string } => {
  const typed = { L: num(inp.L), W: num(inp.W), D: num(inp.D) };
  const { layers } = depthOf(inp);
  const thicker = (cal: number): Dims => ({
    L: typed.L + 2 * cal,
    W: typed.W + 2 * cal,
    D: typed.D + layers * cal,
  });
  const cal = num(allowanceOf(inp, R).cal);
  const flute = fluteKey(inp, R);
  return inp.dimsAre === "OD"
    ? { id: thicker(-cal), od: typed, flute }
    : { id: typed, od: thicker(cal), flute };
};

export interface Blank {
  /** Across the flaps (corrugator direction), inches. */
  readonly w: number;
  /** Around the box, inches. */
  readonly l: number;
  /** Panel sizes with allowances, when the blank came from them. */
  readonly panels: {
    readonly L: number;
    readonly W: number;
    readonly D: number;
    readonly flap: number;
    /**
     * How much shorter the closing panel (the last, glued to the glue tab) is than the
     * others: the board's caliper on a glued slotted box, so the joint closes square.
     */
    readonly closeShort: number;
  } | null;
  readonly kind: "slotted" | "tray" | "wrap" | "dieCut" | "formula";
  /** A box laid out by formula that is still scored and slotted: its parts (`formulaParts`). */
  readonly parts?: FormulaParts;
  /**
   * The size was set by hand on the quote (`BoxesInputs.blankOverride`): the worked-out
   * `w` and `l` it replaced. Absent when the blank is worked out.
   */
  readonly manual?: { readonly w: number; readonly l: number };
}

/** The parts of a scored box whose blank is a formula, inches. */
interface FormulaParts {
  readonly corrugator: ReadonlyArray<number>;
  readonly panels: ReadonlyArray<number>;
  readonly panelsAre: string;
}

/** The glue tab on each piece in the two-piece formula (its "+ 1.5" and half its "+ 2.875"). */
const TWO_PIECE_TAB = 1.5;

/**
 * Scores and panels of the specialty boxes the formulas size: the two piece box (both pieces on
 * its one blank) and FOL top RSC bottom. The formula says only how big the blank is, so the
 * width panels and flaps carry the flute's allowance, as a slotted box's do, and the depth and
 * the closing length panel take what is left: the parts always add up to the blank quoted.
 * Undefined for a type that has none, or when the sizes leave no room for them.
 */
const formulaParts = (inp: BoxesInputs, R: BoxesRates, w: number, l: number) => {
  const half = blanksPerBox(inp) === 2;
  const a = allowanceOf(inp, R);
  const Wp = num(inp.W) + num(a.w);
  const Lp = num(inp.L) + num(a.l);
  const make = (
    top: number,
    bottom: number,
    around: ReadonlyArray<number>,
    panelsAre: string,
  ): FormulaParts | undefined => {
    const corrugator = [top, w - top - bottom, bottom];
    const panels = [...around, l - around.reduce((x, y) => x + y, 0)];
    return num(inp.L) > 0 && num(inp.W) > 0 && [...corrugator, ...panels].every((p) => p > 0)
      ? { corrugator, panels, panelsAre }
      : undefined;
  };
  if (inp.boxType === "two-piece") {
    const piece = [TWO_PIECE_TAB, Wp];
    return half
      ? make(Wp / 2, Wp / 2, piece, "glue tab | W | L, two to a box")
      : make(
          Wp / 2,
          Wp / 2,
          [...piece, l / 2 - TWO_PIECE_TAB - Wp, ...piece],
          "glue tab | W | L, then the second piece the same",
        );
  }
  if (inp.boxType === "dw-fol-rsc") {
    const tab = num(inp.glueTab);
    return half
      ? make(Wp, Wp / 2, [tab, Wp], "glue tab | W | L, two to a box")
      : make(Wp, Wp / 2, [tab, Wp, Lp, Wp], "glue tab | W | L | W | L");
  }
  return undefined;
};

/**
 * The blank: from inside sizes and allowances where the style uses them, else the type's formula.
 * A box of two sheets has a blank half way round: one glue tab, one width and one length panel.
 */
export const blankOf = (inp: BoxesInputs, R: BoxesRates): Blank => {
  const blank = blankSize(inp, R);
  const parts = blank.kind === "formula" ? formulaParts(inp, R, blank.w, blank.l) : undefined;
  return parts ? { ...blank, parts } : blank;
};

const blankSize = (inp: BoxesInputs, R: BoxesRates): Blank => {
  const whole = wholeBlank(inp, R);
  if (blanksPerBox(inp) === 1) return whole;
  const tab = hasJoint(inp, whole) ? num(inp.glueTab) : 0;
  const P = whole.panels;
  return {
    ...whole,
    l: P ? tab + P.L + P.W - P.closeShort : Math.max(0, whole.l - tab) / 2 + tab,
  };
};

const wholeBlank = (inp: BoxesInputs, R: BoxesRates): Blank => {
  if (!usesAllow(inp)) {
    const b = boxType(inp.boxType).f(num(inp.L), num(inp.W), num(inp.D), num(inp.glueTab));
    return { w: b.w, l: b.l, panels: null, kind: "formula" };
  }
  const { id } = dimsOf(inp, R);
  const a = allowanceOf(inp, R);
  const L = id.L + num(a.l);
  const W = id.W + num(a.w);
  // Each score on the depth takes half its allowance.
  const D = id.D + (num(a.d) * depthOf(inp).depthScores) / 2;
  const sized = (kind: Blank["kind"], l: number, w: number, flap = 0, closeShort = 0): Blank => ({
    l,
    w,
    panels: { L, W, D, flap, closeShort },
    kind,
  });
  if (inp.style === "diecut") {
    return inp.dcShape === "rotray"
      ? sized("dieCut", L + 4 * D + 1.5, W + 2 * D + 1)
      : sized("dieCut", 2 * W + 3 * D + 1, L + 4 * D + 1.5);
  }
  // Base L × W with a side of depth all round, no trim.
  if (inp.style === "tray") return sized("tray", L + 2 * D, W + 2 * D);
  // W | L | W | L | W around, end flaps of W either side of the depth.
  if (inp.style === "wrap") return sized("wrap", 2 * L + 3 * W, D + 2 * W, W);
  const { flaps, flapW } = FLAP_STYLES[inp.flaps];
  const flap = W * flapW;
  const tab = num(inp.glueTab);
  // The closing panel glues over the tab, so it is a board's thickness short (OrderlineBOX's
  // style formulas do the same: one end panel carries less allowance than the rest).
  const closeShort = tab > 0 ? num(a.cal) : 0;
  return sized("slotted", tab + 2 * L + 2 * W - closeShort, D + flaps * flap, flap, closeShort);
};

/**
 * The blank in use: worked out (`blankOf`), or the size set by hand on the quote over it
 * (`BoxesInputs.blankOverride`, only on a blank whose scores are worked out).
 */
export const blankInUse = (inp: BoxesInputs, R: BoxesRates): Blank => {
  const worked = blankOf(inp, R);
  return withBlankOverride(worked, inp.blankOverride, hasScoreLayout(inp, worked));
};

/** How many blanks a sheet gives, the blank's width across the sheet's (it may not turn). */
export const blanksUp = (
  blank: { readonly w: number; readonly l: number },
  sheetW: number,
  sheetL: number,
): number =>
  blank.w > 0 && blank.l > 0
    ? Math.max(0, Math.floor(sheetW / blank.w + 1e-9) * Math.floor(sheetL / blank.l + 1e-9))
    : 0;

/**
 * The ordered sheet is a stock sheet (`BoxOrderLine.stock`). Not on pads and die cut that lay
 * out on `padSheet`; a laminated product's flat piece is a pad with its sheet set by hand.
 */
export const cutFromStock = (inp: BoxesInputs): boolean => {
  const line = inp.orderSheets[0];
  return (
    line?.stock === true &&
    !line.auto &&
    !(BOX_STYLES[inp.style].padSheet && inp.padSheet.mode !== "manual")
  );
};

/**
 * The box is joined on a glue tab (a manufacturer's joint): a slotted box or sleeve, or a
 * specialty type whose blank formula takes the tab. Pads, trays, wraps and die cuts have none.
 */
export const hasJoint = (inp: Pick<BoxesInputs, "boxType">, blank: Blank): boolean => {
  if (blank.kind === "slotted") return true;
  if (blank.kind !== "formula") return false;
  const bt = boxType(inp.boxType);
  return bt.f(1, 1, 1, 1).l !== bt.f(1, 1, 1, 0).l;
};

export interface ScoreLayout {
  /** Corrugator scores across the blank width, inches (each part, summing to the width). */
  readonly corrugator: ReadonlyArray<number>;
  /** Slotter panels around the box, inches. */
  readonly panels: ReadonlyArray<number>;
  /** "glue tab | W | L | W | L", "side | L | side", "W | L | W | L | W". */
  readonly panelsAre: string;
  /** The blank to order, rounded to 1/16". */
  readonly width: number;
  readonly length: number;
  /** Cross score lines scored from the other side, each counted from 1 (set by hand only). */
  readonly reverse: ReadonlyArray<number>;
  /** Set by hand on the quote (`BoxesInputs.scoreOverride`), not worked out from the sizes. */
  readonly manual: boolean;
  /** The blank's size (`width`, `length`) was set by hand (`BoxesInputs.blankOverride`). */
  readonly blankManual: boolean;
}

/**
 * The blank is laid out from allowances, or is a scored box sized by formula (`FormulaParts`),
 * so its scores are worked out (and the quote's score editor can change them, and its size).
 */
const hasScoreLayout = (inp: BoxesInputs, blank: Blank): boolean =>
  blank.parts !== undefined || (usesAllow(inp) && blank.panels !== null && blank.kind !== "dieCut");

/**
 * Where the corrugator scores and slotter panels go, for the order only (never the
 * quote). Positions are rounded on the running total to 1/16", so the parts add up to the blank.
 * Die cuts have none (the die makes the scores).
 */
export const scoreLayout = (inp: BoxesInputs, blank: Blank): ScoreLayout | null => {
  if (!hasScoreLayout(inp, blank)) return null;
  const parts = (list: ReadonlyArray<number>) => {
    let run = 0;
    let prev = 0;
    return list.map((v) => {
      run += v;
      const at = round16(run);
      const out = at - prev;
      prev = at;
      return out;
    });
  };
  const layout = (
    corrugator: ReadonlyArray<number>,
    panels: ReadonlyArray<number>,
    panelsAre: string,
  ): ScoreLayout => ({
    corrugator: parts(corrugator),
    panels: parts(panels),
    panelsAre,
    width: round16(blank.w),
    length: round16(blank.l),
    reverse: [],
    manual: false,
    blankManual: false,
  });
  if (blank.parts) {
    return layout(blank.parts.corrugator, blank.parts.panels, blank.parts.panelsAre);
  }
  if (blank.panels === null) return null;
  const { L, W, D, flap, closeShort } = blank.panels;
  if (blank.kind === "tray") return layout([D, W, D], [D, L, D], "side | L | side");
  if (blank.kind === "wrap") {
    return layout([flap, D, flap], [W, L, W, L, W], "W | L | W | L | W");
  }
  const { flaps } = FLAP_STYLES[inp.flaps];
  const corrugator = flaps === 2 ? [flap, D, flap] : flaps === 1 ? [D, flap] : [];
  const tab = num(inp.glueTab);
  // The glue tab joins the narrower width panel; the closing length panel is short.
  return blanksPerBox(inp) === 2
    ? layout(corrugator, [tab, W, L - closeShort], "glue tab | W | L, two to a box")
    : layout(corrugator, [tab, W, L, W, L - closeShort], "glue tab | W | L | W | L");
};

export interface SheetLayout {
  readonly up: number;
  readonly cols: number;
  readonly rows: number;
  /** The piece is laid turned: its length runs across the sheet width. */
  readonly turned: boolean;
  /** The sheet for the mode asked: stock, or the no-trim custom size. */
  readonly sheetW: number;
  readonly sheetL: number;
  readonly trimPct: number;
  /** Die cut with a finished size and trim (`BoxesInputs.dieSheet`): which size is which. */
  readonly die?: DieSheetLayout;
}

/** The die of a die-cut quote that has one, on the sheet it asks for; null on every other. */
export const dieLayoutOf = (inp: BoxesInputs, R: BoxesRates): DieSheetLayout | null =>
  inp.style === "diecut" && inp.dieSheet && inp.padSheet.mode !== "manual"
    ? dieSheetLayout(inp.dieSheet, blankOf(inp, R), num(R.dcGutter))
    : null;

/**
 * Lay the piece (a pad W × L, or the die-cut blank) on the stock sheet the better way round. Die
 * cut keeps `dcGutter` between blanks and `dcMargin` at the edges (both 0 by default: common-line
 * cutting). 'custom' is the exact no-trim sheet for the same layout.
 *
 * A die-cut quote with a `dieSheet` cuts the number out it says instead, on its finished size
 * and trim (die-sheet.ts).
 */
export const padLayout = (
  inp: BoxesInputs,
  mode: "stock" | "custom",
  R: BoxesRates,
): SheetLayout => {
  const dieCut = inp.style === "diecut";
  const { w, l } = dieCut ? blankOf(inp, R) : { w: num(inp.W), l: num(inp.L) };
  const stock = { sheetW: num(inp.padSheet.stockW), sheetL: num(inp.padSheet.stockL) };
  const trimPct = (up: number, { sheetW, sheetL }: typeof stock) =>
    Math.max(0, (1 - (up * w * l) / (sheetW * sheetL)) * 100);

  const asked = dieLayoutOf(inp, R);
  if (asked) {
    const sheet = mode === "custom" ? { sheetW: asked.sheetW, sheetL: asked.sheetL } : stock;
    const sized = asked.finishedW > 0 && asked.finishedL > 0 && sheet.sheetW * sheet.sheetL > 0;
    return {
      up: sized ? asked.out : 0,
      cols: asked.across,
      rows: asked.along,
      turned: asked.turned,
      ...sheet,
      trimPct: sized ? trimPct(asked.out, sheet) : 0,
      die: mode === "custom" ? asked : dieOnSheet(asked, stock.sheetW, stock.sheetL),
    };
  }

  const none = { up: 0, cols: 0, rows: 0, turned: false, ...stock, trimPct: 0 };
  if (!(w > 0 && l > 0 && stock.sheetW > 0 && stock.sheetL > 0)) return none;
  const gutter = dieCut ? num(R.dcGutter) : 0;
  const margin = dieCut ? num(R.dcMargin) : 0;
  const fit = (span: number, p: number) =>
    Math.max(0, Math.floor((span - 2 * margin + gutter) / (p + gutter) + 1e-9));
  const grid = (turned: boolean, across: number, along: number) => {
    const cols = fit(stock.sheetW, across);
    const rows = fit(stock.sheetL, along);
    return { turned, across, along, cols, rows, up: cols * rows };
  };
  const straight = grid(false, w, l);
  const turned = grid(true, l, w);
  const best = turned.up > straight.up ? turned : straight;
  const { up, cols, rows } = best;
  const span = (n: number, p: number) => round3(n > 0 ? n * p + (n - 1) * gutter + 2 * margin : 0);
  const sheet =
    mode === "custom" ? { sheetW: span(cols, best.across), sheetL: span(rows, best.along) } : stock;
  return {
    up,
    cols,
    rows,
    turned: best.turned,
    ...sheet,
    trimPct: up > 0 && sheet.sheetW * sheet.sheetL > 0 ? trimPct(up, sheet) : 0,
  };
};

/**
 * The die sheet a die-cut quote's form shows: its own, or for a quote saved before there was one
 * the layout it is priced on, which has no trim unless the rates left some at the edges. A sheet
 * set by hand keeps its size, the pieces laid out as near square as its number up allows.
 */
export const dieSheetShown = (inp: BoxesInputs, R: BoxesRates): DieSheet => {
  if (inp.dieSheet && inp.padSheet.mode !== "manual") return inp.dieSheet;
  const fresh = newDieSheet(num(R.dcTrim));
  if (inp.padSheet.mode === "manual") {
    const line = inp.orderSheets[0];
    const piece = blankOf(inp, R);
    const laid = withNumberOut(fresh, line?.up ?? 1, piece);
    const size = { sheetW: num(line?.sheetW), sheetL: num(line?.sheetL) };
    return withSheetSize(laid, piece, size, num(R.dcGutter)) ?? laid;
  }
  const lay = padLayout(inp, inp.padSheet.mode, R);
  if (lay.up < 1) return fresh;
  const trim = 2 * num(R.dcMargin);
  return {
    across: lay.cols,
    along: lay.rows,
    ...(lay.turned ? { turned: true as const } : {}),
    finishedW: null,
    finishedL: null,
    trimW: trim,
    trimL: trim,
  };
};
