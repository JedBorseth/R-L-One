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
import { round3 } from "./common.ts";
import type { CalcColumn, OrderSheet } from "./types.ts";

/**
 * Every supplier's whole tier ladder for one board, and the price breaks a few more sheets would
 * reach (docs/quoting.md, "Board prices by supplier"). This is the board RL buys, not the boxes it
 * sells: the bill is MSF ordered × $/MSF (CAD) + the book's set-up and insert charges, without the
 * quote's waste. Prices, tiers and ranking are the `BoardPricer`'s own.
 */

const EPS = 1e-9;

/** Not `common.ts`'s, which reads "$1,200" too. */
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The last whose minimum `msf` reaches, else the first. */
const tierIndexAt = (tiers: ReadonlyArray<BoardTier>, msf: number): number => {
  const last = tiers.findLastIndex((t) => msf >= num(t.minMsf) - EPS);
  return Math.max(0, last);
};

/** In one named book, whether Auto would pick it or not. */
const inBook = (pricer: BoardPricer, spec: BoardSpec, bookCode: string, msf: number) =>
  pricer.resolve({ ...withoutCustomBoard(spec), supplier: bookCode }, msf);

const tiersOf = (
  pricer: BoardPricer,
  spec: BoardSpec,
  bookCode: string,
): ReadonlyArray<{ readonly tier: BoardTier; readonly res: BoardResolution }> => {
  if (pricer.priceTiers) return pricer.priceTiers(spec, bookCode);
  const tiers = pricer.books.find((b) => b.code === bookCode)?.body?.tiers;
  return (Array.isArray(tiers) ? tiers : []).map((t, index) => ({
    tier: { key: t.key, label: t.label, minMsf: num(t.minMsf), index },
    res: inBook(pricer, spec, bookCode, num(t.minMsf)),
  }));
};

export interface BoardLadderStep {
  readonly tier: BoardTier;
  readonly ok: boolean;
  /** Supplier currency per MSF, everything included. */
  readonly perMSF: number;
  readonly perMSFCAD: number;
  /** Per order, in CAD and in the book's currency. */
  readonly setupCharge: number;
  readonly setupChargeSupplier: number;
  /**
   * The label of another tier whose price the pricer takes (with a warning), as the book lists none
   * for this board at this one. Null when the tier has its own.
   */
  readonly pricedAs: string | null;
}

export interface BoardLadderBook {
  readonly bookCode: string;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  /** CAD per unit of the book's currency. */
  readonly fx: number;
  readonly ok: boolean;
  readonly reason: string;
  /** Empty when !ok. */
  readonly steps: ReadonlyArray<BoardLadderStep>;
  /** For each order MSF asked about: the index of its tier (null when !ok). */
  readonly landsIn: ReadonlyArray<number | null>;
  /** For each order MSF: below the book's lowest tier, and priced at it. */
  readonly belowMin: ReadonlyArray<boolean>;
}

export interface BoardLadder {
  /**
   * In `compare`'s order at the first order MSF: cheapest first, books that cannot make it last.
   */
  readonly books: ReadonlyArray<BoardLadderBook>;
  /** For each order MSF: the cheapest book's code, or null when none can make it. */
  readonly cheapest: ReadonlyArray<string | null>;
}

/** `orderMsfs`: one per quote column. */
export const boardLadder = (
  pricer: BoardPricer,
  spec: BoardSpec,
  orderMsfs: ReadonlyArray<number>,
): BoardLadder => {
  const msfs = orderMsfs.map((m) => Math.max(0, num(m)));
  const cheapest = msfs.map((m) => pricer.compare(spec, m).find((r) => r.ok)?.bookCode ?? null);
  const books = pricer.compare(spec, msfs[0] ?? 0).map((r): BoardLadderBook => {
    const bookCode = r.bookCode ?? "";
    const ok = r.ok && bookCode !== "";
    const priced = ok ? tiersOf(pricer, spec, bookCode) : [];
    const tiers = priced.map((t) => t.tier);
    const lowest = tiers[0] && num(tiers[0].minMsf);
    return {
      bookCode,
      supplier: r.supplier,
      currency: r.currency,
      fx: r.fx !== undefined && Number.isFinite(r.fx) ? r.fx : 1,
      ok,
      reason: ok ? "" : (r.reason ?? ""),
      steps: priced.map(({ tier, res }) => ({
        tier,
        ok: res.ok,
        perMSF: res.ok ? res.perMSF : 0,
        perMSFCAD: res.ok ? res.perMSFCAD : 0,
        setupCharge: res.ok ? res.setupCharge : 0,
        setupChargeSupplier: res.ok ? (res.setupChargeSupplier ?? res.setupCharge) : 0,
        pricedAs:
          res.ok && res.tier?.index !== undefined && res.tier.index !== tier.index
            ? res.tier.label
            : null,
      })),
      landsIn: msfs.map((m) => (lowest === undefined ? null : tierIndexAt(tiers, m))),
      belowMin: msfs.map((m) => lowest !== undefined && m > 0 && m < lowest - EPS),
    };
  });
  return { books, cheapest };
};

export interface BoardOrder {
  /** The order sheets' total, else the column's board MSF. */
  readonly msf: number;
  /** Several for partitions' long and short pieces. */
  readonly lines: ReadonlyArray<OrderSheet>;
}

export const columnBoardOrder = (col: CalcColumn): BoardOrder => {
  const lines = col.orderSheets.filter(
    (s) => num(s.sheets) > 0 && num(s.sheetW) > 0 && num(s.sheetL) > 0,
  );
  const msf = lines.reduce((a, s) => a + (num(s.sheets) * sheetSqft(s)) / 1000, 0);
  return { msf: msf > 0 ? msf : Math.max(0, num(col.msf)), lines };
};

const sheetSqft = (s: Pick<OrderSheet, "sheetW" | "sheetL">) =>
  (num(s.sheetW) * num(s.sheetL)) / 144;

export interface BoardBreakLine {
  readonly key: string;
  readonly label: string;
  readonly sheets: number;
  readonly extraSheets: number;
}

/** A higher tier of one book, and what ordering up to it would do to the board bill. */
export interface BoardBreak {
  readonly tier: BoardTier;
  /** At least the tier's minimum. */
  readonly msf: number;
  readonly extraMsf: number;
  /** Null unless there is exactly one sheet line. */
  readonly sheets: number | null;
  readonly extraSheets: number | null;
  /** Scaled in proportion, each rounded up. */
  readonly lines: ReadonlyArray<BoardBreakLine>;
  readonly perMSF: number;
  readonly perMSFCAD: number;
  readonly setupCharge: number;
  /** The board bill, CAD. */
  readonly cost: number;
  /** This book's bill now − the bill at the break. */
  readonly saves: number;
  /** Null when the quote's board has no price. */
  readonly savesVsQuote: number | null;
  readonly cheaper: boolean;
  /** Cheaper than this book now, and no dearer than the quote's board as it stands. */
  readonly worthIt: boolean;
  /** Within `settings.nearBreakPct` of the order. */
  readonly close: boolean;
}

export interface BoardOrderSupplier {
  readonly bookCode: string;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  readonly ok: boolean;
  readonly reason: string;
  /** The book the quote's board is priced from. */
  readonly quoted: boolean;
  readonly cheapest: boolean;
  readonly now: {
    readonly tier: BoardTier;
    readonly perMSF: number;
    readonly perMSFCAD: number;
    readonly setupCharge: number;
    readonly cost: number;
    readonly belowMin: boolean;
  } | null;
  /** Lowest first. */
  readonly breaks: ReadonlyArray<BoardBreak>;
}

export interface BoardOrderBreaks {
  readonly msf: number;
  /** Null unless there is exactly one sheet line. */
  readonly sheets: number | null;
  readonly lineCount: number;
  /** Null for a typed board. */
  readonly quotedBook: string | null;
  readonly quotedCost: number | null;
  /** Cheapest first, books that cannot make it last. */
  readonly suppliers: ReadonlyArray<BoardOrderSupplier>;
}

export interface BoardOrderOptions {
  /** 0 or missing means 15. */
  readonly nearBreakPct?: QuotingSettingsValue["nearBreakPct"] | undefined;
  /**
   * Price each sheet with its short side as the width, as partitions do; boxes price it as laid
   * out. Only matters to small-sheet adders.
   */
  readonly shortSideFirst?: boolean | undefined;
}

/** For small-sheet adders, as the engines do. */
const sizedSpec = (spec: BoardSpec, line: OrderSheet | undefined, shortFirst: boolean) => {
  const w = num(line?.sheetW);
  const l = num(line?.sheetL);
  if (!(w > 0 && l > 0)) return spec;
  const [a, b] = shortFirst ? [Math.min(w, l), Math.max(w, l)] : [w, l];
  return { ...spec, sheetW: round3(a), sheetL: round3(b) };
};

export const boardSpecForOrder = (
  spec: BoardSpec,
  order: BoardOrder | undefined,
  shortSideFirst = false,
): BoardSpec => sizedSpec(spec, order?.lines[0], shortSideFirst);

/**
 * For one order, every book's bill now and at each higher tier. With several lines (partitions'
 * long and short pieces) every line is scaled in proportion and rounded up, so the pieces still
 * pair up; each is priced at its own size at the order's total MSF, with one set-up, as the
 * partition engine does.
 */
export const boardOrderBreaks = (
  pricer: BoardPricer,
  spec: BoardSpec,
  order: BoardOrder,
  opts: BoardOrderOptions = {},
): BoardOrderBreaks => {
  const msf = Math.max(0, num(order.msf));
  const lines = order.lines.filter((l) => num(l.sheets) > 0 && sheetSqft(l) > 0);
  const shortFirst = opts.shortSideFirst === true;
  const pct = num(opts.nearBreakPct) || 15;
  const one = lines.length === 1 ? lines[0]! : null;
  const baseSpec = sizedSpec(spec, lines[0], shortFirst);
  const asked = { msf, sheets: one ? num(one.sheets) : null, lineCount: lines.length };
  if (!(msf > 0)) return { ...asked, quotedBook: null, quotedCost: null, suppliers: [] };

  /** An order with no lines is one piece of `all`. */
  const partsOf = (counts: ReadonlyArray<number>, all: number) =>
    lines.length ? lines.map((l, i) => (num(counts[i]) * sheetSqft(l)) / 1000) : [all];
  const totalOf = (parts: ReadonlyArray<number>) => parts.reduce((a, b) => a + b, 0);

  /** The bill in one book at tier MSF `at`; null when it can't price a line. */
  const bill = (code: string, at: number, parts: ReadonlyArray<number>) => {
    const priced = parts.map((_, i) =>
      inBook(pricer, sizedSpec(spec, lines[i], shortFirst), code, at),
    );
    const r = priced[0];
    if (r === undefined || priced.some((p) => !p.ok)) return null;
    const board = totalOf(parts.map((msf, i) => msf * (priced[i]?.perMSFCAD ?? 0)));
    const setup = Math.max(...priced.map((p) => num(p.setupCharge)));
    return { r, cost: board + setup + insertChargeOf(r, board) };
  };

  /** Sheet counts that reach `min` MSF, never one short. */
  const countsFor = (min: number): ReadonlyArray<number> => {
    const counts = lines.map((l) =>
      Math.ceil((one ? (min * 1000) / sheetSqft(one) : num(l.sheets) * (min / msf)) - EPS),
    );
    // Floating-point slop must never leave the order a sheet short of the tier.
    for (let guard = 0; guard < 5 && totalOf(partsOf(counts, min)) < min - EPS; guard++) {
      counts[0] = num(counts[0]) + 1;
    }
    return counts;
  };

  const quoted = pricer.resolve(baseSpec, msf);
  const quotedBook = quoted.ok ? quoted.bookCode : null;
  const nowParts = partsOf(
    lines.map((l) => num(l.sheets)),
    msf,
  );
  const quotedBill = quotedBook ? bill(quotedBook, msf, nowParts) : null;
  // A board typed on the quote is in no book: its bill is its own price, with no set-up.
  const quotedCost = quotedBill
    ? quotedBill.cost
    : quoted.custom
      ? totalOf(nowParts) * quoted.perMSFCAD
      : null;

  const ranked = pricer.compare(baseSpec, msf);
  const cheapestCode = ranked.find((r) => r.ok)?.bookCode ?? null;

  const suppliers = ranked.map((r): BoardOrderSupplier => {
    const code = r.bookCode ?? "";
    const nowBill = r.ok && code ? bill(code, msf, nowParts) : null;
    const head = {
      bookCode: code,
      supplier: r.supplier,
      currency: r.currency,
      ok: nowBill !== null,
      reason: nowBill ? "" : r.reason || "No price.",
      quoted: code !== "" && code === quotedBook,
      cheapest: code !== "" && code === cheapestCode,
    };
    if (!nowBill) return { ...head, now: null, breaks: [] };
    const tiers = tiersOf(pricer, baseSpec, code).map((t) => t.tier);
    const at = tierIndexAt(tiers, msf);
    const breaks: Array<BoardBreak> = [];
    for (const t of tiers.slice(at + 1)) {
      const min = num(t.minMsf);
      if (!(min > msf + EPS)) continue;
      const counts = countsFor(min);
      const parts = partsOf(counts, min);
      const atMsf = totalOf(parts);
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
      now: {
        tier: tiers[at] ?? nowBill.r.tier ?? { key: "", label: "", minMsf: 0 },
        perMSF: nowBill.r.perMSF,
        perMSFCAD: nowBill.r.perMSFCAD,
        setupCharge: num(nowBill.r.setupCharge),
        cost: nowBill.cost,
        belowMin: !!nowBill.r.belowMin,
      },
      breaks,
    };
  });

  return { ...asked, quotedBook, quotedCost, suppliers };
};

/** What one option adds at one book. */
export interface BoardUpgradeCell {
  readonly bookCode: string;
  readonly ok: boolean;
  /** Over the plain board per MSF, surcharges included, in the book's currency and in CAD. */
  readonly perMSF: number;
  readonly perMSFCAD: number;
  readonly setupCharge: number;
  /** What the pricer says about it: "requires … — added", "… per 1000 lineal ft …". */
  readonly note: string;
  readonly reason: string;
}

export interface BoardUpgradeRow {
  /** 'liner:white', 'up:wra', 'up:nonskid:flaps', 'ex:<book code>:<adder id>'. */
  readonly key: string;
  readonly kind: "liner" | "upgrade" | "extra";
  readonly label: string;
  readonly on: boolean;
  /** The quote's board with it. A book's own extra also picks that book when on Auto. */
  readonly add: BoardSpec;
  /** In `books` order; null where the option is another book's own extra. */
  readonly cells: ReadonlyArray<BoardUpgradeCell | null>;
}

export interface BoardUpgradeBook {
  readonly bookCode: string;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  readonly ok: boolean;
  readonly reason: string;
  /** The plain board at the order's MSF, and the tier it lands in. */
  readonly perMSF: number;
  readonly perMSFCAD: number;
  readonly tierLabel: string;
}

export interface BoardUpgradeTable {
  /** Cheapest first for the plain board. */
  readonly books: ReadonlyArray<BoardUpgradeBook>;
  /** Options at least one book prices for this board, and any the quote has. */
  readonly rows: ReadonlyArray<BoardUpgradeRow>;
}

const storedSpec = (s: BoardSpec & { readonly extras?: ReadonlyArray<string> }): BoardSpec => {
  const { extras, ...rest } = s;
  return extras?.length ? { ...rest, extras: [...extras] } : rest;
};

/**
 * What each liner, upgrade and extra adds per MSF at each book. Each is priced on its own over the
 * plain board (the quote's wall, flute and grade, kraft, nothing else) as the pricer's price with
 * it less its price without: what the book really adds, and alike in every column whatever the
 * quote has ticked.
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
