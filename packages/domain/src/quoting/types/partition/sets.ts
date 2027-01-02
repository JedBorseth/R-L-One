/**
 * Whole partitions on one sheet (Trello card 54, December 2026): every piece of a partition is
 * cut from the same sheet, so a sheet carries whole sets (all the long and short pieces of one
 * partition) and the order is partitions ÷ sets a sheet. Staff's example: a 12 × 10 × 10, 12 cell
 * partition (2 long and 3 short pieces) laid "4 rows of 2 large pieces 3 small pieces", 4 up.
 *
 * Every piece is as high as the partition (H), so the sheet is cut into strips H wide and each
 * strip carries pieces end to end on common cut lines (no gaps), like the one-piece layouts in
 * `layout.ts`. A strip holds `a` long pieces (length L) and `b` short pieces (length W) when
 * a·L + b·W ≤ the strip's length. Strips run along the sheet's Length (⌊Width ÷ H⌋ of them) or
 * across its Width (⌊Length ÷ H⌋ of them); both are tried. A sheet carries n sets when its strips
 * hold at least n × long pieces and n × short pieces between them.
 *
 *   stock  the sheet is fixed: the most sets on it
 *   custom the stock sheet is the largest allowed; the sheet is cut down to the strips used and
 *          the longest strip
 *   roll   chipboard: the sheet is a roll width wide and up to the longest sheet long, cut down
 *          along its length
 *
 * A sheet that is cut down picks the least trim; layouts within `TRIM_TIE_PCT` of the least
 * trim count as equal and the one with the most sets wins, then the least trim. Sets typed by
 * hand fix n; the layout is then the least trim for that many.
 */

import { fit, r3 } from "../shared.ts";

/** Trim within this many percentage points of the least counts as the same. */
export const TRIM_TIE_PCT = 1;

/** A strip pattern: `n` strips each carrying `long` long pieces and `short` short pieces. */
export interface PartitionStrip {
  readonly n: number;
  readonly long: number;
  readonly short: number;
  /** Inches of the strip the pieces use. */
  readonly used: number;
}

type Run = "length" | "width";

export interface PartitionSetLayout {
  /** Whole partitions per sheet (0 = not even one fits). */
  readonly sets: number;
  /** The sheet cut from, inches. */
  readonly sheetW: number;
  readonly sheetL: number;
  /** Strips run along the sheet's Length ("length") or across its Width ("width"). */
  readonly run: Run;
  /** Strips cut from the sheet, each H wide. */
  readonly strips: number;
  /** What each strip carries, most strips first. */
  readonly patterns: ReadonlyArray<PartitionStrip>;
  /** Sheet area not used by the sets' pieces, %. */
  readonly trimPct: number;
  /** Chipboard off the roll: the roll width used. */
  readonly roll?: boolean;
  readonly rollW?: number;
  /** Die cut (Trello card 121): the die's size inside the sheet's trim, inches. */
  readonly die?: { readonly w: number; readonly l: number };
}

export interface PartitionSetPieces {
  /** Piece height (the partition's H), inches. */
  readonly h: number;
  /** Long pieces: length (L) and how many a partition. */
  readonly longL: number;
  readonly longN: number;
  /** Short pieces: length (W) and how many a partition. */
  readonly shortL: number;
  readonly shortN: number;
}

const EPS = 1e-9;
/**
 * A sheet or strip length to 0.001", never shorter than the pieces on it: a size in millimetres
 * has more decimals, and rounded down it would no longer hold them.
 */
const r3Up = (v: number) => Math.ceil(v * 1000 - 1e-6) / 1000;

export const NO_PARTITION_SETS: PartitionSetLayout = {
  sets: 0,
  sheetW: 0,
  sheetL: 0,
  run: "length",
  strips: 0,
  patterns: [],
  trimPct: 0,
};

/** Fewer strips, pieces or sets than this are tried; beyond is not a partition sheet. */
const MAX_STRIPS = 200;
const MAX_SETS = 500;

/** A strip's `a` long pieces and `b` short ones, and the inches they use. */
interface Pattern {
  readonly a: number;
  readonly b: number;
  readonly used: number;
}

/**
 * The strips a strip `S` long can carry: for each count of long pieces the most short pieces
 * that fit with them (the rest are never better).
 */
const stripPatterns = (p: PartitionSetPieces, S: number): ReadonlyArray<Pattern> =>
  Array.from({ length: (p.longN > 0 ? fit(S, p.longL) : 0) + 1 }, (_, a) => {
    const b = p.shortN > 0 ? fit(S - a * p.longL + EPS, p.shortL) : 0;
    return { a, b, used: a * p.longL + b * p.shortL };
  }).filter((x) => x.a > 0 || x.b > 0);

interface Plan extends Pick<PartitionSetLayout, "strips" | "patterns"> {
  /** Longest strip used, inches. */
  readonly used: number;
}

/** Strips laid so far: the most short pieces carried, and the strips that carry them. */
interface Laid {
  readonly b: number;
  readonly strip?: Pattern;
  readonly before?: Laid;
}

/**
 * The fewest strips (up to `k`) of the given patterns that carry `sets` partitions, and which:
 * a dynamic program over strips, the long pieces carried (capped at what is needed) and the
 * most short pieces with them. null when `k` strips cannot.
 */
const planFor = (
  pieces: PartitionSetPieces,
  patterns: ReadonlyArray<Pattern>,
  sets: number,
  k: number,
): Plan | null => {
  const needA = sets * pieces.longN;
  const needB = sets * pieces.shortN;
  // best[A]: the most short pieces with A long pieces (capped at needA) after j strips.
  let best = new Array<Laid>(needA + 1);
  best[0] = { b: 0 };
  for (let j = 1; j <= k; j++) {
    const next: typeof best = new Array(needA + 1);
    best.forEach((before, A) => {
      for (const strip of patterns) {
        const A2 = Math.min(needA, A + strip.a);
        const b = Math.min(needB, before.b + strip.b);
        if (b > (next[A2]?.b ?? -1)) next[A2] = { b, strip, before };
      }
    });
    best = next;
    const done = best[needA];
    if (!done || done.b < needB) continue;
    // One pattern on every strip is simpler to cut: use it when it needs no more strips.
    const stripsOf = (need: number, carried: number) => (need > 0 ? Math.ceil(need / carried) : 0);
    const single = patterns
      .map((pt) => ({ pt, n: Math.max(stripsOf(needA, pt.a), stripsOf(needB, pt.b)) }))
      .filter((x) => x.n <= j)
      .sort((x, y) => x.n - y.n || x.pt.used - y.pt.used)[0];
    const counts = new Map<Pattern, number>();
    if (single) counts.set(single.pt, single.n);
    else
      for (let at: Laid | undefined = done; at?.strip; at = at.before)
        counts.set(at.strip, (counts.get(at.strip) ?? 0) + 1);
    return {
      strips: single?.n ?? j,
      patterns: [...counts]
        .map(([pt, n]) => ({ n, long: pt.a, short: pt.b, used: r3(pt.used) }))
        .sort((x, y) => y.n - x.n || y.long - x.long),
      used: Math.max(...[...counts.keys()].map((pt) => pt.used)),
    };
  }
  return null;
};

/**
 * For each count of strips j = 1..k, the most short pieces carried with A long pieces
 * (`rows[j-1][A]`, −1 = cannot): one pass over the patterns per strip, so every set count can
 * be read from it.
 */
const frontier = (
  pieces: PartitionSetPieces,
  patterns: ReadonlyArray<Pattern>,
  k: number,
  sets = MAX_SETS,
): ReadonlyArray<ReadonlyArray<number>> => {
  const maxA = Math.min(
    Math.min(MAX_SETS, sets) * Math.max(1, pieces.longN),
    k * Math.max(0, ...patterns.map((x) => x.a)),
  );
  const rows: Array<Array<number>> = [];
  let best = new Array<number>(maxA + 1).fill(-1);
  best[0] = 0;
  for (let j = 1; j <= k; j++) {
    const next = new Array<number>(maxA + 1).fill(-1);
    for (let A = 0; A <= maxA; A++) {
      const B = best[A] as number;
      if (B < 0) continue;
      for (const pt of patterns) {
        const A2 = Math.min(maxA, A + pt.a);
        if (B + pt.b > (next[A2] as number)) next[A2] = B + pt.b;
      }
    }
    rows.push(next);
    best = next;
  }
  return rows;
};

/** Sets a frontier row carries: the most n with n × long ≤ A and n × short ≤ B. */
const setsIn = (pieces: PartitionSetPieces, row: ReadonlyArray<number>): number => {
  let most = 0;
  row.forEach((B, A) => {
    if (B < 0) return;
    const byA = pieces.longN > 0 ? Math.floor(A / pieces.longN) : MAX_SETS;
    const byB = pieces.shortN > 0 ? Math.floor(B / pieces.shortN) : MAX_SETS;
    most = Math.max(most, Math.min(byA, byB, MAX_SETS));
  });
  return most;
};

/** The most sets `k` strips `S` long can carry (0 when none). */
const mostSets = (pieces: PartitionSetPieces, S: number, k: number): number => {
  const last = frontier(pieces, stripPatterns(pieces, S), k).at(-1);
  return last ? setsIn(pieces, last) : 0;
};

const validPieces = (p: PartitionSetPieces) =>
  p.h > 0 &&
  p.longN >= 0 &&
  p.shortN >= 0 &&
  p.longN + p.shortN > 0 &&
  (p.longN === 0 || p.longL > 0) &&
  (p.shortN === 0 || p.shortL > 0);

/** A layout before its strips are read back: how many sets, strips and how long. */
interface Candidate {
  readonly sets: number;
  readonly run: Run;
  /** Strips and their length. */
  readonly strips: number;
  readonly len: number;
  /** The sheet is the roll width across, the strips stacked along (strips across the roll). */
  readonly rollW?: number;
  readonly trimPct: number;
  readonly area: number;
}

/** Of a sheet's `area`, the % that `sets` partitions leave. */
export const partitionSetTrim = (p: PartitionSetPieces, sets: number, area: number) => {
  const used = sets * (p.h * (p.longN * p.longL + p.shortN * p.shortL));
  return area > 0 ? Math.max(0, (1 - used / area) * 100) : 0;
};

/**
 * Least trim (within `TRIM_TIE_PCT`), then the most sets, then the least trim, then the smaller
 * sheet: the winner and every candidate as good, for `simplest` to choose between.
 */
const pickCutDown = (cands: ReadonlyArray<Candidate>): ReadonlyArray<Candidate> => {
  const least = Math.min(...cands.map((c) => c.trimPct));
  const sorted = cands
    .filter((c) => c.trimPct <= least + TRIM_TIE_PCT + EPS)
    .sort((x, y) => y.sets - x.sets || x.trimPct - y.trimPct || x.area - y.area);
  const top = sorted[0];
  return sorted.filter(
    (c) =>
      top &&
      c.sets === top.sets &&
      Math.abs(c.trimPct - top.trimPct) < 1e-6 &&
      Math.abs(c.area - top.area) < 1e-6,
  );
};

/** Of layouts as good as each other, the one with the fewest kinds of strip (strips along the Length on a tie). */
const simplest = (layouts: ReadonlyArray<PartitionSetLayout>): PartitionSetLayout =>
  layouts
    .filter((l) => l.sets > 0)
    .sort(
      (x, y) =>
        x.patterns.length - y.patterns.length ||
        x.sheetW * x.sheetL - y.sheetW * y.sheetL ||
        Number(x.run !== "length") - Number(y.run !== "length"),
    )[0] ?? NO_PARTITION_SETS;

/** The set counts to try: the typed one, else every count up to the most. */
const setCounts = (typed: number, most: number) =>
  typed > 0 ? (typed <= most ? [typed] : []) : Array.from({ length: most }, (_, i) => i + 1);

/**
 * Every length a strip of pieces can come to, up to `S`: each is a sheet length worth trying
 * (a longer sheet is trim). 54 for staff's row of 2 × 12 + 3 × 10.
 */
const usedLengths = (p: PartitionSetPieces, S: number): ReadonlyArray<number> => {
  const out = new Set<number>();
  for (const { a, b: most } of stripPatterns(p, S)) {
    for (let b = a === 0 ? 1 : 0; b <= most; b++) {
      out.add(Math.min(S, r3Up(a * p.longL + b * p.shortL)));
    }
  }
  return [...out];
};

/** Work allowed for trying sheet lengths (strips × long pieces × patterns, summed). */
const LENGTH_BUDGET = 3_000_000;

/**
 * The strip lengths to try for a cut-down sheet: every one a strip can come to, unless that is
 * too much work (many small pieces); then the full length, whole sets end to end (staff's
 * rows), and the fullest strip for each count of long pieces.
 */
const lengthsToTry = (
  p: PartitionSetPieces,
  S: number,
  k: number,
  most: number,
): ReadonlyArray<number> => {
  const all = usedLengths(p, S);
  const patterns = stripPatterns(p, S);
  const cost = all.length * k * Math.max(1, most * p.longN) * (patterns.length || 1);
  if (cost <= LENGTH_BUDGET) return all;
  const setLen = p.longN * p.longL + p.shortN * p.shortL;
  const rows = Array.from({ length: setLen > 0 ? fit(S, setLen) : 0 }, (_, i) =>
    Math.min(S, r3Up((i + 1) * setLen)),
  );
  const fullest = patterns.map((x) => Math.min(S, r3Up(x.used)));
  return [...new Set([S, ...rows, ...fullest])];
};

/**
 * Candidates for strips up to `S` long, at most `k` of them: for each length a pattern uses
 * (`cutDown`) or `S` alone, and each set count, the fewest strips. `sheet` turns strips and
 * strip length into the sheet's area.
 */
const candidates = (
  p: PartitionSetPieces,
  run: Run,
  S: number,
  k: number,
  typed: number,
  cutDown: boolean,
  area: (strips: number, len: number) => number,
  extra: { readonly rollW?: number } = {},
): ReadonlyArray<Candidate> => {
  const out: Array<Candidate> = [];
  const most = mostSets(p, S, k);
  for (const len of cutDown ? lengthsToTry(p, S, k, most) : [S]) {
    const byStrips = frontier(p, stripPatterns(p, len), k, most).map((row) => setsIn(p, row));
    for (const n of setCounts(typed, most)) {
      const j = byStrips.findIndex((carried) => carried >= n) + 1;
      if (j === 0) continue;
      const a = area(j, len);
      out.push({
        sets: n,
        run,
        strips: j,
        len,
        trimPct: partitionSetTrim(p, n, a),
        area: a,
        ...extra,
      });
    }
  }
  return out;
};

/** The chosen candidate with its strips read back, and the sheet it is cut on. */
const layoutOf = (
  p: PartitionSetPieces,
  c: Candidate,
  sheet: (plan: Plan) => { readonly w: number; readonly l: number },
): PartitionSetLayout => {
  const plan = planFor(p, stripPatterns(p, c.len), c.sets, c.strips);
  if (!plan) return NO_PARTITION_SETS;
  const s = sheet(plan);
  return {
    sets: c.sets,
    sheetW: r3Up(s.w),
    sheetL: r3Up(s.l),
    run: c.run,
    strips: plan.strips,
    patterns: plan.patterns,
    trimPct: partitionSetTrim(p, c.sets, s.w * s.l),
    ...(c.rollW === undefined ? {} : { roll: true, rollW: c.rollW }),
  };
};

/**
 * Sets on a fixed sheet `SW` × `SL` (a stock sheet): the most sets, whichever way the strips
 * run (along the Length on a tie), or `typed` sets when they fit.
 */
const partitionSetsOnSheetRaw = (
  p: PartitionSetPieces,
  SW: number,
  SL: number,
  typed = 0,
  /** Which way the strips may run. */
  runs: ReadonlyArray<Run> = ["length", "width"],
): PartitionSetLayout => {
  if (!validPieces(p) || !(SW > 0 && SL > 0))
    return { ...NO_PARTITION_SETS, sheetW: SW, sheetL: SL };
  const layouts: Array<PartitionSetLayout> = [];
  for (const run of runs) {
    const S = run === "length" ? SL : SW;
    const k = Math.min(MAX_STRIPS, fit(run === "length" ? SW : SL, p.h));
    const cands = candidates(p, run, S, k, typed, false, () => SW * SL);
    const most = cands.reduce<Candidate | null>((a, c) => (a && a.sets >= c.sets ? a : c), null);
    if (most) layouts.push(layoutOf(p, most, () => ({ w: SW, l: SL })));
  }
  const top = Math.max(0, ...layouts.map((l) => l.sets));
  const best = simplest(layouts.filter((l) => l.sets === top));
  return best.sets > 0 ? best : { ...NO_PARTITION_SETS, sheetW: SW, sheetL: SL };
};

/**
 * Sets on a custom sheet no bigger than `maxW` × `maxL`, cut down to the strips used and the
 * longest strip: the least trim (see `pickCutDown`), or `typed` sets.
 */
const partitionSetsCustomRaw = (
  p: PartitionSetPieces,
  maxW: number,
  maxL: number,
  typed = 0,
): PartitionSetLayout => {
  if (!validPieces(p) || !(maxW > 0 && maxL > 0)) return NO_PARTITION_SETS;
  const cands: Array<Candidate> = [];
  for (const run of ["length", "width"] as const) {
    const S = run === "length" ? maxL : maxW;
    const k = Math.min(MAX_STRIPS, fit(run === "length" ? maxW : maxL, p.h));
    cands.push(...candidates(p, run, S, k, typed, true, (j, len) => j * p.h * len));
  }
  return simplest(
    pickCutDown(cands).map((best) =>
      layoutOf(p, best, (plan) =>
        best.run === "length"
          ? { w: plan.strips * p.h, l: plan.used }
          : { w: plan.used, l: plan.strips * p.h },
      ),
    ),
  );
};

/**
 * Chipboard off the roll: a sheet one of `widths` wide and up to `maxL` long, cut down along its
 * length. Strips across the roll are the roll width long; strips along it run up to `maxL`.
 */
const partitionSetsOnRollRaw = (
  p: PartitionSetPieces,
  widths: ReadonlyArray<number>,
  maxL: number,
  typed = 0,
): PartitionSetLayout => {
  if (!validPieces(p) || !(maxL > 0)) return NO_PARTITION_SETS;
  const cands: Array<Candidate> = [];
  for (const RW of widths.filter((w) => w > 0)) {
    // Strips across the roll: each RW long, stacked along the sheet's length.
    cands.push(
      ...candidates(
        p,
        "width",
        RW,
        Math.min(MAX_STRIPS, fit(maxL, p.h)),
        typed,
        false,
        (j) => RW * j * p.h,
        { rollW: RW },
      ),
    );
    // Strips along the roll: ⌊RW ÷ H⌋ of them, the sheet as long as the longest.
    cands.push(
      ...candidates(
        p,
        "length",
        maxL,
        Math.min(MAX_STRIPS, fit(RW, p.h)),
        typed,
        true,
        (_j, len) => RW * len,
        { rollW: RW },
      ),
    );
  }
  return simplest(
    pickCutDown(cands).map((best) => {
      const RW = best.rollW ?? 0;
      return layoutOf(p, best, (plan) =>
        best.run === "width" ? { w: RW, l: plan.strips * p.h } : { w: RW, l: plan.used },
      );
    }),
  );
};

/**
 * The layouts are pure and take a few milliseconds (more for many small pieces); a quote works
 * out the same one several times an edit, so the last few are kept.
 */
const cache = new Map<string, PartitionSetLayout>();
const memo =
  <A extends ReadonlyArray<unknown>>(name: string, f: (...args: A) => PartitionSetLayout) =>
  (...args: A): PartitionSetLayout => {
    const key = `${name}:${JSON.stringify(args)}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const out = f(...args);
    if (cache.size >= 64) cache.delete(cache.keys().next().value as string);
    cache.set(key, out);
    return out;
  };

/** Sets on a fixed sheet (a stock sheet): `partitionSetsOnSheetRaw`. */
export const partitionSetsOnSheet = memo("sheet", partitionSetsOnSheetRaw);
/** Sets on a custom sheet cut down from the largest allowed: `partitionSetsCustomRaw`. */
export const partitionSetsCustom = memo("custom", partitionSetsCustomRaw);
/** Sets on chipboard sheeted off the roll: `partitionSetsOnRollRaw`. */
export const partitionSetsOnRoll = memo("roll", partitionSetsOnRollRaw);

/** "4 rows of 2 long + 3 short", "6 rows of 1 long + 3 short, 2 rows of 3 long". */
export const partitionStripsText = (lay: PartitionSetLayout): string =>
  lay.patterns
    .map(({ n, long, short }) => {
      const parts = [
        ...(long > 0 ? [`${long} long`] : []),
        ...(short > 0 ? [`${short} short`] : []),
      ];
      return `${n} ${n === 1 ? "row" : "rows"} of ${parts.join(" + ")}`;
    })
    .join(", ");
