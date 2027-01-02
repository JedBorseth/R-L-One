import {
  type BoardCombination,
  type BoardPaper,
  emptyBoardCombination,
  isMedium,
} from "../BoardCombination.ts";
import type { BoardSpec, LinerSide, PriceAdder, PriceGrade, Wall } from "../Quote.ts";

/**
 * Upgrades a supplier prices per liner (docs/quoting.md, "Liner upgrades"): "Kraft liner
 * 35K → 42K (per liner)" is $/MSF for each liner it is put on, so a board can have it on one
 * liner or on both. `BoardSpec.linerUpgrades` says which; an upgrade it doesn't name is one
 * liner with the side not said, which is all a quote could have before it was asked.
 *
 * What an upgrade fits is read from the book: the liners of the grade's combination that are
 * the one it replaces (35K-23M-35K has two), less the outside one when the board's outside
 * liner is white, and less those another upgrade is already on. Pure: no prices here.
 */

/** A wall's liners, outside first: the plies at 0, 2 (and 4) of its combination. */
export const wallLiners = (wall: Wall): ReadonlyArray<LinerSide> =>
  wall === "DW" ? ["outside", "centre", "inside"] : ["outside", "inside"];

/** "both liners", "inside liner", "outside and centre liners". */
export const linersText = (sides: ReadonlyArray<LinerSide>, wall: Wall): string =>
  sides.length === 1
    ? `${sides[0]} liner`
    : sides.length === wallLiners(wall).length
      ? wall === "DW"
        ? "all 3 liners"
        : "both liners"
      : `${sides.join(" and ")} liners`;

/**
 * Does the book price this adder for each liner it goes on? It says so in `per`, or only in the
 * label ("... (per liner)"), as the lists loaded before `per` could say it do.
 */
export const isPerLiner = (a: PriceAdder): boolean =>
  a.on === "extra" &&
  a.unit !== "1000lf" &&
  (a.per === "liner" || (a.per !== "medium" && /\bper liner\b/i.test(a.label)));

/** The label without its "(per liner)", to say which liners instead. */
export const linerUpgradeName = (label: string): string =>
  label.replace(/\s*[,(]?\s*\bper liner\b\s*\)?/i, "").trim() || label;

/** "Kraft liner 35K → 42K, both liners". */
export const linerUpgradeText = (a: PriceAdder, sides: ReadonlyArray<LinerSide>, wall: Wall) =>
  `${linerUpgradeName(a.label)}, ${linersText(sides, wall)}`;

/** The stored choice of liners, for the extras the board has; nothing to spread when none. */
export const linerUpgradesPart = (
  raw: unknown,
  extras: unknown,
): { readonly linerUpgrades?: Readonly<Record<string, ReadonlyArray<LinerSide>>> } => {
  if (typeof raw !== "object" || raw === null || !Array.isArray(extras)) return {};
  const out: Record<string, ReadonlyArray<LinerSide>> = {};
  for (const [id, stored] of Object.entries(raw)) {
    if (!extras.includes(id) || !Array.isArray(stored)) continue;
    const sides = wallLiners("DW").filter((s) => stored.includes(s));
    if (sides.length > 0) out[id] = sides;
  }
  return Object.keys(out).length > 0 ? { linerUpgrades: out } : {};
};

// ---------------------------------------------------------------------------------------
// What an upgrade fits

/** A ply as a book writes it: "35K", "*42W", "23". */
interface Token {
  readonly weight: number | null;
  readonly letter: string;
}
const tokenOf = (text: string | undefined): Token | null => {
  const m = /^\*?\s*(\d+(?:\.\d+)?)?\s*#?\s*([A-Za-z]*)$/.exec((text ?? "").trim());
  if (!m || (m[1] === undefined && m[2] === "")) return null;
  return {
    weight: m[1] === undefined ? null : Number(m[1]),
    letter: m[2]!.toUpperCase(),
  };
};

/** The same liner; a list that leaves the paper out of one of them means the weight. */
const sameLiner = (a: Token, b: Token) =>
  a.weight === b.weight && (a.letter === b.letter || a.letter === "" || b.letter === "");

/** What the upgrade turns into what: the book's `from` and `to`, else its label's "35K → 42K". */
export const linerMove = (
  a: PriceAdder,
): { readonly from: string | null; readonly to: string | null } => {
  const m = /(\d+\s*#?\s*[KW]?)\s*(?:→|[-–=]+>|\bto\b)\s*(\d+\s*#?\s*[KW]?)(?![A-Za-z0-9])/i.exec(
    a.label,
  );
  const said = (t: string | undefined) => t?.replace(/\s+/g, "") || null;
  return { from: a.from ?? said(m?.[1]), to: a.to ?? said(m?.[2]) };
};

/** A grade's plies from its combination, outside first; null when it doesn't list them all. */
const gradePlies = (g: PriceGrade): ReadonlyArray<string> | null => {
  const plies = String(g.combo ?? "")
    .replace(/^\*/, "")
    .split("-")
    .map((t) => t.trim());
  return plies.length === wallLiners(g.wall).length * 2 - 1 && plies.every(Boolean) ? plies : null;
};

/** The liners of a grade row this upgrade can go on, whatever else the board has. */
const linersFor = (
  a: PriceAdder,
  g: PriceGrade,
  s: Pick<BoardSpec, "liner">,
): ReadonlyArray<LinerSide> => {
  const from = tokenOf(linerMove(a).from ?? undefined);
  const plies = gradePlies(g);
  return wallLiners(g.wall).filter((side, i) => {
    // A white (or coated) outside liner is not one of the kraft liners to upgrade.
    if (side === "outside" && s.liner !== "kraft" && from?.letter !== "W") return false;
    if (!from || !plies) return true;
    const ply = tokenOf(plies[i * 2]);
    return ply !== null && sameLiner(ply, from);
  });
};

/** Where one per-liner upgrade goes on one grade row. */
export interface LinerUse {
  /** The liners it goes on; null when it is one of several and nothing says which. */
  readonly sides: ReadonlyArray<LinerSide> | null;
  /** How many liners it is priced on. */
  readonly count: number;
  /** The liners asked for; null when the side isn't said. */
  readonly asked: ReadonlyArray<LinerSide> | null;
  /** Asked for more liners than there are to upgrade (or, with no side said, none is left). */
  readonly short: boolean;
}

/**
 * The liners each upgrade goes on, for one grade row. A liner takes one upgrade: those that name
 * their liners get them first, in the order picked, then the rest take one of what is left. One
 * with no side said is priced once even when no liner is left, as it always was; it is `short`.
 */
export const assignLiners = (
  s: BoardSpec,
  g: PriceGrade,
  adders: ReadonlyArray<PriceAdder>,
): ReadonlyMap<PriceAdder, LinerUse> => {
  const taken = new Set<LinerSide>();
  const out = new Map<PriceAdder, LinerUse>();
  const left = (a: PriceAdder) => linersFor(a, g, s).filter((x) => !taken.has(x));
  for (const a of adders) {
    const asked = s.linerUpgrades?.[a.id];
    if (!asked) continue;
    const sides = left(a).filter((x) => asked.includes(x));
    for (const x of sides) taken.add(x);
    out.set(a, { sides, count: sides.length, asked, short: sides.length < asked.length });
  }
  /** Upgrades already on one of several liners, without saying which. */
  let unsaid = 0;
  for (const a of adders) {
    if (out.has(a)) continue;
    const free = left(a);
    const short = free.length - unsaid <= 0;
    const sides = !short && free.length === 1 ? free : null;
    if (sides) taken.add(sides[0]!);
    else if (!short) unsaid += 1;
    out.set(a, { sides, count: 1, asked: null, short });
  }
  return out;
};

// ---------------------------------------------------------------------------------------
// What the board is then made of

interface MakePly {
  readonly text: string;
  readonly weight: number | null;
  readonly paper: BoardPaper | null;
  /** Not the grade's own ply. */
  readonly changed: boolean;
}

/** A board's plies once its liner upgrades are on it, outside liner first; null = not known. */
export interface BoardMake {
  readonly wall: Wall;
  readonly plies: ReadonlyArray<MakePly | null>;
  /** What the plies can't say: an upgrade on one of several liners. */
  readonly notes: ReadonlyArray<string>;
}

const PAPERS: Readonly<Record<string, BoardPaper>> = { K: "kraft", W: "white" };

const plyOf = (text: string, changed: boolean): MakePly => {
  const t = tokenOf(text);
  return { text, weight: t?.weight ?? null, paper: PAPERS[t?.letter ?? ""] ?? null, changed };
};

/** The make-up of grade row `g` with `uses` on it, a white outside liner and a heavier medium. */
export const makeBoard = (
  g: PriceGrade,
  uses: ReadonlyMap<PriceAdder, LinerUse>,
  other: {
    /** The outside liner the board changes to, and its weight when the book says it. */
    readonly outside?: { readonly paper: "white" | "coated"; readonly weight: number | null };
    /** The medium an upgrade changes to. */
    readonly medium?: string;
  },
): BoardMake => {
  const own = gradePlies(g);
  const plies: Array<MakePly | null> = Array.from(
    { length: wallLiners(g.wall).length * 2 - 1 },
    (_, i) => (own ? plyOf(own[i]!, false) : null),
  );
  if (other.outside) {
    const { paper, weight } = other.outside;
    const word = paper === "white" ? "W" : " coated white";
    plies[0] = {
      text: weight === null ? (paper === "white" ? "white" : "coated white") : `${weight}${word}`,
      weight,
      paper,
      changed: true,
    };
  }
  if (other.medium !== undefined)
    for (let i = 1; i < plies.length; i += 2) plies[i] = plyOf(other.medium, true);
  const notes: Array<string> = [];
  for (const [a, use] of uses) {
    if (use.count === 0) continue;
    const { from, to } = linerMove(a);
    if (use.sides && to !== null) {
      const at = wallLiners(g.wall);
      for (const side of use.sides) plies[at.indexOf(side) * 2] = plyOf(to, true);
    } else
      notes.push(
        use.sides
          ? linerUpgradeText(a, use.sides, g.wall)
          : from !== null && to !== null
            ? `one ${from} liner upgraded to ${to}`
            : `${linerUpgradeName(a.label)}, one liner`,
      );
  }
  return { wall: g.wall, plies, notes };
};

/** "42K-23M-42K", or what is known of it: "42K outside liner; one 35K liner upgraded to 42K". */
export const boardMakeText = (make: BoardMake): string => {
  const known = make.plies.every((p) => p !== null)
    ? [make.plies.map((p) => p?.text).join("-")]
    : make.plies.flatMap((p, i) =>
        p === null
          ? []
          : [isMedium(i) ? `${p.text} medium` : `${p.text} ${wallLiners(make.wall)[i / 2]} liner`],
      );
  return [...known, ...make.notes].join("; ");
};

/**
 * The make-up as an item keeps it (`BoardCombination`), for the board order, the job sheet and
 * the item. The grade's own combination fills in what the book's list doesn't say, and keeps
 * its note.
 */
export const combinationOfMake = (
  make: BoardMake,
  flute: string | null,
  grade: BoardCombination | null = null,
): BoardCombination => {
  const wall = make.wall === "DW" ? "double" : "single";
  const base = grade?.wall === wall ? grade : null;
  const mediums = (make.plies.length - 1) / 2;
  const flutes = flute?.length === mediums ? flute.split("") : null;
  const plies = emptyBoardCombination(wall).plies.map((blank, i) => {
    const own = base?.plies[i] ?? blank;
    const ply = make.plies[i] ?? null;
    return {
      // A ply that changed is not the grade's: its own weight is no answer for the new one.
      weightLbs: ply?.weight ?? (ply?.changed ? null : own.weightLbs),
      paper: ply?.paper ?? own.paper,
      flute: isMedium(i) ? (flutes?.[(i - 1) / 2] ?? own.flute) : null,
    };
  });
  // A ply the rows can't hold ("26HP") is written out.
  const unread = make.plies.some(
    (p) => p !== null && p.paper === null && !["", "M"].includes(tokenOf(p.text)?.letter ?? "?"),
  );
  const note = [base?.note.trim() ?? "", unread ? boardMakeText(make) : make.notes.join("; ")]
    .filter(Boolean)
    .join("; ");
  return { wall, plies, note: note.slice(0, 500) };
};
