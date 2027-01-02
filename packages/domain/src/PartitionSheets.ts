import { inchesText } from "./Inches.ts";
import {
  type PartitionPieceKey,
  partitionSheetsFor,
  type SpecPartition,
  type SpecPartitionSheet,
} from "./PartitionPieces.ts";
import {
  type PartitionSetLayout,
  partitionSetsOnSheet,
  partitionStripsText,
} from "./quoting/types/partition/sets.ts";

/**
 * How many partitions, or pieces of one kind, come out of a sheet, worked out from the item's
 * piece list (`SpecPartition`): every sheet count of a partition job (Board to order, a board
 * decision, the job sheet, the board to issue) is its quantity over this.
 *
 * Every piece is as high as the partition, so a sheet is cut into strips that high and each strip
 * carries pieces end to end on common cut lines. The strips run along the sheet's length: board's
 * flutes run across the deckle, and a partition stands on its flutes. They run across the width
 * only on a sheet too narrow for one strip along it.
 */

/** A partition whose long and short pieces come out of one sheet together. */
export const cutTogether = (p: SpecPartition): boolean =>
  p.together && p.pieces.every((x) => x.key !== "pad");

const pieceOf = (p: SpecPartition, key: PartitionPieceKey) => p.pieces.find((x) => x.key === key);

/** The most strips `highIn` high, and pieces `longIn` long in each, on a sheet. */
const strips = (highIn: number, longIn: number, widthIn: number, lengthIn: number) => {
  const fit = (span: number, size: number) =>
    size > 0 ? Math.max(0, Math.floor(span / size + 1e-9)) : 0;
  return { across: fit(widthIn, highIn), along: fit(lengthIn, longIn) };
};

/** What a sheet gives: `up` partitions or pieces, and how it is cut, in words. */
export interface PartitionNest {
  readonly up: number;
  /** Strips cut from the sheet; null when the pieces of a set lie in uneven strips. */
  readonly strips: number | null;
  /** The strips run across the sheet's width, against the flute. */
  readonly turned: boolean;
  /** "3 rows of 2 long + 4 short"; "" when nothing fits. */
  readonly text: string;
  /** % of the sheet the pieces use. */
  readonly usedPct: number;
}

const NONE: PartitionNest = { up: 0, strips: null, turned: false, text: "", usedPct: 0 };

const ofSets = (lay: PartitionSetLayout): PartitionNest =>
  lay.sets > 0
    ? {
        up: lay.sets,
        strips: lay.sets % lay.strips === 0 ? lay.strips : null,
        turned: lay.run === "width",
        text: partitionStripsText(lay),
        usedPct: 100 - lay.trimPct,
      }
    : NONE;

/**
 * Whole partitions (`key` "set"), or pieces of one kind, on a slotted sheet, inches. `anyWay`
 * also counts strips across the width when they give more: the most that could come out, which
 * a quote may have laid out.
 */
export const partitionNest = (
  p: SpecPartition,
  key: string,
  widthIn: number,
  lengthIn: number,
  anyWay = false,
): PartitionNest => {
  if (key === "set") {
    const long = pieceOf(p, "long");
    const short = pieceOf(p, "short");
    const pieces = {
      h: Math.max(0, ...p.pieces.map((x) => x.heightIn)),
      longL: long?.lengthIn ?? 0,
      longN: long?.perUnit ?? 0,
      shortL: short?.lengthIn ?? 0,
      shortN: short?.perUnit ?? 0,
    };
    const along = ofSets(partitionSetsOnSheet(pieces, widthIn, lengthIn, 0, ["length"]));
    if (along.up > 0 && !anyWay) return along;
    const across = ofSets(partitionSetsOnSheet(pieces, widthIn, lengthIn, 0, ["width"]));
    return across.up > along.up ? across : along;
  }
  const piece = p.pieces.find((x) => x.key === key);
  if (!piece) return NONE;
  const lay = (turned: boolean): PartitionNest => {
    const s = turned
      ? strips(piece.heightIn, piece.lengthIn, lengthIn, widthIn)
      : strips(piece.heightIn, piece.lengthIn, widthIn, lengthIn);
    const up = s.across * s.along;
    if (up <= 0) return NONE;
    return {
      up,
      strips: s.across,
      turned,
      text: `${s.across} ${s.across === 1 ? "row" : "rows"} of ${s.along}`,
      usedPct: ((up * piece.heightIn * piece.lengthIn) / (widthIn * lengthIn)) * 100,
    };
  };
  const along = lay(false);
  if (along.up > 0 && !anyWay) return along;
  const across = lay(true);
  return across.up > along.up ? across : along;
};

/** A piece as it lies on its sheet, inches from the sheet's corner: `x`, `w` across its width. */
export interface PartitionLaidPiece {
  readonly key: PartitionPieceKey;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly l: number;
}

/** A sheet of a partition's list with every piece where it is cut, for a drawing of it. */
export interface PartitionSheetPlan {
  /** The die's place on a die cut sheet; null when slotted, or its size is not on the item. */
  readonly die: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly l: number;
  } | null;
  readonly pieces: ReadonlyArray<PartitionLaidPiece>;
}

/** Sizes on file are rounded, the sheet's to the sixteenth. */
const ROUNDING_IN = 1 / 16;

/** The strips of a layout of whole partitions, its long pieces first in each. */
const laidSets = (
  lay: PartitionSetLayout,
  h: number,
  longL: number,
  shortL: number,
): ReadonlyArray<PartitionLaidPiece> => {
  const out: Array<PartitionLaidPiece> = [];
  let strip = 0;
  for (const pattern of lay.patterns) {
    for (let n = 0; n < pattern.n; n++, strip++) {
      let at = 0;
      for (let i = 0; i < pattern.long + pattern.short; i++) {
        const key = i < pattern.long ? "long" : "short";
        const size = key === "long" ? longL : shortL;
        out.push(
          lay.run === "length"
            ? { key, x: strip * h, y: at, w: h, l: size }
            : { key, x: at, y: strip * h, w: size, l: h },
        );
        at += size;
      }
    }
  }
  return out;
};

/**
 * Where each piece lies on a sheet of the item's list, `up` of them as the list says: whole
 * partitions in the strips `partitionNest` puts in words, or rows of one kind of piece. Null when
 * that many do not fit as listed, so nothing is drawn that is not so.
 */
export const partitionSheetPlan = (
  p: SpecPartition,
  s: SpecPartitionSheet,
): PartitionSheetPlan | null => {
  if (!(s.widthIn > 0 && s.lengthIn > 0 && s.up > 0)) return null;
  const die =
    p.method === "diecut" && s.dieWidthIn !== null && s.dieLengthIn !== null
      ? { w: s.dieWidthIn, l: s.dieLengthIn }
      : null;
  const area = die ?? { w: s.widthIn, l: s.lengthIn };
  const laid = (slack: number): ReadonlyArray<PartitionLaidPiece> | null => {
    const [W, L] = [area.w + slack, area.l + slack];
    if (s.key === "set") {
      const long = pieceOf(p, "long");
      const short = pieceOf(p, "short");
      const h = Math.max(0, ...p.pieces.map((x) => x.heightIn));
      const set = {
        h,
        longL: long?.lengthIn ?? 0,
        longN: long?.perUnit ?? 0,
        shortL: short?.lengthIn ?? 0,
        shortN: short?.perUnit ?? 0,
      };
      // The layout in words when it gives this many, else one that gives just this many.
      for (const asked of [0, s.up]) {
        for (const run of ["length", "width"] as const) {
          const lay = partitionSetsOnSheet(set, W, L, asked, [run]);
          if (lay.sets === s.up) return laidSets(lay, h, set.longL, set.shortL);
        }
      }
      return null;
    }
    const piece = p.pieces.find((x) => x.key === s.key);
    if (!piece) return null;
    const ways = [
      { w: piece.heightIn, l: piece.lengthIn },
      { w: piece.lengthIn, l: piece.heightIn },
    ].map((size) => {
      const fit = strips(size.w, size.l, W, L);
      return { ...size, ...fit, up: fit.across * fit.along };
    });
    const way = ways.find((x) => x.up === s.up) ?? ways.find((x) => x.up > s.up);
    return way
      ? Array.from({ length: s.up }, (_, i) => ({
          key: piece.key,
          x: Math.floor(i / way.along) * way.w,
          y: (i % way.along) * way.l,
          w: way.w,
          l: way.l,
        }))
      : null;
  };
  const pieces = laid(0) ?? laid(ROUNDING_IN);
  if (!pieces) return null;
  // In the middle of the sheet, as the die is.
  const dx = (s.widthIn - Math.max(...pieces.map((x) => x.x + x.w))) / 2;
  const dy = (s.lengthIn - Math.max(...pieces.map((x) => x.y + x.l))) / 2;
  return {
    die: die && { x: (s.widthIn - die.w) / 2, y: (s.lengthIn - die.l) / 2, ...die },
    pieces: pieces.map((x) => ({ ...x, x: x.x + dx, y: x.y + dy })),
  };
};

/** What a sheet gives, in the shape `blanksOnSheet` answers in. */
interface PartitionsOnSheet {
  readonly up: number;
  readonly across: number;
  readonly down: number;
  readonly turned: boolean;
  readonly usedPct: number;
  /** How the sheet is cut: "3 rows of 2 long + 4 short"; "" when none fits. */
  readonly text: string;
}

/**
 * Whole partitions (`key` "set"), or pieces of one kind, on a sheet. A die cuts what the die cuts,
 * whatever sheet it is on, as long as the sheet takes the die.
 */
const onSheet = (
  p: SpecPartition,
  key: string,
  widthIn: number,
  lengthIn: number,
): PartitionsOnSheet => {
  if (p.method === "diecut") {
    const on = p.sheets.find((s) => s.key === key);
    const [dieW, dieL] = [on?.dieWidthIn ?? 0, on?.dieLengthIn ?? 0];
    const [needW, needL] =
      dieW > 0 && dieL > 0 ? [dieW, dieL] : [on?.widthIn ?? 0, on?.lengthIn ?? 0];
    const takes = needW <= widthIn + 0.03125 && needL <= lengthIn + 0.03125;
    const up = on && takes ? on.up : 0;
    const area = p.pieces.reduce(
      (a, x) => a + (key === "set" ? x.perUnit : x.key === key ? 1 : 0) * x.heightIn * x.lengthIn,
      0,
    );
    return {
      up,
      across: 1,
      down: up,
      turned: false,
      text: up > 0 ? "one stroke of the die" : "",
      usedPct: up > 0 ? ((up * area) / (widthIn * lengthIn)) * 100 : 0,
    };
  }
  const nest = partitionNest(p, key, widthIn, lengthIn);
  return {
    up: nest.up,
    across: nest.strips ?? 1,
    down: nest.strips ? nest.up / nest.strips : nest.up,
    turned: nest.turned,
    usedPct: nest.usedPct,
    text: nest.text,
  };
};

/**
 * Partitions on a sheet for a partition cut together, as `blanksOnSheet` answers for a blank;
 * null for any other item, whose blank says how many fit. Its blank is one long piece, which
 * says nothing about how many whole partitions a sheet carries.
 */
export const partitionsOnSheet = (
  p: SpecPartition | null | undefined,
  widthIn: number,
  lengthIn: number,
): PartitionsOnSheet | null => (p && cutTogether(p) ? onSheet(p, "set", widthIn, lengthIn) : null);

/**
 * What an item's own sheet gives of what its number out counts: whole partitions when they are cut
 * together, else its first kind of piece.
 */
export const partitionFirstOnSheet = (
  p: SpecPartition,
  widthIn: number,
  lengthIn: number,
): PartitionsOnSheet => onSheet(p, partitionSheetKeys(p)[0] ?? "set", widthIn, lengthIn);

/** A sheet of the item, inches. */
export interface PartitionItemSheet {
  readonly widthIn: number;
  readonly lengthIn: number;
  /** Cut from a stock sheet. */
  readonly stock: boolean;
  /** The number out staff typed; undefined when nobody said. */
  readonly asked?: number | undefined;
}

export interface PartitionOut {
  /** Partitions (cut together) or pieces, a sheet. */
  readonly up: number;
  /** `up` as rows across the deckle by along the chop. */
  readonly across: number;
  readonly along: number;
}

export type PartitionNumberOut =
  | {
      readonly ok: true;
      readonly first: PartitionOut;
      /** The short pieces on their own sheet; null when they come with the long ones. */
      readonly second: PartitionOut | null;
      /** The piece list with its sheets brought up to date. */
      readonly partition: SpecPartition;
    }
  | { readonly ok: false; readonly message: string };

const same = (a: number, b: number) => Math.abs(a - b) <= 1 / 16 + 1e-9;

/** The keys of the sheets a partition is cut from: one of whole partitions, or one a piece. */
export const partitionSheetKeys = (p: SpecPartition): ReadonlyArray<string> =>
  cutTogether(p) ? ["set"] : p.pieces.filter((x) => x.perUnit > 0).map((x) => x.key);

/** What a sheet of the piece list is called: "Whole partitions", "Long pieces". */
export const partitionSheetLabel = (p: SpecPartition, key: string): string =>
  p.sheets.find((s) => s.key === key)?.label ??
  (key === "set" ? "Whole partitions" : (pieceOf(p, key as PartitionPieceKey)?.label ?? key));

const nounOf = (key: string, n: number) => {
  const one = key === "set" ? "partition" : key === "pad" ? "pad" : `${key} piece`;
  return `${n} ${one}${n === 1 ? "" : "s"}`;
};

/**
 * The number out of a partition's sheets from its piece list, and the list with those sheets on
 * it. A sheet the list already describes (a quote laid it out, or somebody typed its number on
 * the quote) keeps its number; on any other sheet the pieces are nested. A number typed on the
 * item stands when that many can come out, and is refused when they can't. `second` is the short
 * pieces' sheet, when they are cut on one of their own.
 */
export const partitionNumberOut = (
  p: SpecPartition,
  sheets: { readonly first: PartitionItemSheet; readonly second: PartitionItemSheet | null },
): PartitionNumberOut => {
  const keys = partitionSheetKeys(p);
  const outs: Array<PartitionOut> = [];
  const listed: Array<SpecPartitionSheet> = [];
  for (const [i, key] of keys.entries()) {
    const sheet = i === 0 ? sheets.first : sheets.second;
    const on = p.sheets.find((s) => s.key === key);
    if (!sheet || !(sheet.widthIn > 0 && sheet.lengthIn > 0)) {
      // No sheet on file: nothing to nest on, so what the list says stands.
      if (on) listed.push(on);
      outs.push({ up: Math.max(1, on?.up ?? 1), across: 1, along: Math.max(1, on?.up ?? 1) });
      continue;
    }
    const sameSheet =
      on !== undefined && same(on.widthIn, sheet.widthIn) && same(on.lengthIn, sheet.lengthIn);
    const { asked } = sheet;
    const nest = partitionNest(p, key, sheet.widthIn, sheet.lengthIn);
    let up = nest.up;
    if (on && on.up > 0 && (sameSheet || p.method === "diecut") && (asked ?? on.up) === on.up) {
      up = on.up;
    } else if (asked !== undefined) {
      const most = partitionNest(p, key, sheet.widthIn, sheet.lengthIn, true).up;
      if (p.method !== "diecut" && asked > most) {
        return {
          ok: false,
          message: `A ${inchesText(sheet.widthIn)} × ${inchesText(sheet.lengthIn)} in sheet gives ${nounOf(key, most)}, not ${asked}, by the item's piece list`,
        };
      }
      up = asked;
    }
    if (up <= 0) {
      return {
        ok: false,
        message: `The ${key === "set" ? "pieces of one partition" : `${key} pieces`} don't fit on a ${inchesText(sheet.widthIn)} × ${inchesText(sheet.lengthIn)} in sheet: check the piece list and the sheet`,
      };
    }
    const rows = up === nest.up ? nest.strips : null;
    outs.push(
      rows && !nest.turned ? { up, across: rows, along: up / rows } : { up, across: 1, along: up },
    );
    listed.push(
      sameSheet && on
        ? { ...on, up }
        : {
            key,
            label: partitionSheetLabel(p, key),
            widthIn: sheet.widthIn,
            lengthIn: sheet.lengthIn,
            up,
            stock: sheet.stock,
            rollWidthIn: null,
            dieWidthIn: on?.dieWidthIn ?? null,
            dieLengthIn: on?.dieLengthIn ?? null,
          },
    );
  }
  return {
    ok: true,
    first: outs[0] ?? { up: 1, across: 1, along: 1 },
    second: outs[1] ?? null,
    partition: { ...p, sheets: listed },
  };
};

const count = (n: number) => n.toLocaleString("en-CA");

/** "6 partitions a sheet (3 rows of 2 long + 4 short)". */
const outText = (p: SpecPartition, s: SpecPartitionSheet): string => {
  const nests = [false, true].map((any) => partitionNest(p, s.key, s.widthIn, s.lengthIn, any));
  // The rows only when they are the ones that give this number.
  const nest = p.method === "slotted" ? nests.find((n) => n.up === s.up) : undefined;
  const how = p.method === "diecut" ? " (one stroke of the die)" : nest ? ` (${nest.text})` : "";
  return `${nounOf(s.key, s.up)} a sheet${how}`;
};

const perPartition = (p: SpecPartition, s: SpecPartitionSheet): number =>
  s.key === "set" ? 1 : (p.pieces.find((x) => x.key === s.key)?.perUnit ?? 1);

const sheetsText = (n: number) => `${count(n)} ${n === 1 ? "sheet" : "sheets"}`;

const sheetWorking = (p: SpecPartition, quantity: number, s: SpecPartitionSheet): string => {
  const perUnit = perPartition(p, s);
  const pieces = quantity * perUnit;
  const need =
    perUnit === 1
      ? count(pieces)
      : `${count(quantity)} × ${perUnit} = ${count(pieces)} pieces, ${count(pieces)}`;
  const sheets = s.up > 0 ? Math.ceil(pieces / s.up - 1e-9) : 0;
  return `${outText(p, s)}. ${need} ÷ ${s.up} = ${sheetsText(sheets)}`;
};

/**
 * How each sheet's count is worked out for `quantity` partitions, for whoever cuts them to check:
 * "6 partitions a sheet (3 rows of 2 long + 4 short). 1,000 ÷ 6 = 167 sheets".
 */
export const partitionWorking = (p: SpecPartition, quantity: number): ReadonlyArray<string> =>
  p.sheets.map((s) => sheetWorking(p, quantity, s));

/** The board a partition job's docket names: the stock sheets chosen for it and what they leave. */
export interface PartitionJobBoard {
  readonly source: "stock" | "mill";
  readonly sheetsRequired: number;
  /** The item's own board, ordered for what too few stock sheets leave short. */
  readonly rest?:
    | {
        readonly sheets: number;
        readonly sheetDeckle16ths: number;
        readonly sheetChop16ths: number;
        readonly numberUp: number;
      }
    | null
    | undefined;
}

/** A sheet the docket lists, with how many of it the job takes. */
export interface PartitionDocketSheet {
  readonly key: string;
  readonly label: string;
  readonly widthIn: number;
  readonly lengthIn: number;
  readonly up: number;
  readonly dieWidthIn: number | null;
  readonly dieLengthIn: number | null;
  readonly sheets: number;
}

/**
 * What a partition's docket says of its sheets, agreeing with its Board box: the first sheet counts
 * the stock sheets a board decision chose, however many the quantity would take, and the item's own
 * board follows for what they leave: "7 partitions a sheet (…). 100 sheets make 700 of 1,000. The
 * other 300 ÷ 6 = 50 sheets of its own board".
 */
export const partitionDocket = (
  p: SpecPartition,
  quantity: number,
  board: PartitionJobBoard | null,
): {
  readonly sheets: ReadonlyArray<PartitionDocketSheet>;
  readonly working: ReadonlyArray<string>;
} => {
  const sheets: Array<PartitionDocketSheet> = [];
  const working: Array<string> = [];
  partitionSheetsFor(p, quantity).forEach(({ sheet, sheets: need }, i) => {
    const chosen = i === 0 && board?.source === "stock" ? board.sheetsRequired : 0;
    const listed = (over: Partial<PartitionDocketSheet>): PartitionDocketSheet => ({
      key: sheet.key,
      label: `${sheet.label} sheet`,
      widthIn: sheet.widthIn,
      lengthIn: sheet.lengthIn,
      up: sheet.up,
      dieWidthIn: sheet.dieWidthIn,
      dieLengthIn: sheet.dieLengthIn,
      sheets: need,
      ...over,
    });
    if (chosen <= 0 || chosen === need) {
      sheets.push(listed({}));
      working.push(sheetWorking(p, quantity, sheet));
      return;
    }
    sheets.push(listed({ sheets: chosen }));
    const pieces = quantity * perPartition(p, sheet);
    const made = chosen * sheet.up;
    const text = [
      outText(p, sheet),
      `${sheetsText(chosen)} ${chosen === 1 ? "makes" : "make"} ${count(made)} of ${count(pieces)}`,
    ];
    const rest = board?.rest;
    if (rest && rest.sheets > 0) {
      sheets.push(
        listed({
          key: `${sheet.key}-rest`,
          label: "Its own board",
          widthIn: rest.sheetDeckle16ths / 16,
          lengthIn: rest.sheetChop16ths / 16,
          up: rest.numberUp,
          sheets: rest.sheets,
        }),
      );
      text.push(
        `The other ${count(pieces - made)} ÷ ${rest.numberUp} = ${sheetsText(rest.sheets)} of its own board`,
      );
    }
    working.push(text.join(". "));
  });
  return { sheets, working };
};
