import type { StyleBlankLayout, StyleDimsMode } from "../Estimating.ts";
import type { BoardSpec, QuoteTypeId } from "../Quote.ts";
import { defaultBoardSpec, gradeLabel, isHexBoard } from "./board.ts";
import { applyMinimumPerBreak, priceBreaks, r2 } from "./common.ts";
import { fluteWall, parseStockGrade, STOCK_FLUTES } from "./stock-grades.ts";
import type { DieSheet } from "./types/boxes/die-sheet.ts";
import { BOX_STYLES, type BoxStyle } from "./types/boxes/geometry.ts";
import type { BoxesInputs, BoxStyleId, FlapStyle } from "./types/boxes/inputs.ts";
import { inksOfItem } from "./types/boxes/print.ts";
import { boxesRatesOf } from "./types/boxes.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  QuoteEngine,
  QuotingContext,
  SpecDieSize,
  SpecDraft,
} from "./types.ts";

/**
 * Costing a spec made without a quote (OrderlineBOX PCKt001 costs every spec from its style,
 * board and route). RL One costs it the way a quote is costed: the spec's design becomes the
 * box quote engine's inputs (a port of rl-erp's boxpad.js), staff adjust the priced choices on
 * the same form a quote uses (board grade, liner and upgrades, print, gluing, extras, margin),
 * and the engine's blank, scores and price per break go back on the spec
 * (docs/quoting.md, "Costing a spec").
 */

/** What a spec's design says, in inches, for the starting inputs. */
export interface SpecCostingFacts {
  readonly blankLayout: StyleBlankLayout | null;
  readonly dimsMode: StyleDimsMode;
  readonly lengthIn: number;
  readonly widthIn: number;
  readonly depthIn: number;
  readonly glueFlapIn: number;
  readonly blankWidthIn: number;
  readonly blankLengthIn: number;
  /** The style's flute: the board's own comes first (`boardOfItem`). */
  readonly fluteCode: string | null;
  /** The board grade's text ("ECT 32 B White"), from the supplier grade or stock board. */
  readonly grade: string | null;
  readonly gradeFlute: string | null;
  /** The price book of the board's supplier, when it has one; else the cheapest. */
  readonly bookCode: string | null;
  readonly printed: boolean;
  readonly colours: number;
  /** The colours by name, as the item lists them; left out = just how many. */
  readonly colourNames?: ReadonlyArray<string>;
  readonly dieRef: string;
  readonly numberUp: number;
  /** The ordered sheet, inches; 0 when none is recorded. */
  /** The number out across the sheet and along it, when `numberUp` is their product. */
  readonly numberOut?: readonly [across: number, along: number];
  /** The die's finished size and trim, inches; 0 when the item has none. */
  readonly dieSize?: SpecDieSize;
  readonly sheetWidthIn: number;
  readonly sheetLengthIn: number;
  /** That sheet is a stock size the blanks are cut from. */
  readonly sheetFromStock?: boolean;
  /** The machine codes on the spec's route. */
  readonly routeMachineCodes: ReadonlyArray<string>;
  readonly quantities: ReadonlyArray<number>;
}

/** The quote type and flaps a style's FEFCO layout is costed as. */
export const quoteTypeOfLayout = (
  layout: StyleBlankLayout | null,
  dimsMode: StyleDimsMode,
): { readonly type: BoxStyleId; readonly flaps: FlapStyle } => {
  if (dimsMode === "manual" || layout === null) return { type: "specialty", flaps: "RSC" };
  switch (layout) {
    case "rsc":
      return { type: "slotted", flaps: "RSC" };
    case "hsc":
      return { type: "slotted", flaps: "HSC" };
    case "fol":
      return { type: "slotted", flaps: "FOL" };
    case "sleeve":
      return { type: "slotted", flaps: "SLEEVE" };
    case "tray":
      return { type: "tray", flaps: "RSC" };
    case "wrap":
      return { type: "wrap", flaps: "RSC" };
    case "pad":
      return { type: "pad", flaps: "RSC" };
    case "die_cut":
      return { type: "diecut", flaps: "RSC" };
  }
};

/** A sheet size written after a grade: "ECT 44 C-28.7500 x66.2500", "ECT 32 B 48x80". */
const SHEET_SIZE = /[\s-]+\d+(?:\.\d+)?\s*"?\s*[x×]\s*\d+(?:\.\d+)?\s*"?\s*$/i;

/**
 * The board an item's grade reads as, for the price books, and what whoever checks it has to be
 * told. The flute is the board's own; the style's stands in only where the board names none. A
 * grade that can't be read leaves a new quote's board there, and the note says which board the
 * item has. `what` names the board: "board", "outer board".
 */
export const boardOfItem = (
  item: Pick<SpecCostingFacts, "grade" | "gradeFlute" | "fluteCode" | "bookCode">,
  what = "board",
): {
  readonly board: BoardSpec;
  readonly read: boolean;
  readonly notes: ReadonlyArray<string>;
} => {
  const { grade } = item;
  const parsed = grade
    ? (parseStockGrade(grade, item.gradeFlute) ??
      parseStockGrade(grade.replace(SHEET_SIZE, ""), item.gradeFlute))
    : null;
  const named = item.gradeFlute?.trim().toUpperCase() ?? "";
  const boardFlute = parsed ? parsed.flute : STOCK_FLUTES.includes(named) ? named : null;
  const styleFlute = item.fluteCode?.trim().toUpperCase() || null;
  const flute = boardFlute ?? styleFlute;
  const base = defaultBoardSpec(flute ? fluteWall(flute) : "SW");
  const board: BoardSpec = {
    ...base,
    flute: flute ?? base.flute,
    grade: parsed?.grade ?? base.grade,
    liner: parsed?.liner ?? base.liner,
    supplier: item.bookCode ?? "auto",
  };
  const notes: Array<string> = [];
  if (!grade) {
    notes.push(`The item has no ${what} yet: pick the board.`);
  } else if (parsed === null) {
    notes.push(
      `The item's ${what} is "${grade}", which does not read as a price-book grade. ${board.flute} flute ${gradeLabel(board.grade)} is filled in and is not the item's: pick the same board as the item's, or add it as a board that isn't listed.`,
    );
  }
  if (boardFlute !== null && styleFlute !== null && boardFlute !== styleFlute) {
    // Hex is no flute, so a style's never agrees with it.
    if (parsed === null || !isHexBoard(parsed)) {
      notes.push(
        `The item's ${what} is ${boardFlute} flute but its style is ${styleFlute} flute: ${boardFlute}, the board's, is filled in. Check it.`,
      );
    }
  }
  return { board, read: parsed !== null, notes };
};

const DIE_CUTTER_KEYS = ["rotary", "jumbo", "flatbed"] as const;

/**
 * The quote type's machines (its rate rows) the route's steps run on, one row per route
 * machine. Several rate rows can name one machine: the Jumbo runs plain (`jumbo`) and printing
 * (`jumboprint`), so a printed item takes the printing row and a plain one the plain row; any
 * other shared machine takes the first of the type's rows, in the type's order. Rows the type
 * does not use are never ticked, as the engine would charge them.
 */
export const routeMachines = (
  type: QuoteTypeId,
  facts: Pick<SpecCostingFacts, "routeMachineCodes" | "printed">,
  rows: ReadonlyArray<{ readonly key: string; readonly machineCode?: string | null | undefined }>,
): Record<string, boolean> => {
  const style = (BOX_STYLES as Readonly<Record<string, BoxStyle | undefined>>)[type];
  // A die-cut piece also runs on its die cutter (`dcMachine`), which is one of the rows.
  const keys = [
    ...(style?.dieCut ? DIE_CUTTER_KEYS : []),
    ...(style?.machineKeys ?? rows.map((r) => r.key)),
  ];
  const skip = facts.printed ? "jumbo" : "jumboprint";
  const machines: Record<string, boolean> = {};
  const taken = new Set<string>();
  for (const key of keys) {
    const code = rows.find((r) => r.key === key)?.machineCode;
    if (!code || !facts.routeMachineCodes.includes(code) || taken.has(code)) continue;
    const shared = rows.some(
      (r) => r.key !== key && r.machineCode === code && keys.includes(r.key),
    );
    if (key === skip && shared) continue;
    machines[key] = true;
    taken.add(code);
  }
  return machines;
};

/** Rate rows that do the same work: a route that names one needs none of the others. */
const SAME_WORK: ReadonlyArray<ReadonlyArray<string>> = [
  ["aopack", "jumbo", "jumboprint"],
  ["gluing", "stapling"],
];

/**
 * The machines a quote started from an item has ticked: a new quote's, less those the route
 * does the work of on another machine, and the route's own. An old item's route is often short
 * (a guillotine and nothing else), so the route alone would leave steps out.
 */
export const startingMachines = (
  usual: Readonly<Record<string, boolean>>,
  routed: Readonly<Record<string, boolean>>,
  printed: boolean,
): Record<string, boolean> => {
  const start: Record<string, boolean> = { ...usual };
  if (start.jumboprint && !printed) {
    delete start.jumboprint;
    start.jumbo = true;
  }
  for (const group of SAME_WORK) {
    if (group.some((key) => routed[key])) for (const key of group) delete start[key];
  }
  return { ...start, ...routed };
};

/**
 * A die-cut item's die for the quote engine: its own number out, die size and trim, so it is
 * costed on the sheet it is made on. The trim is what the die leaves on the item's sheet when it
 * records one.
 */
export const dieSheetOfItem = (facts: SpecCostingFacts, up: number): DieSheet => {
  const [across, along] = facts.numberOut ?? [1, up];
  const die = facts.dieSize;
  const sized = die !== undefined && die.widthIn > 0 && die.lengthIn > 0;
  const finishedW = sized ? die.widthIn : across * facts.blankWidthIn;
  const finishedL = sized ? die.lengthIn : along * facts.blankLengthIn;
  const trim = (sheet: number, finished: number, own: number | undefined) =>
    sheet > 0 ? Math.max(0, sheet - finished) : (own ?? 0);
  return {
    across,
    along,
    finishedW: sized ? finishedW : null,
    finishedL: sized ? finishedL : null,
    trimW: trim(facts.sheetWidthIn, finishedW, die?.trimWidthIn),
    trimL: trim(facts.sheetLengthIn, finishedL, die?.trimLengthIn),
  };
};

/**
 * The starting inputs for costing a spec: its sizes, style, board, print, route machines and
 * quantity breaks as box quote inputs, normalized by the engine. `notes` say what it could not
 * read, for staff to set by hand. `as` starts a quote of that type from the item instead
 * (`seedItemRebuild`), with a new quote's machines where the route has none for the work.
 */
export const seedSpecCosting = (
  facts: SpecCostingFacts,
  engines: Readonly<Record<QuoteTypeId, QuoteEngine<BaseInputs>>>,
  ctx: QuotingContext,
  as?: BoxStyleId,
): {
  readonly quoteType: QuoteTypeId;
  readonly inputs: BaseInputs;
  readonly notes: ReadonlyArray<string>;
} => {
  const notes: Array<string> = [];
  const styled = quoteTypeOfLayout(facts.blankLayout, facts.dimsMode);
  const type = as ?? styled.type;
  const { flaps } = styled;
  const routed = routeMachines(type, facts, boxesRatesOf(ctx).machines);
  const machines =
    as === undefined
      ? routed
      : startingMachines(
          (engines[type].defaults(ctx) as unknown as BoxesInputs).machines,
          routed,
          facts.printed,
        );
  if (as !== undefined) {
    const steps = Object.keys(routed).length;
    const cutter = type !== "diecut" || DIE_CUTTER_KEYS.some((k) => routed[k]);
    if (steps === 0 || !cutter) {
      notes.push(
        `The item's route ${
          steps === 0 ? "names no machine this quote prices" : "has no die cutter"
        }, so a new quote's machines are ticked: check them.`,
      );
    }
  } else if (facts.routeMachineCodes.length === 0) {
    notes.push("The item has no route, so no machine is ticked: tick the machines that make it.");
  } else if (Object.keys(machines).length === 0) {
    notes.push(
      "No step of the route runs on a machine the quoting rates name, so no machine is ticked: tick the machines that make it.",
    );
  }
  const { board, notes: boardNotes } = boardOfItem(facts);
  notes.push(...boardNotes);
  const flat = type === "specialty" || type === "diecut";
  if (flat && !(facts.blankWidthIn > 0 && facts.blankLengthIn > 0)) {
    notes.push("This style's blank is keyed: enter the blank size from the CAD.");
  }
  const up = Math.max(1, Math.round(facts.numberUp) || 1);
  const sheet = facts.sheetWidthIn > 0 && facts.sheetLengthIn > 0;
  const cutter = DIE_CUTTER_KEYS.find((k) => routed[k]);
  const dieSheet = type === "diecut" ? dieSheetOfItem(facts, up) : null;
  const raw: Record<string, unknown> = {
    columns: {
      mode: "qty",
      values: facts.quantities.length > 0 ? [...facts.quantities] : [1000],
    },
    flaps,
    dimsAre: "ID",
    // A keyed blank (manual dims, flat die cut) is the piece the engine lays out.
    L: flat ? facts.blankLengthIn : facts.lengthIn,
    W: flat ? facts.blankWidthIn : facts.widthIn,
    D: facts.depthIn,
    glueTab: facts.glueFlapIn,
    board,
    machines,
    print: {
      colours: Math.max(1, Math.min(6, facts.colours || 1)),
      ...(facts.colourNames ? { inks: inksOfItem(facts.colourNames) } : {}),
    },
    orderSheets: [
      sheet || up > 1
        ? {
            auto: false,
            sheetW: sheet ? facts.sheetWidthIn : facts.blankWidthIn,
            sheetL: sheet ? facts.sheetLengthIn : facts.blankLengthIn * up,
            up,
            ...(sheet && facts.sheetFromStock ? { stock: true } : {}),
          }
        : { auto: true, sheetW: 0, sheetL: 0, up: 1 },
    ],
    padSheet: sheet
      ? { mode: "stock", stockW: facts.sheetWidthIn, stockL: facts.sheetLengthIn }
      : { mode: "custom" },
    ...(type === "specialty" ? { boxType: "manual" } : {}),
    ...(type === "diecut"
      ? {
          dcShape: "flat",
          dcPrinted: facts.printed,
          ...(cutter ? { dcMachine: cutter } : {}),
          ...(dieSheet ? { dieSheet } : {}),
        }
      : {}),
    die: { cost: 0, number: facts.dieRef },
  };
  return { quoteType: type, inputs: engines[type].normalize(raw, ctx), notes };
};

/**
 * Score parts in inches to sixteenths, each score placed on the running total so the parts
 * add up to the blank (as a won quote's spec), dropping parts that round to nothing.
 */
export const scoreParts16ths = (inches: ReadonlyArray<number>): ReadonlyArray<number> => {
  const out: Array<number> = [];
  let at = 0;
  let placed = 0;
  for (const part of inches) {
    at += Number.isFinite(part) && part > 0 ? part : 0;
    const next = Math.round(at * 16);
    if (next - placed > 0) out.push(next - placed);
    placed = next;
  }
  return out.slice(0, 12);
};

export const sixteenths = (inches: number) =>
  Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : 0;

/** The blank, scores and glue flap the engine works out, in sixteenths. */
export interface SpecGeometry {
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  /** Empty when the engine lays out no scores (pads, die cut, keyed blanks). */
  readonly millScores16ths: ReadonlyArray<number>;
  readonly crossScores16ths: ReadonlyArray<number>;
  readonly glueFlap16ths: number;
}

/** `blankManual`: the blank keeps the size set by hand, as a won quote's item does. */
export const geometryOfDraft = (draft: SpecDraft): SpecGeometry => {
  const mill = draft.scores ? scoreParts16ths(draft.scores.mill) : [];
  const cross = draft.scores ? scoreParts16ths(draft.scores.cross) : [];
  const sum = (xs: ReadonlyArray<number>) => xs.reduce((a, b) => a + b, 0);
  return {
    blankWidth16ths: mill.length && !draft.blankManual ? sum(mill) : sixteenths(draft.blankWidthIn),
    blankLength16ths:
      cross.length && !draft.blankManual ? sum(cross) : sixteenths(draft.blankLengthIn),
    millScores16ths: mill,
    crossScores16ths: cross,
    glueFlap16ths: sixteenths(draft.glueFlapIn ?? 0),
  };
};

/** One quantity break as the engine costs it: cost per 1000 and price each, CAD. */
export interface SpecBreakCost {
  readonly quantity: number;
  readonly costPer1000: number;
  /** The engine's selling price each, as a quote of it (`priceBreaks`). */
  readonly priceEach: number;
}

/** A spec costed by the engine: the result, the geometry and the breaks. */
export interface SpecCostingRun {
  readonly result: CalcResult;
  readonly geometry: SpecGeometry | null;
  readonly breaks: ReadonlyArray<SpecBreakCost>;
}

/**
 * Costs a spec's inputs on its quote engine: the price table (with the minimum order value,
 * as a quote), the blank and scores of the first break, and each break's cost and price.
 * Throws when the engine does (the caller reports it).
 */
export const runSpecCosting = (
  engine: QuoteEngine<BaseInputs>,
  raw: unknown,
  ctx: QuotingContext,
): SpecCostingRun => {
  const inputs = engine.normalize(raw, ctx);
  const result = applyMinimumPerBreak(engine.calc(inputs, ctx), ctx.settings.minBreakValue);
  const first = result.columns[0];
  const geometry = first ? geometryOfDraft(engine.toSpec(inputs, first, ctx)) : null;
  const priced = priceBreaks(result, {});
  const breaks = result.columns.flatMap((c, i) =>
    c.qty > 0 && Number.isFinite(c.costPerPc)
      ? [
          {
            quantity: Math.round(c.qty),
            costPer1000: r2(c.costPerPc * 1000),
            priceEach: priced[i]!.unitPrice,
          },
        ]
      : [],
  );
  return { result, geometry, breaks };
};

const BOX_TYPES: ReadonlyArray<QuoteTypeId> = [
  "slotted",
  "pad",
  "tray",
  "wrap",
  "specialty",
  "diecut",
];

/**
 * Whether costing an item as `type` also works out its blank and scores. The other types (a
 * partition, a laminated box, a kit, a custom job) give the item its costs and prices only:
 * what they are made of is changed on the item.
 */
export const costingSetsBlank = (type: QuoteTypeId): boolean => BOX_TYPES.includes(type);

/**
 * A won quote's inputs as its item keeps them: priced at the quantities the item carries, each
 * with the gross profit its own break had. A sq ft bracket becomes the quantity it came to.
 */
export const costingInputsOf = (
  inputs: BaseInputs,
  breaks: ReadonlyArray<{ readonly quantity: number; readonly columnKey: string | undefined }>,
): BaseInputs => {
  const { gpByCol, ...rest } = inputs;
  const gp = Object.fromEntries(
    breaks.flatMap((b) => {
      const own = b.columnKey === undefined ? undefined : gpByCol?.[b.columnKey];
      return own === undefined ? [] : [[`q${b.quantity}`, own]];
    }),
  );
  return {
    ...rest,
    columns: { mode: "qty", values: breaks.map((b) => b.quantity) },
    ...(Object.keys(gp).length > 0 ? { gpByCol: gp } : {}),
  };
};

/** The engine inputs' quantities, for laying the price table out. */
export const costingQuantities = (inputs: BaseInputs): ReadonlyArray<number> =>
  inputs.columns.mode === "qty" ? inputs.columns.values : [];

export type { BoxesInputs };

// ---------------------------------------------------------------------------------------
// Edit item: the blank and scores the quote would work out

/** What an item's blank is worked out from: its style and sizes, inches. */
export interface SpecBlankFacts {
  readonly blankLayout: StyleBlankLayout | null;
  readonly dimsMode: StyleDimsMode;
  /** The style's flute. */
  readonly fluteCode: string | null;
  readonly lengthIn: number;
  readonly widthIn: number;
  readonly depthIn: number;
  readonly glueFlapIn: number;
}

/**
 * The blank and scores a quote for the same box works out, sixteenths. `blank` is null when
 * the style's blank is keyed (a manual style, a pad, a die-cut piece or a style the engine has
 * no layout for) or its sizes are missing; `scores` is null when the scores are keyed (the
 * style says so, or the engine lays out none).
 */
export interface SpecBlankCalc {
  readonly blank: { readonly width16ths: number; readonly length16ths: number } | null;
  readonly scores: {
    readonly mill: ReadonlyArray<number>;
    readonly cross: ReadonlyArray<number>;
  } | null;
}

const NO_BLANK: SpecBlankCalc = { blank: null, scores: null };

/**
 * The break the geometry is read at. The blank and scores do not depend on the quantity or
 * the board's price, so no costing is run (an unpriced board would not stop the calculation).
 */
export const GEOMETRY_COLUMN: CalcColumn = {
  key: "q0",
  label: "1,000",
  qty: 1000,
  sqft: null,
  msf: null,
  costPerPc: 0,
  pricePerPc: 0,
  total: 0,
  marginPct: 0,
  gpPct: 0,
  labourHrs: 0,
  values: {},
  orderSheets: [],
};

/**
 * Edit item's calculation: the item's style and sizes run through the box quote engine the
 * way costing an item does (`seedSpecCosting`, then the engine's `toSpec`), so an item and a
 * quote for the same box always agree on the blank and scores.
 */
export const specBlankOf = (
  facts: SpecBlankFacts,
  engines: Readonly<Record<QuoteTypeId, QuoteEngine<BaseInputs>>>,
  ctx: QuotingContext,
): SpecBlankCalc => {
  const layout = facts.blankLayout;
  if (facts.dimsMode === "manual" || layout === null || layout === "die_cut") {
    return NO_BLANK;
  }
  // A pad is flat: it has no depth.
  if (!(facts.lengthIn > 0 && facts.widthIn > 0 && (facts.depthIn > 0 || layout === "pad"))) {
    return NO_BLANK;
  }
  const seed = seedSpecCosting(
    {
      blankLayout: layout,
      dimsMode: facts.dimsMode,
      lengthIn: facts.lengthIn,
      widthIn: facts.widthIn,
      depthIn: facts.depthIn,
      glueFlapIn: facts.glueFlapIn,
      blankWidthIn: 0,
      blankLengthIn: 0,
      fluteCode: facts.fluteCode,
      grade: null,
      gradeFlute: null,
      bookCode: null,
      printed: false,
      colours: 0,
      dieRef: "",
      numberUp: 1,
      sheetWidthIn: 0,
      sheetLengthIn: 0,
      routeMachineCodes: [],
      quantities: [1000],
    },
    engines,
    ctx,
  );
  const engine = engines[seed.quoteType];
  let geometry: SpecGeometry;
  try {
    geometry = geometryOfDraft(engine.toSpec(seed.inputs, GEOMETRY_COLUMN, ctx));
  } catch {
    return NO_BLANK;
  }
  if (!(geometry.blankWidth16ths > 0 && geometry.blankLength16ths > 0)) {
    return NO_BLANK;
  }
  const scored =
    facts.dimsMode === "calculated" &&
    geometry.millScores16ths.length + geometry.crossScores16ths.length > 0;
  return {
    blank: { width16ths: geometry.blankWidth16ths, length16ths: geometry.blankLength16ths },
    scores: scored ? { mill: geometry.millScores16ths, cross: geometry.crossScores16ths } : null,
  };
};
