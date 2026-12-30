import type { BoardSpec, QuotingSettingsValue } from "../Quote.ts";
import {
  BOARD_LINERS,
  type BoardPricer,
  type BoardResolution,
  type BoardTier,
  boardBookOffers,
  insertChargeOf,
  NONSKID_VARIANTS,
  type NonskidVariant,
  nonskidVariant,
  normalizeBoardSpec,
  withoutCustomBoard,
} from "./board.ts";
import type { CalcColumn, OrderSheet } from "./types.ts";

/**
 * Board prices by supplier (docs/quoting.md, "Board prices by supplier"; the owner's request,
 * December 2026): every supplier's whole tier ladder for one board, and for one order the
 * supplier price breaks a few more sheets would reach.
 *
 * This is about the board RL buys, not the boxes it sells: "I order 1000 sheets but there is
 * a price break at 1010, I should probably just order 10 extra." The board bill is the
 * supplier's: MSF ordered × $/MSF (CAD) + the book's set-up charges, and its insert charge when
 * the quote's board asks for it. It is not the quote's
 * material cost, which adds waste and spreads set-ups over the run.
 *
 * Pure: no I/O, no clock. Prices come from the `BoardPricer`, so tiers, below-minimum, set-up
 * charges, small-sheet adders, FX and the supplier ranking are exactly `resolve`/`compare`'s.
 */

const EPS = 1e-9;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The tier an order of `msf` lands in: the last whose minimum it reaches (else the first). */
const tierIndexAt = (tiers: ReadonlyArray<BoardTier>, msf: number): number => {
  let idx = 0;
  tiers.forEach((t, i) => {
    if (msf >= num(t.minMsf) - EPS) idx = i;
  });
  return idx;
};

/** A book's tiers, each resolved at the MSF it starts at (priceTiers, else resolve per tier). */
const tiersOf = (
  pricer: BoardPricer,
  spec: BoardSpec,
  bookCode: string,
): ReadonlyArray<{ readonly tier: BoardTier; readonly res: BoardResolution }> => {
  if (pricer.priceTiers) return pricer.priceTiers(spec, bookCode);
  const book = pricer.books.find((b) => b.code === bookCode);
  const tiers = Array.isArray(book?.body?.tiers) ? book.body.tiers : [];
  return tiers.map((t, index) => ({
    tier: { key: t.key, label: t.label, minMsf: num(t.minMsf), index },
    res: inBook(pricer, spec, bookCode, num(t.minMsf)),
  }));
};

/** Resolve `spec` in one named book (whether Auto would pick it or not). */
const inBook = (pricer: BoardPricer, spec: BoardSpec, bookCode: string, msf: number) =>
  pricer.resolve({ ...withoutCustomBoard(spec), supplier: bookCode }, msf);

// ---------------------------------------------------------------------------------------
// The ladder

/** One tier of one book, priced for the board. */
export interface BoardLadderStep {
  readonly tier: BoardTier;
  readonly ok: boolean;
  /** Supplier currency per MSF, everything included. */
  readonly perMSF: number;
  readonly perMSFCAD: number;
  /** Per-order set-up charges at this tier, CAD and the book's currency. */
  readonly setupCharge: number;
  readonly setupChargeSupplier: number;
  /**
   * The book lists no price for this board at this tier, so the pricer takes another tier's
   * (as `resolve` does, with a warning): that tier's label. Null when the tier has its own.
   */
  readonly pricedAs: string | null;
}

export interface BoardLadderBook {
  readonly bookCode: string;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  /** CAD per unit of the book's currency (1 for CAD books). */
  readonly fx: number;
  /** The book can make this board. */
  readonly ok: boolean;
  /** Why it cannot (when !ok). */
  readonly reason: string;
  /** Every tier, in the book's order (empty when !ok). */
  readonly steps: ReadonlyArray<BoardLadderStep>;
  /** For each order MSF asked about: the index of the tier it lands in (null when !ok). */
  readonly landsIn: ReadonlyArray<number | null>;
  /** For each order MSF: below the book's lowest tier (priced at that tier). */
  readonly belowMin: ReadonlyArray<boolean>;
}

export interface BoardLadder {
  /** Every active book, in `compare`'s order at the first order MSF: cheapest first, books that cannot make it last. */
  readonly books: ReadonlyArray<BoardLadderBook>;
  /** For each order MSF: the cheapest book's code (`compare`'s ranking), or null when none can make it. */
  readonly cheapest: ReadonlyArray<string | null>;
}

/**
 * Every active book's whole tier ladder for `spec`, with the tier each of `orderMsfs` (one per
 * quote column) lands in and the cheapest book at each.
 */
export const boardLadder = (
  pricer: BoardPricer,
  spec: BoardSpec,
  orderMsfs: ReadonlyArray<number>,
): BoardLadder => {
  const msfs = orderMsfs.map((m) => Math.max(0, num(m)));
  const first = pricer.compare(spec, msfs[0] ?? 0);
  const cheapest = msfs.map((m) => {
    const best = pricer.compare(spec, m).find((r) => r.ok);
    return best?.bookCode ?? null;
  });
  const books = first.map((r): BoardLadderBook => {
    const code = r.bookCode ?? "";
    const base = {
      bookCode: code,
      supplier: r.supplier,
      currency: r.currency,
      fx: isNum(r.fx) ? r.fx : 1,
    };
    if (!r.ok || !code)
      return {
        ...base,
        ok: false,
        reason: r.reason ?? "",
        steps: [],
        landsIn: msfs.map(() => null),
        belowMin: msfs.map(() => false),
      };
    const priced = tiersOf(pricer, spec, code);
    const steps = priced.map(
      ({ tier, res }): BoardLadderStep => ({
        tier,
        ok: res.ok,
        perMSF: res.ok ? res.perMSF : 0,
        perMSFCAD: res.ok ? res.perMSFCAD : 0,
        setupCharge: res.ok ? res.setupCharge : 0,
        setupChargeSupplier: res.ok ? (res.setupChargeSupplier ?? res.setupCharge) : 0,
        pricedAs:
          res.ok && res.tier && res.tier.index !== undefined && res.tier.index !== tier.index
            ? res.tier.label
            : null,
      }),
    );
    const tiers = steps.map((s) => s.tier);
    return {
      ...base,
      ok: true,
      reason: "",
      steps,
      landsIn: msfs.map((m) => (tiers.length ? tierIndexAt(tiers, m) : null)),
      belowMin: msfs.map((m) => tiers.length > 0 && m > 0 && m < num(tiers[0]!.minMsf) - EPS),
    };
  });
  return { books, cheapest };
};

// ---------------------------------------------------------------------------------------
// The breaks for one order

/** The board one quote column buys: the sheets it orders, and their MSF. */
export interface BoardOrder {
  /** MSF ordered from the supplier: the order sheets' total, else the column's board MSF. */
  readonly msf: number;
  /** Sheet lines ordered (several for partitions' long and short pieces). */
  readonly lines: ReadonlyArray<OrderSheet>;
}

/** What a column orders: its order sheets (with a size and a count) and their MSF. */
export const columnBoardOrder = (col: CalcColumn): BoardOrder => {
  const lines = col.orderSheets.filter(
    (s) => num(s.sheets) > 0 && num(s.sheetW) > 0 && num(s.sheetL) > 0,
  );
  const msf = lines.reduce((a, s) => a + (num(s.sheets) * sheetSqft(s)) / 1000, 0);
  return { msf: msf > 0 ? msf : Math.max(0, num(col.msf)), lines };
};

const sheetSqft = (s: Pick<OrderSheet, "sheetW" | "sheetL">) =>
  (num(s.sheetW) * num(s.sheetL)) / 144;

/** One sheet line at a break. */
export interface BoardBreakLine {
  readonly key: string;
  readonly label: string;
  readonly sheets: number;
  readonly extraSheets: number;
}

/** A higher tier of one book, and what ordering up to it would do to the board bill. */
export interface BoardBreak {
  /** The tier reached. */
  readonly tier: BoardTier;
  /** MSF ordered at the break (at least the tier's minimum). */
  readonly msf: number;
  readonly extraMsf: number;
  /** Sheets ordered at the break, and how many more than now: one sheet line only, else null. */
  readonly sheets: number | null;
  readonly extraSheets: number | null;
  /** Every sheet line at the break, scaled in proportion (each rounded up). */
  readonly lines: ReadonlyArray<BoardBreakLine>;
  /** $/MSF at the break (supplier currency, CAD), and the set-up charges there (CAD). */
  readonly perMSF: number;
  readonly perMSFCAD: number;
  readonly setupCharge: number;
  /** The board bill at the break, CAD: MSF × $/MSF + set-up, and the insert charge when ticked. */
  readonly cost: number;
  /** This book's bill now − the bill at the break: more than 0 means ordering up costs less in total. */
  readonly saves: number;
  /** The quote's board bill now − the bill at the break (null when the quote's board has no price). */
  readonly savesVsQuote: number | null;
  /** Ordering up to the break costs less in total than this book's order as it stands. */
  readonly cheaper: boolean;
  /**
   * Worth ordering: cheaper in total than this book now, and no dearer than the quote's
   * board as it stands. For the quote's own book the two are the same.
   */
  readonly worthIt: boolean;
  /** Within `settings.nearBreakPct` of the order (the rule the near-break suggestions use). */
  readonly close: boolean;
}

/** One book's price for the order now, and its higher tiers. */
export interface BoardOrderSupplier {
  readonly bookCode: string;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  readonly ok: boolean;
  readonly reason: string;
  /** The book the quote's board is priced from for this order. */
  readonly quoted: boolean;
  /** Cheapest at this order (`compare`'s ranking). */
  readonly cheapest: boolean;
  readonly now: {
    readonly tier: BoardTier;
    readonly perMSF: number;
    readonly perMSFCAD: number;
    readonly setupCharge: number;
    /** The board bill, CAD. */
    readonly cost: number;
    readonly belowMin: boolean;
  } | null;
  /** Every tier above the one the order lands in, lowest first. */
  readonly breaks: ReadonlyArray<BoardBreak>;
}

export interface BoardOrderBreaks {
  readonly msf: number;
  /** Sheets ordered (one sheet line only, else null). */
  readonly sheets: number | null;
  readonly lineCount: number;
  /** The book the quote's board is priced from at this order (null for a typed board), and its bill (CAD). */
  readonly quotedBook: string | null;
  readonly quotedCost: number | null;
  /** In `compare`'s order: cheapest first, books that cannot make it last. */
  readonly suppliers: ReadonlyArray<BoardOrderSupplier>;
}

export interface BoardOrderOptions {
  /** `settings.nearBreakPct` (0 or missing means 15, as the near-break suggestions read it). */
  readonly nearBreakPct?: QuotingSettingsValue["nearBreakPct"] | undefined;
  /**
   * Price each sheet with its short side as the width (partitions do; boxes price the sheet
   * as laid out, width across). Only matters to small-sheet adders.
   */
  readonly shortSideFirst?: boolean | undefined;
}

/** The spec priced for one sheet line: its size, for small-sheet adders (as the engines do). */
const sizedSpec = (spec: BoardSpec, line: OrderSheet | undefined, shortFirst: boolean) => {
  if (!line) return spec;
  const w = num(line.sheetW);
  const l = num(line.sheetL);
  if (!(w > 0 && l > 0)) return spec;
  const [a, b] = shortFirst ? [Math.min(w, l), Math.max(w, l)] : [w, l];
  return { ...spec, sheetW: r3(a), sheetL: r3(b) };
};

/** `spec` with the size of the order's first sheet, for the ladder's small-sheet adders. */
export const boardSpecForOrder = (
  spec: BoardSpec,
  order: BoardOrder | undefined,
  shortSideFirst = false,
): BoardSpec => sizedSpec(spec, order?.lines[0], shortSideFirst);

/**
 * For one order (a quote column), every book's bill now and at each higher tier: the sheets
 * that reach it, the extra sheets, and whether ordering up costs less in total.
 *
 * A break is reached at ⌈min MSF × 1000 ÷ sq ft per sheet⌉ sheets (one sheet line). With
 * several lines (partitions' long and short pieces) every line is scaled in proportion and
 * rounded up, so the pieces still pair up and the total reaches the tier; the bill prices each
 * line at its own size at the order's total MSF, with one set-up, as the partition engine does.
 */
export const boardOrderBreaks = (
  pricer: BoardPricer,
  spec: BoardSpec,
  order: BoardOrder,
  opts: BoardOrderOptions = {},
): BoardOrderBreaks => {
  const msf = Math.max(0, num(order.msf));
  const lines = order.lines.filter((l) => num(l.sheets) > 0 && sheetSqft(l) > 0);
  const shortFirst = !!opts.shortSideFirst;
  const pct = num(opts.nearBreakPct) || 15;
  const one = lines.length === 1 ? lines[0]! : null;
  const baseSpec = sizedSpec(spec, lines[0], shortFirst);
  const empty: BoardOrderBreaks = {
    msf,
    sheets: one ? num(one.sheets) : null,
    lineCount: lines.length,
    quotedBook: null,
    quotedCost: null,
    suppliers: [],
  };
  if (!(msf > 0)) return empty;

  /** Each line's MSF for a set of sheet counts (no lines: the order's MSF in one piece). */
  const lineMsfs = (counts: ReadonlyArray<number>) =>
    lines.map((l, i) => (num(counts[i]) * sheetSqft(l)) / 1000);
  const nowCounts = lines.map((l) => num(l.sheets));

  /** The bill in one book at tier MSF `at`, for these line MSFs. */
  const bill = (code: string, at: number, parts: ReadonlyArray<number>) => {
    if (!lines.length) {
      const r = inBook(pricer, baseSpec, code, at);
      if (!r.ok) return null;
      const board = at * r.perMSFCAD;
      return { r, cost: board + num(r.setupCharge) + insertChargeOf(r, board) };
    }
    let first: BoardResolution | null = null;
    let cost = 0;
    let setup = 0;
    for (let i = 0; i < lines.length; i++) {
      const r = inBook(pricer, sizedSpec(spec, lines[i], shortFirst), code, at);
      if (!r.ok) return null;
      first ??= r;
      cost += num(parts[i]) * r.perMSFCAD;
      setup = Math.max(setup, num(r.setupCharge));
    }
    return first ? { r: first, cost: cost + setup + insertChargeOf(first, cost) } : null;
  };

  /** Sheet counts that reach `min` MSF, never one short. */
  const countsFor = (min: number): ReadonlyArray<number> => {
    if (!lines.length) return [];
    let counts: Array<number>;
    if (one) counts = [Math.ceil((min * 1000) / sheetSqft(one) - EPS)];
    else {
      const f = min / msf;
      counts = lines.map((l) => Math.ceil(num(l.sheets) * f - EPS));
    }
    // Floating-point slop must never leave the order a sheet short of the tier.
    for (let guard = 0; guard < 5; guard++) {
      const total = lineMsfs(counts).reduce((a, b) => a + b, 0);
      if (total >= min - EPS) break;
      counts = counts.map((c, i) => (i === 0 ? c + 1 : c));
    }
    return counts;
  };

  const quoted = pricer.resolve(baseSpec, msf);
  const quotedBook = quoted.ok ? quoted.bookCode : null;
  const nowParts = lines.length ? lineMsfs(nowCounts) : [msf];
  const quotedBill = quotedBook ? bill(quotedBook, msf, nowParts) : null;
  // A board typed on the quote is in no book: its bill is its own price, with no set-up.
  const quotedCost = quotedBill
    ? quotedBill.cost
    : quoted.custom
      ? nowParts.reduce((a, b) => a + b, 0) * quoted.perMSFCAD
      : null;

  const ranked = pricer.compare(baseSpec, msf);
  const cheapestCode = ranked.find((r) => r.ok)?.bookCode ?? null;

  const suppliers = ranked.map((r): BoardOrderSupplier => {
    const code = r.bookCode ?? "";
    const head = {
      bookCode: code,
      supplier: r.supplier,
      currency: r.currency,
      quoted: code !== "" && code === quotedBook,
      cheapest: code !== "" && code === cheapestCode,
    };
    const nowBill = r.ok && code ? bill(code, msf, nowParts) : null;
    if (!nowBill)
      return {
        ...head,
        ok: false,
        reason: r.reason || "No price.",
        now: null,
        breaks: [],
      };
    const tiers = tiersOf(pricer, baseSpec, code).map((t) => t.tier);
    const at = tierIndexAt(tiers, msf);
    const nowTier = tiers[at] ?? nowBill.r.tier ?? { key: "", label: "", minMsf: 0 };
    const breaks: Array<BoardBreak> = [];
    for (const t of tiers.slice(at + 1)) {
      const min = num(t.minMsf);
      if (!(min > msf + EPS)) continue;
      const counts = countsFor(min);
      const parts = lines.length ? lineMsfs(counts) : [min];
      const atMsf = parts.reduce((a, b) => a + b, 0);
      const there = bill(code, atMsf, parts);
      if (!there) continue;
      const saves = nowBill.cost - there.cost;
      const savesVsQuote = quotedCost === null ? null : quotedCost - there.cost;
      const cheaper = saves > 0.005;
      breaks.push({
        tier: t,
        msf: atMsf,
        extraMsf: atMsf - msf,
        sheets: one ? num(counts[0]) : null,
        extraSheets: one ? num(counts[0]) - num(one.sheets) : null,
        lines: lines.map((l, i) => ({
          key: l.key,
          label: l.label,
          sheets: num(counts[i]),
          extraSheets: num(counts[i]) - num(l.sheets),
        })),
        perMSF: there.r.perMSF,
        perMSFCAD: there.r.perMSFCAD,
        setupCharge: num(there.r.setupCharge),
        cost: there.cost,
        saves,
        savesVsQuote,
        cheaper,
        worthIt: cheaper && (savesVsQuote === null || savesVsQuote > 0.005),
        close: (min - msf) / min <= pct / 100 + EPS,
      });
    }
    return {
      ...head,
      ok: true,
      reason: "",
      now: {
        tier: nowTier,
        perMSF: nowBill.r.perMSF,
        perMSFCAD: nowBill.r.perMSFCAD,
        setupCharge: num(nowBill.r.setupCharge),
        cost: nowBill.cost,
        belowMin: !!nowBill.r.belowMin,
      },
      breaks,
    };
  });

  return { ...empty, quotedBook, quotedCost, suppliers };
};

// ---------------------------------------------------------------------------------------
// Upgrades by supplier

/** What one option adds at one book. */
export interface BoardUpgradeCell {
  readonly bookCode: string;
  /** The book prices the plain board with this option. */
  readonly ok: boolean;
  /** Added per MSF over the plain board, in the book's currency and in CAD (surcharges included). */
  readonly perMSF: number;
  readonly perMSFCAD: number;
  /** Added to the per-order set-up charges, CAD. */
  readonly setupCharge: number;
  /** What the pricer says about it: "requires … — added", "… per 1000 lineal ft …". */
  readonly note: string;
  /** Why the book cannot (when !ok). */
  readonly reason: string;
}

/** A liner, upgrade or extra, priced at every book. */
export interface BoardUpgradeRow {
  /** 'liner:white', 'up:wra', 'up:nonskid:flaps', 'ex:<book code>:<adder id>'. */
  readonly key: string;
  readonly kind: "liner" | "upgrade" | "extra";
  readonly label: string;
  /** The quote's board has it. */
  readonly on: boolean;
  /** The quote's board with it added. A book's own extra also picks that book when on Auto. */
  readonly add: BoardSpec;
  /** One per book, in `books` order; null where the option is another book's own extra. */
  readonly cells: ReadonlyArray<BoardUpgradeCell | null>;
}

export interface BoardUpgradeBook {
  readonly bookCode: string;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  /** The book makes the plain board. */
  readonly ok: boolean;
  readonly reason: string;
  /** The plain board per MSF at the order's MSF, and the tier it lands in. */
  readonly perMSF: number;
  readonly perMSFCAD: number;
  readonly tierLabel: string;
}

export interface BoardUpgradeTable {
  /** Every active book, in `compare`'s order for the plain board: cheapest first. */
  readonly books: ReadonlyArray<BoardUpgradeBook>;
  /** Options at least one book prices for this board, and any the quote has: liners, upgrades, extras. */
  readonly rows: ReadonlyArray<BoardUpgradeRow>;
}

/** The spec as stored: no empty `extras`. */
const storedSpec = (s: BoardSpec & { readonly extras?: ReadonlyArray<string> }): BoardSpec => {
  const { extras, ...rest } = s;
  return extras?.length ? { ...rest, extras: [...extras] } : rest;
};

/**
 * Every liner, upgrade and extra the active books list, with what each adds per MSF at each
 * book (the owner's request, December 2026: every supplier "with upgrade options for all of
 * them").
 *
 * Each option is priced on its own over the plain board: the quote's wall, flute and grade
 * with a kraft liner and nothing else, at `msf`. The figure is the pricer's price with the
 * option less its price without, so it is what the book really adds (a per-medium adder times
 * the mediums, the book's % surcharges on top, an adder the option requires). It does not
 * depend on what else the quote has ticked, so the columns compare like with like.
 */
export const boardUpgradeTable = (
  pricer: BoardPricer,
  spec: BoardSpec,
  msf: number,
): BoardUpgradeTable => {
  const quote = normalizeBoardSpec(spec);
  const at = Math.max(0, num(msf));
  const { whiteTo: _whiteTo, linerUpgrades: _linerUpgrades, ...rest } = quote;
  const plain: BoardSpec = { ...rest, liner: "kraft", upgrades: {}, extras: [], supplier: "auto" };

  const ranked = pricer.compare(plain, at);
  const base = new Map<string, BoardResolution>();
  const books = ranked.map((r): BoardUpgradeBook => {
    const code = r.bookCode ?? "";
    base.set(code, r);
    return {
      bookCode: code,
      supplier: r.supplier,
      currency: r.currency,
      ok: r.ok,
      reason: r.ok ? "" : (r.reason ?? ""),
      perMSF: r.ok ? r.perMSF : 0,
      perMSFCAD: r.ok ? r.perMSFCAD : 0,
      tierLabel: r.ok ? (r.tier?.label ?? "") : "",
    };
  });

  /** The plain board with one option, priced in one book, against the plain board there. */
  const cell = (code: string, withOption: BoardSpec, adderId?: string): BoardUpgradeCell => {
    const off = base.get(code);
    const no = (reason: string): BoardUpgradeCell => ({
      bookCode: code,
      ok: false,
      perMSF: 0,
      perMSFCAD: 0,
      setupCharge: 0,
      note: "",
      reason,
    });
    if (!off?.ok) return no(off?.reason ?? "");
    const on = inBook(pricer, withOption, code, at);
    if (!on.ok) return no(on.reason ?? "");
    const note = on.warnings.filter((w) => !off.warnings.includes(w)).join(" ");
    // An extra the book lists for other grades is skipped by the pricer, with a warning.
    const priced = adderId === undefined || on.adders.some((a) => a.id === adderId);
    if (!priced && Math.abs(on.perMSF - off.perMSF) < EPS && !/lineal ft/.test(note))
      return no(note || "Not for this board.");
    return {
      bookCode: code,
      ok: true,
      perMSF: on.perMSF - off.perMSF,
      perMSFCAD: on.perMSFCAD - off.perMSFCAD,
      setupCharge: num(on.setupCharge) - num(off.setupCharge),
      note,
      reason: "",
    };
  };

  const rows: Array<BoardUpgradeRow> = [];
  const push = (row: BoardUpgradeRow) => {
    if (row.on || row.cells.some((c) => c?.ok)) rows.push(row);
  };
  const active = pricer.books.filter((b) => b.active);

  for (const l of BOARD_LINERS) {
    if (l.value === "kraft") continue;
    const on = quote.liner === l.value;
    if (!on && !active.some((b) => boardBookOffers(b, l.value))) continue;
    const withOption: BoardSpec = { ...plain, liner: l.value };
    push({
      key: `liner:${l.value}`,
      kind: "liner",
      label: `${l.label} top`,
      on,
      add: storedSpec({ ...quote, liner: l.value }),
      cells: books.map((b) => cell(b.bookCode, withOption)),
    });
  }

  const offered = pricer.upgrades();
  const nonskidOn = nonskidVariant(quote.upgrades.nonskid);
  for (const u of offered) {
    if (u.kind !== "upgrade") continue;
    const variants: ReadonlyArray<NonskidVariant | null> =
      u.key === "nonskid"
        ? NONSKID_VARIANTS.map((n) => n.value).filter(
            (v) => (u.variants ?? []).includes(v) || nonskidOn === v,
          )
        : [null];
    for (const v of variants) {
      const value = v ?? true;
      const text = v ? (NONSKID_VARIANTS.find((n) => n.value === v)?.text ?? v) : "";
      push({
        key: v ? `up:${u.key}:${v}` : `up:${u.key}`,
        kind: "upgrade",
        label: v ? `${u.label}, ${text}` : u.label,
        on: v ? nonskidOn === v : !!quote.upgrades[u.key],
        add: storedSpec({ ...quote, upgrades: { ...quote.upgrades, [u.key]: value } }),
        cells: books.map((b) => cell(b.bookCode, { ...plain, upgrades: { [u.key]: value } })),
      });
    }
  }

  for (const u of offered) {
    if (u.kind !== "extra") continue;
    const owner = u.books[0] ?? "";
    push({
      key: `ex:${owner}:${u.key}`,
      kind: "extra",
      label: u.label,
      on: quote.extras.includes(u.key),
      add: storedSpec({
        ...quote,
        extras: [...quote.extras.filter((x) => x !== u.key), u.key],
        supplier: quote.supplier === "auto" && owner ? owner : quote.supplier,
      }),
      cells: books.map((b) =>
        b.bookCode === owner ? cell(owner, { ...plain, extras: [u.key] }, u.key) : null,
      ),
    });
  }

  return { books, rows };
};
