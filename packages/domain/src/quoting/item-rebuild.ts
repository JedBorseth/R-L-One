import type { StyleBlankLayout, StyleDimsMode } from "../Estimating.ts";
import type { SpecPartition } from "../PartitionPieces.ts";
import type { QuoteTypeId } from "../Quote.ts";
import { inchesText, num, round16 } from "./common.ts";
import {
  boardOfItem,
  dieSheetOfItem,
  GEOMETRY_COLUMN,
  quoteTypeOfLayout,
  routeMachines,
  type SpecCostingFacts,
  seedSpecCosting,
  sixteenths,
  startingMachines,
} from "./spec-costing.ts";
import { BOX_STYLES } from "./types/boxes/geometry.ts";
import type { BoxesInputs, BoxStyleId } from "./types/boxes/inputs.ts";
import { inksOfItem } from "./types/boxes/print.ts";
import { boxesRatesOf } from "./types/boxes.ts";
import { type CustomInputs, type CustomOp, customRatesInUse, newCustomOp } from "./types/custom.ts";
import type { CustomLaminationInputs } from "./types/custom-lamination.ts";
import type { LaminationInputs } from "./types/lamination.ts";
import { type PartitionCell, partitionRates } from "./types/partition/rates.ts";
import {
  defaultCutting,
  PARTITION_DIE_CUTTERS,
  type PartitionInputs,
  partitionCellSize,
  partitionGeometry,
} from "./types/partition.ts";
import type { BaseInputs, QuoteEngine, QuotingContext } from "./types.ts";

/**
 * "Rebuild from quote" (docs/quoting.md): a quote filled in from an item made before RL One
 * could quote it, so that applying the quote gives the item what a converted quote's has. What
 * the item does not say is left for whoever checks the quote, and named in `notes`; nothing it
 * is missing is made up as if the item said it.
 */

/** What an item says, for the quote it is rebuilt from. */
export interface ItemRebuildFacts extends SpecCostingFacts {
  /** The words an old item says its cell count in: description and references. */
  readonly words: ReadonlyArray<string>;
  readonly description: string;
  /** The style's number, "0933". */
  readonly styleNo: string | null;
  readonly styleText: string;
  readonly dieCut: boolean;
  readonly innerSleeve: boolean;
  /** The sleeve's board grade. */
  readonly innerGrade: string | null;
  readonly innerFlute: string | null;
  readonly partition: SpecPartition | null;
  readonly handHoles: boolean;
  /** 0 = the item does not say. */
  readonly palletQty: number;
  readonly bundleQty: number;
}

type Engines = Readonly<Record<QuoteTypeId, QuoteEngine<BaseInputs>>>;

/**
 * The layout an RL style number stands for, FEFCO's with or without its leading zero. Setup keeps
 * some of these styles as "Keyed by hand", which says how an item's sizes are entered and not what
 * the item is: a 201 is a slotted box and a 901 a pad all the same.
 */
const LAYOUT_OF_NUMBER: Readonly<Record<string, StyleBlankLayout>> = {
  "200": "hsc",
  "201": "rsc",
  "203": "fol",
  "409": "wrap",
  "503": "sleeve",
  "900": "pad",
  "901": "pad",
  "101": "die_cut",
  "102": "die_cut",
  "427": "die_cut",
  TRAY: "tray",
  PAD: "pad",
};

/** What a style's blank is, by its layout in Setup, else by its number; null when neither says. */
export const layoutOfStyle = (style: {
  readonly styleNo: string | null;
  readonly blankLayout: StyleBlankLayout | null;
}): StyleBlankLayout | null =>
  style.blankLayout ??
  LAYOUT_OF_NUMBER[
    (style.styleNo ?? "")
      .trim()
      .toUpperCase()
      .replace(/^0+(?=\d)/, "")
  ] ??
  null;

/** The item with its style read by number where Setup keeps the style as keyed by hand. */
const withLayout = (facts: ItemRebuildFacts): ItemRebuildFacts => {
  const blankLayout = layoutOfStyle(facts);
  return blankLayout === null
    ? facts
    : {
        ...facts,
        blankLayout,
        dimsMode: facts.dimsMode === "manual" ? LAID_OUT : facts.dimsMode,
      };
};
/** Any way of entering sizes but by hand. */
const LAID_OUT: StyleDimsMode = "calculated";

const PARTITION_WORDS = /\b(partitions?|dividers?|cells?)\b/i;

/** The quote type an item is rebuilt as, offered first; `costedAs` is what it was quoted as. */
export const rebuildTypeOf = (
  facts: Pick<
    ItemRebuildFacts,
    | "partition"
    | "styleNo"
    | "styleText"
    | "description"
    | "innerSleeve"
    | "dieCut"
    | "dieRef"
    | "blankLayout"
  >,
  costedAs: QuoteTypeId | null,
): QuoteTypeId => {
  const layout = layoutOfStyle(facts);
  // A slotted box or pad costed as a blank typed by hand is still that box or pad.
  if (costedAs !== null && (costedAs !== "specialty" || layout === null)) return costedAs;
  if (
    facts.partition !== null ||
    /^0?93\d/.test(facts.styleNo ?? "") ||
    PARTITION_WORDS.test(facts.styleText) ||
    PARTITION_WORDS.test(facts.description)
  ) {
    return "partition";
  }
  if (facts.innerSleeve) return "lamination";
  // A pad ticked as die cut with no die to cut it on is a pad.
  if (facts.dieCut && !(layout === "pad" && facts.dieRef.trim() === "")) return "diecut";
  return quoteTypeOfLayout(layout, LAID_OUT).type;
};

/** A partition's cells as somebody wrote them: how many, and each way when they said. */
export interface NamedCells {
  readonly cells: number;
  readonly by: readonly [number, number] | null;
}

/** "12 cell", "6pk", "3 x 4 cells", "24 Cell - 4 x 6"; null when the words name no count. */
export const cellsNamed = (words: ReadonlyArray<string>): NamedCells | null => {
  for (const text of words) {
    const counted = /(\d{1,3})\s*-?\s*(?:cells?|pks?|packs?)\b/i.exec(text);
    const by = /(\d{1,2})\s*[x×]\s*(\d{1,2})(?![\d.])/i.exec(text);
    const pair = by ? ([Number(by[1]), Number(by[2])] as const) : null;
    if (pair && /cells?\b/i.test(text) && pair[0] > 0 && pair[1] > 0) {
      const cells = pair[0] * pair[1];
      // "3 x 4 cells": the count is the pair's, unless another count was written beside it.
      if (counted === null || Number(counted[1]) === cells || Number(counted[1]) === pair[1]) {
        return { cells, by: pair };
      }
    }
    if (counted && Number(counted[1]) > 1) return { cells: Number(counted[1]), by: null };
  }
  return null;
};

/** The two whole numbers nearest each other that multiply to `n`, smaller first. */
const squarest = (n: number): readonly [number, number] => {
  let a = Math.floor(Math.sqrt(n));
  while (n % a !== 0) a--;
  return [a, n / a];
};

const isChip = (grade: string) => /chip|\d\s*pt\b|\bpoint\b/i.test(grade);

/** A cell this narrow, inches, is no cell: the size on the item is one cell, not the whole. */
const LEAST_CELL_IN = 1.5;
/** Nothing this small is a whole partition. */
const LEAST_PARTITION_IN = 5;

const seedPartition = (facts: ItemRebuildFacts, engines: Engines, ctx: QuotingContext) => {
  const notes: Array<string> = [];
  const R = partitionRates(ctx);
  const d = engines.partition.defaults(ctx) as unknown as PartitionInputs;

  // The cells: the rate table's of that count, else a count of its own.
  const named = facts.partition ? cellsNamed([facts.partition.cells]) : cellsNamed(facts.words);
  const across = (c: PartitionCell) => [c.long + 1, c.short + 1] as const;
  const listed = R.cells.filter((c) => !c.pad && across(c)[0] * across(c)[1] === named?.cells);
  const pair = named === null ? null : (named.by ?? squarest(named.cells));
  const same = (c: PartitionCell) =>
    pair !== null && Math.min(...across(c)) === Math.min(...pair) && listed.includes(c);
  const cell = listed.find(same) ?? (named?.by ? undefined : listed[0]);
  const cells =
    named === null || pair === null
      ? { cellType: "custom", custom: { ...d.custom, long: 0, short: 0 } }
      : cell
        ? { cellType: cell.name }
        : {
            cellType: "custom",
            custom: { ...d.custom, long: Math.min(...pair) - 1, short: Math.max(...pair) - 1 },
          };
  if (named === null) {
    notes.push(
      "The item does not say how many cells it has: enter the cells. It can't be applied without them.",
    );
  } else if (named.by === null) {
    const laid = cell ? across(cell) : pair!;
    notes.push(
      `The item says ${named.cells} cells but not how they are laid out: taken as ${Math.min(...laid)} × ${Math.max(...laid)}. Check it.`,
    );
  }

  // What it is made of.
  const stock = facts.sheetFromStock === true && facts.sheetWidthIn > 0 && facts.sheetLengthIn > 0;
  const chip = facts.grade !== null && isChip(facts.grade);
  const { board, notes: boardNotes } = boardOfItem(facts);
  if (facts.grade === null) {
    notes.push("The item has no board yet: pick the chipboard or the board.");
  } else if (!chip) {
    notes.push(...boardNotes);
  }
  const corrugated = facts.grade !== null && !chip;
  const method = corrugated && !facts.dieCut ? "slotted" : "diecut";
  const cutter = PARTITION_DIE_CUTTERS.find((k) => {
    const code = R.machines[k]?.machineCode;
    return code != null && facts.routeMachineCodes.includes(code);
  });
  const raw: Record<string, unknown> = {
    ...d,
    ...cells,
    L: Math.max(facts.lengthIn, facts.widthIn),
    W: Math.min(facts.lengthIn, facts.widthIn),
    H: facts.depthIn,
    material: corrugated ? "board" : "chip",
    ...(corrugated
      ? {
          board,
          sheeter: false,
          sheet: {
            ...d.sheet,
            ...(stock
              ? { mode: "stock", stockW: facts.sheetWidthIn, stockL: facts.sheetLengthIn }
              : { mode: "custom" }),
          },
        }
      : {}),
    ...(cutter ? { dcMachine: cutter } : {}),
    cutting: defaultCutting(method, R),
    ...(facts.dieRef ? { dieRef: facts.dieRef } : {}),
    pallet: {
      ...d.pallet,
      perPallet: facts.palletQty,
      ...(facts.bundleQty > 0 ? { bundleQty: facts.bundleQty } : {}),
    },
  };
  const first = engines.partition.normalize(raw, ctx) as unknown as PartitionInputs;
  if (facts.partition !== null || named === null) {
    if (named === null && facts.lengthIn > 0) {
      notes.push(
        `The size is the item's, ${first.L} × ${first.W} × ${first.H}: if that is one cell, enter the whole partition's.`,
      );
    }
    return { inputs: first as unknown as BaseInputs, notes };
  }

  // Old items hold the size of one cell; a quote is for the whole partition.
  const g = partitionGeometry(first, R);
  const [along, wide] = [Math.max(1, g.cellsAlong), Math.max(1, g.cellsAcross)];
  const oneCell =
    first.W > 0 &&
    (Math.min(first.L / along, first.W / wide) < LEAST_CELL_IN || first.L <= LEAST_PARTITION_IN);
  if (!oneCell) {
    notes.push(
      `The item's size, ${first.L} × ${first.W} × ${first.H}, is taken as the whole partition's. Check it.`,
    );
    return { inputs: first as unknown as BaseInputs, notes };
  }
  const { cal } = partitionCellSize(first, g, R, ctx);
  const whole = {
    ...first,
    L: round16(along * first.L + g.short * cal),
    W: round16(wide * first.W + g.long * cal),
  };
  notes.push(
    `The item's size, ${first.L} × ${first.W}, is one cell: the whole partition comes to ${whole.L} × ${whole.W} × ${whole.H}. Check it.`,
  );
  return { inputs: engines.partition.normalize(whole, ctx), notes };
};

const seedLamination = (facts: ItemRebuildFacts, engines: Engines, ctx: QuotingContext) => {
  const d = engines.lamination.defaults(ctx) as unknown as LaminationInputs;
  const notes: Array<string> = [];
  const outer = boardOfItem(facts, "outer board");
  const inner = boardOfItem(
    { grade: facts.innerGrade, gradeFlute: facts.innerFlute, fluteCode: null, bookCode: null },
    "inner board",
  );
  notes.push(...outer.notes, ...inner.notes);
  const boxed = facts.lengthIn > 0 && facts.widthIn > 0 && facts.depthIn > 0;
  const { type, flaps } = quoteTypeOfLayout(facts.blankLayout, facts.dimsMode);
  return {
    inputs: engines.lamination.normalize(
      {
        ...d,
        L: facts.lengthIn,
        W: facts.widthIn,
        D: facts.depthIn,
        sizeBy: boxed ? "inside" : "blank",
        blankW: facts.blankWidthIn,
        blankL: facts.blankLengthIn,
        outer: {
          ...d.outer,
          ...(type === "slotted" ? { flaps } : {}),
          ...(facts.grade ? { board: outer.board } : {}),
          ...(facts.glueFlapIn > 0 ? { glueTab: facts.glueFlapIn } : {}),
          ...(facts.printed
            ? {
                machine: "jumboprint",
                print: {
                  ...d.outer.print,
                  colours: Math.max(1, facts.colours),
                  inks: inksOfItem(facts.colourNames ?? []),
                },
              }
            : {}),
        },
        inner: { ...d.inner, ...(facts.innerGrade ? { board: inner.board } : {}) },
      },
      ctx,
    ),
    notes,
  };
};

/**
 * A Custom quote's steps with the machines of the item's route: one that names no machine takes
 * the next of the route's that no step runs on, with its own times, and those left are added at
 * the machine's usual ones.
 */
const customStepsOfItem = (
  ops: ReadonlyArray<CustomOp>,
  facts: Pick<ItemRebuildFacts, "routeMachineCodes">,
  ctx: QuotingContext,
): { readonly ops: ReadonlyArray<CustomOp>; readonly added: ReadonlyArray<string> } => {
  const R = customRatesInUse(ctx);
  const plain = (code: string | null | undefined) => (code ?? "").trim().toUpperCase();
  const centreOf = (op: CustomOp) => R.workcenters.find((w) => w.key === op.workcenterId);
  const has = new Set(ops.map((op) => plain(centreOf(op)?.machineCode)));
  const left = [...new Set(facts.routeMachineCodes.map(plain))].flatMap((code) => {
    const centre =
      code === "" || has.has(code)
        ? undefined
        : R.workcenters.find((w) => plain(w.machineCode) === code);
    return centre ? [centre] : [];
  });
  const added = left.map((w) => w.name);
  const named = ops.map((op) => {
    if (centreOf(op) !== undefined) return op;
    const centre = left.shift();
    if (centre === undefined) return op;
    const fresh = newCustomOp(R, centre.key);
    return {
      ...op,
      workcenterId: centre.key,
      desc: op.desc.trim() === "" ? fresh.desc : op.desc,
      ...(op.runPerHr > 0
        ? {}
        : {
            setupMin: op.setupMin || fresh.setupMin,
            runPerHr: fresh.runPerHr,
            basis: fresh.basis,
          }),
    };
  });
  return { ops: [...named, ...left.map((w) => newCustomOp(R, w.key))], added };
};

/** The types whose sizes are the item's but whose make-up only the person knows. */
const seedOther = (
  type: "sheeter" | "custom_lamination" | "custom" | "kitting",
  facts: ItemRebuildFacts,
  engines: Engines,
  ctx: QuotingContext,
) => {
  const d = engines[type].defaults(ctx);
  const { board, notes: boardNotes } = boardOfItem(facts);
  const [w, l] = [facts.blankWidthIn, facts.blankLengthIn];
  const own = (): Readonly<Record<string, unknown>> => {
    switch (type) {
      case "sheeter":
        return { sheetW: w || facts.widthIn, sheetL: l || facts.lengthIn };
      case "custom_lamination": {
        const { layers } = d as unknown as CustomLaminationInputs;
        return {
          blankW: w,
          blankL: l,
          layers: layers.map((layer, i) => (i === 0 && facts.grade ? { ...layer, board } : layer)),
        };
      }
      case "custom": {
        const { board: lines } = d as unknown as CustomInputs;
        return {
          style: facts.styleText || "Custom",
          dims: { L: facts.lengthIn, W: facts.widthIn, D: facts.depthIn },
          blank: w > 0 && l > 0 ? { w, l } : null,
          ops: customStepsOfItem((d as unknown as CustomInputs).ops, facts, ctx).ops,
          ...(facts.dieRef ? { dieRef: facts.dieRef } : {}),
          board: lines.map((line, i) =>
            i === 0
              ? {
                  ...line,
                  sheetW: facts.sheetWidthIn || w,
                  sheetL: facts.sheetLengthIn || l,
                  outs: Math.max(1, facts.numberUp),
                  ...(facts.grade ? { board } : {}),
                }
              : line,
          ),
        };
      }
      case "kitting":
        return { desc: facts.description };
    }
  };
  return {
    inputs: engines[type].normalize({ ...d, ...own() }, ctx),
    notes: [
      type === "kitting"
        ? "Enter the labour and costs of a kit."
        : "Only the item's sizes and board are filled in: enter what it is made of and the work on it.",
      ...(type === "custom" || type === "custom_lamination" ? boardNotes : []),
    ],
  };
};

const seedBox = (
  type: BoxStyleId,
  facts: ItemRebuildFacts,
  engines: Engines,
  ctx: QuotingContext,
) => {
  const seed = seedSpecCosting(facts, engines, ctx, type);
  const inputs = seed.inputs as unknown as BoxesInputs;
  const d = engines[type].defaults(ctx) as unknown as BoxesInputs;
  return {
    inputs: engines[type].normalize(
      {
        ...inputs,
        // An item with no glue flap recorded takes the quote's usual one.
        ...(facts.glueFlapIn > 0 ? {} : { glueTab: d.glueTab }),
        freight: {
          ...inputs.freight,
          perPallet: facts.palletQty,
          ...(facts.bundleQty > 0 ? { bundleQty: facts.bundleQty } : {}),
        },
      },
      ctx,
    ),
    notes: seed.notes,
  };
};

/**
 * The inputs of a quote of `type` filled in from the item, at the quantities it is priced at,
 * and what whoever checks it has to look at.
 */
export const seedItemRebuild = (
  type: QuoteTypeId,
  item: ItemRebuildFacts,
  engines: Engines,
  ctx: QuotingContext,
): { readonly inputs: BaseInputs; readonly notes: ReadonlyArray<string> } => {
  const facts = withLayout(item);
  const seed =
    type === "partition"
      ? seedPartition(facts, engines, ctx)
      : type === "lamination"
        ? seedLamination(facts, engines, ctx)
        : type === "sheeter" ||
            type === "custom_lamination" ||
            type === "custom" ||
            type === "kitting"
          ? seedOther(type, facts, engines, ctx)
          : seedBox(type, facts, engines, ctx);
  const quantities = [...new Set(facts.quantities.filter((q) => num(q) > 0))].sort((a, b) => a - b);
  const { small } = seed.inputs.columns;
  return {
    inputs: engines[type].normalize(
      {
        ...seed.inputs,
        columns: {
          mode: "qty",
          values: quantities.length > 0 ? quantities : seed.inputs.columns.values,
          ...(small ? { small: { ...small, show: false } } : {}),
        },
      },
      ctx,
    ),
    notes: [
      ...seed.notes,
      ...(quantities.length === 0
        ? ["The item has no price breaks: a new quote's quantities are filled in."]
        : []),
      ...(facts.handHoles && type !== "kitting"
        ? ["The item has hand holes: tick them on the quote, or it loses them."]
        : []),
    ],
  };
};

const isBoxType = (type: QuoteTypeId): type is BoxStyleId => type in BOX_STYLES;

/**
 * An item's saved costing as the item is now. People correct an item after it was costed (a trim,
 * a bigger sheet, a step the quote had not got), and a quote of the old figures would take that
 * back: what differs is taken from the item, and said old → new. A number out the item contradicts
 * with its own die size stays the costing's.
 */
export const costingAsItemIs = (
  type: QuoteTypeId,
  costed: BaseInputs,
  item: ItemRebuildFacts,
  engines: Engines,
  ctx: QuotingContext,
): { readonly inputs: BaseInputs; readonly notes: ReadonlyArray<string> } => {
  if (type === "custom") {
    // The style and the machines are the item's, whatever words the old costing had for them.
    const was = costed as unknown as CustomInputs;
    const { ops, added } = customStepsOfItem(was.ops, item, ctx);
    const style = item.styleText.trim() || was.style;
    const changes = [
      ...(style === was.style ? [] : [`style ${was.style} → ${style}`]),
      ...(added.length === 0 ? [] : [`machines from its route: ${added.join(", ")}`]),
    ];
    return changes.length === 0
      ? { inputs: costed, notes: [] }
      : {
          inputs: engines.custom.normalize({ ...was, style, ops }, ctx),
          notes: [
            `Filled in as the item is now: ${changes.join("; ")}. Check the times of each step.`,
          ],
        };
  }
  const was = costed as unknown as BoxesInputs;
  if (!isBoxType(type) || was.rollStock) return { inputs: costed, notes: [] };
  const facts = withLayout(item);
  const engine = engines[type];
  const quoted = engine.toSpec(costed, GEOMETRY_COLUMN, ctx);
  const changes: Array<string> = [];
  const size = (...v: ReadonlyArray<number>) => v.map((x) => inchesText(x)).join(" × ");
  /** Both sizes are known and are not the same, whichever way round. */
  const differs = (a: readonly [number, number], b: readonly [number, number]) => {
    const [aw, al, bw, bl] = [...a, ...b].map(sixteenths) as [number, number, number, number];
    if (Math.min(aw, al, bw, bl) <= 0) return false;
    return !((aw === bw && al === bl) || (aw === bl && al === bw));
  };
  let next: BoxesInputs = was;

  const flat = type === "diecut" || type === "specialty";
  const blank = [facts.blankWidthIn, facts.blankLengthIn] as const;
  if (flat && differs(blank, [quoted.blankWidthIn, quoted.blankLengthIn])) {
    changes.push(`blank ${size(quoted.blankWidthIn, quoted.blankLengthIn)} → ${size(...blank)}`);
    next = { ...next, W: blank[0], L: blank[1] };
  }
  const box = [facts.lengthIn, facts.widthIn, facts.depthIn] as const;
  const boxWas = [quoted.lengthIn, quoted.widthIn, quoted.depthIn] as const;
  if (
    !flat &&
    box[0] > 0 &&
    box[1] > 0 &&
    box.some((v, i) => sixteenths(v) !== sixteenths(boxWas[i]!))
  ) {
    changes.push(`size ${size(...boxWas)} → ${size(...box)}`);
    next = { ...next, L: box[0], W: box[1], D: box[2] };
  }

  const sheet = [facts.sheetWidthIn, facts.sheetLengthIn] as const;
  const sheetWas = [quoted.orderedSheet?.widthIn ?? 0, quoted.orderedSheet?.lengthIn ?? 0] as const;
  const die = facts.dieSize;
  const dieNow = [die?.widthIn ?? 0, die?.lengthIn ?? 0] as const;
  const dieWas = [quoted.dieSize?.widthIn ?? 0, quoted.dieSize?.lengthIn ?? 0] as const;
  const newSheet = differs(sheet, sheetWas);
  const newDie = differs(dieNow, dieWas);
  const up = Math.max(1, Math.round(facts.numberUp) || 1);
  if (newSheet) changes.push(`sheet ${size(...sheetWas)} → ${size(...sheet)}`);
  if (newDie) changes.push(`die size ${size(...dieWas)} → ${size(...dieNow)}`);
  if (type === "diecut" && was.dieSheet && (newSheet || newDie)) {
    const [sheetW, sheetL] = newSheet ? sheet : sheetWas;
    // The same die lies on its sheet the way round it was costed.
    const holds = (w: number, l: number) => w >= dieWas[0] && l >= dieWas[1];
    const turned =
      !newDie &&
      (dieNow[0] > 0
        ? sixteenths(dieNow[0]) !== sixteenths(dieWas[0])
        : !holds(sheetW, sheetL) && holds(sheetL, sheetW));
    const [w, l] = turned && newSheet ? [sheetL, sheetW] : [sheetW, sheetL];
    const dieSheet = newDie
      ? dieSheetOfItem(facts, up)
      : {
          ...was.dieSheet,
          trimW: Math.max(0, w - dieWas[0]),
          trimL: Math.max(0, l - dieWas[1]),
        };
    changes.push(
      `trim ${size(was.dieSheet.trimW, was.dieSheet.trimL)} → ${size(dieSheet.trimW, dieSheet.trimL)}`,
    );
    next = {
      ...next,
      dieSheet,
      padSheet: facts.sheetFromStock
        ? { mode: "stock", stockW: w, stockL: l }
        : { ...next.padSheet, mode: "custom" },
    };
  } else if (newSheet) {
    const [first, ...more] = next.orderSheets;
    const { stock: _, ...line } = first ?? { oversPct: null };
    if (up !== quoted.numberUp) changes.push(`number out ${quoted.numberUp} → ${up}`);
    next = {
      ...next,
      orderSheets: [
        {
          ...line,
          auto: false,
          sheetW: sheet[0],
          sheetL: sheet[1],
          up,
          ...(facts.sheetFromStock ? { stock: true as const } : {}),
        },
        ...more,
      ],
      ...(BOX_STYLES[type].padSheet
        ? { padSheet: { ...next.padSheet, mode: "manual" as const } }
        : {}),
    };
  }

  // A step added to the route is ticked on the quote, where the quote has it.
  const rows = boxesRatesOf(ctx).machines;
  const codeOf = (key: string) => rows.find((r) => r.key === key)?.machineCode ?? null;
  const has = new Set(
    Object.keys(was.machines)
      .filter((key) => was.machines[key])
      .map(codeOf),
  );
  const added = Object.keys(routeMachines(type, facts, rows)).filter((key) => {
    const code = codeOf(key);
    return code !== null && !has.has(code);
  });
  if (added.length > 0) {
    changes.push(
      `steps + ${added.map((k) => rows.find((r) => r.key === k)?.label ?? k).join(", ")}`,
    );
    const cutter = added.find((k) => k === "rotary" || k === "jumbo" || k === "flatbed");
    next = {
      ...next,
      machines: startingMachines(
        was.machines,
        Object.fromEntries(added.map((key) => [key, true])),
        facts.printed,
      ),
      ...(type === "diecut" && (cutter === "rotary" || cutter === "jumbo" || cutter === "flatbed")
        ? { dcMachine: cutter }
        : {}),
    };
  }
  return changes.length === 0
    ? { inputs: costed, notes: [] }
    : {
        inputs: engine.normalize(next, ctx),
        notes: [
          `The item was changed after it was costed, so it is filled in as it is now: ${changes.join("; ")}. Check those.`,
        ],
      };
};
