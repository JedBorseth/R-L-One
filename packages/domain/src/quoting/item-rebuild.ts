import type { SpecPartition } from "../PartitionPieces.ts";
import type { QuoteTypeId } from "../Quote.ts";
import { num, round16 } from "./common.ts";
import {
  boardOfGrade,
  quoteTypeOfLayout,
  type SpecCostingFacts,
  seedSpecCosting,
} from "./spec-costing.ts";
import type { BoxesInputs, BoxStyleId } from "./types/boxes/inputs.ts";
import { inksOfItem } from "./types/boxes/print.ts";
import type { CustomInputs } from "./types/custom.ts";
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
    | "blankLayout"
    | "dimsMode"
  >,
  costedAs: QuoteTypeId | null,
): QuoteTypeId => {
  if (costedAs !== null) return costedAs;
  if (
    facts.partition !== null ||
    /^0?93\d/.test(facts.styleNo ?? "") ||
    PARTITION_WORDS.test(facts.styleText) ||
    PARTITION_WORDS.test(facts.description)
  ) {
    return "partition";
  }
  if (facts.innerSleeve) return "lamination";
  if (facts.dieCut) return "diecut";
  return quoteTypeOfLayout(facts.blankLayout, facts.dimsMode).type;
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
  const { board, read } = boardOfGrade(
    facts.grade,
    facts.gradeFlute,
    facts.fluteCode,
    facts.bookCode,
  );
  if (facts.grade === null) {
    notes.push("The item has no board yet: pick the chipboard or the board.");
  } else if (!chip && !read) {
    notes.push(`The board "${facts.grade}" does not read as a price-book grade: pick the board.`);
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
  const outer = boardOfGrade(facts.grade, facts.gradeFlute, facts.fluteCode, facts.bookCode);
  const inner = boardOfGrade(facts.innerGrade, facts.innerFlute, facts.innerFlute, null);
  if (!outer.read) notes.push("The outer's board could not be read off the item: pick it.");
  if (!inner.read) notes.push("The inner's board could not be read off the item: pick it.");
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
          ...(outer.read ? { board: outer.board } : {}),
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
        inner: { ...d.inner, ...(inner.read ? { board: inner.board } : {}) },
      },
      ctx,
    ),
    notes,
  };
};

/** The types whose sizes are the item's but whose make-up only the person knows. */
const seedOther = (
  type: "sheeter" | "custom_lamination" | "custom" | "kitting",
  facts: ItemRebuildFacts,
  engines: Engines,
  ctx: QuotingContext,
) => {
  const d = engines[type].defaults(ctx);
  const { board, read } = boardOfGrade(
    facts.grade,
    facts.gradeFlute,
    facts.fluteCode,
    facts.bookCode,
  );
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
          layers: layers.map((layer, i) => (i === 0 && read ? { ...layer, board } : layer)),
        };
      }
      case "custom": {
        const { board: lines } = d as unknown as CustomInputs;
        return {
          style: facts.styleText || "Custom",
          dims: { L: facts.lengthIn, W: facts.widthIn, D: facts.depthIn },
          blank: w > 0 && l > 0 ? { w, l } : null,
          ...(facts.dieRef ? { dieRef: facts.dieRef } : {}),
          board: lines.map((line, i) =>
            i === 0
              ? {
                  ...line,
                  sheetW: facts.sheetWidthIn || w,
                  sheetL: facts.sheetLengthIn || l,
                  outs: Math.max(1, facts.numberUp),
                  ...(read ? { board } : {}),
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
  facts: ItemRebuildFacts,
  engines: Engines,
  ctx: QuotingContext,
): { readonly inputs: BaseInputs; readonly notes: ReadonlyArray<string> } => {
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
