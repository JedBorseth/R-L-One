import type {
  IsoDate,
  PriceAdder,
  PriceBook,
  PriceBookBody,
  PriceGrade,
  ScheduledPriceBook,
  UpsertPriceBookInput,
} from "@rl-one/domain";
import { boardAgeDays, gradeLabel } from "@rl-one/domain/quoting";
import { readNumber } from "@/lib/format";
import type { PriceTwin } from "@/lib/price-twin";

/** A book is edited as a mutable draft and saved whole. */

type DeepMutable<T> = T extends string
  ? T
  : T extends ReadonlyArray<infer U>
    ? Array<DeepMutable<U>>
    : T extends object
      ? { -readonly [K in keyof T]: DeepMutable<T[K]> }
      : T;

export type DraftBody = DeepMutable<PriceBookBody>;
export type DraftGrade = DeepMutable<PriceGrade>;
export type DraftAdder = DeepMutable<PriceAdder>;

export interface DraftBook {
  code: string;
  name: string;
  supplierCode: string | null;
  currency: "CAD" | "USD";
  effectiveDate: string;
  active: boolean;
  body: DraftBody;
}

export const copyBody = (body: PriceBookBody | DraftBody): DraftBody =>
  JSON.parse(JSON.stringify(body));

export type EditBody = (fn: (body: DraftBody) => void) => void;

export interface TableProps {
  readonly body: DraftBody;
  readonly currency: string;
  /** The Canadian box beside each US$ price; null in a Canadian book. */
  readonly twin: PriceTwin | null;
  readonly edit: EditBody;
}

type RowList = "tiers" | "surcharges" | "setup" | "sizeAdders" | "adders";
type Unsettable<T> = { readonly [K in keyof T]?: T[K] | undefined };

export const rowsIn = <L extends RowList>(edit: EditBody, list: L) => ({
  add: (row: DraftBody[L][number]) => edit((b) => void (b[list] as Array<typeof row>).push(row)),
  /** Changes a row's fields; one given as undefined is taken off it. */
  set: (i: number, patch: Unsettable<DraftBody[L][number]>) =>
    edit((b) => {
      const row: Record<string, unknown> = Object.assign(b[list][i]!, patch);
      for (const key of Object.keys(patch)) if (row[key] === undefined) delete row[key];
    }),
  drop: (i: number) => edit((b) => void b[list].splice(i, 1)),
});

export const toDraft = (b: PriceBook): DraftBook => ({
  code: b.code,
  name: b.name,
  supplierCode: b.supplierCode,
  currency: b.currency,
  effectiveDate: b.effectiveDate,
  active: b.active,
  body: copyBody(b.body),
});

export const waitingDraft = (b: PriceBook, waiting: ScheduledPriceBook): DraftBook => ({
  ...toDraft(b),
  currency: waiting.currency,
  effectiveDate: waiting.effectiveDate,
  body: copyBody(waiting.body),
});

export const toUpsert = (
  d: DraftBook,
  reason: string,
  seenUpdatedAt?: Date,
  scheduledId?: number,
): UpsertPriceBookInput => ({
  code: d.code,
  name: d.name.trim(),
  supplierCode: d.supplierCode,
  currency: d.currency,
  ...(/^\d{4}-\d{2}-\d{2}$/.test(d.effectiveDate)
    ? { effectiveDate: d.effectiveDate as IsoDate }
    : {}),
  active: d.active,
  body: d.body,
  reason,
  ...(seenUpdatedAt ? { seenUpdatedAt } : {}),
  ...(scheduledId === undefined ? {} : { scheduledId }),
});

export const emptyBody = (): DraftBody => ({
  tiers: [{ key: "t1", label: "All orders", minMsf: 0 }],
  grades: [],
  adders: [],
  surcharges: [],
  sizeAdders: [],
  setup: [],
});

export const newId = (
  prefix: string,
  rows: ReadonlyArray<{ readonly id: string } | DraftBody["tiers"][number]>,
) => {
  const taken = rows.map((r) => ("id" in r ? r.id : r.key));
  let i = 0;
  let id = `${prefix}_${Date.now().toString(36)}`;
  while (taken.includes(id)) id = `${prefix}_${Date.now().toString(36)}${++i}`;
  return id;
};

/** "$1,234.50", "US 12", "—" → number, null (blank = price on request) or NaN. */
export const parsePrice = (v: string | null | undefined): number | null => {
  if (v == null) return null;
  const s = v.trim().replace(/^US/i, "").trim();
  if (s === "" || s === "-" || s === "$" || s === "—") return null;
  return readNumber(s) ?? Number.NaN;
};

/** Up to 4 decimals (a supplier's sheet can carry 13); the exact value stays unless edited. */
export const fmt4 = (v: number | null | undefined) =>
  v == null ? "" : String(Math.round(v * 1e4) / 1e4);

/** An adder's outside-liner rule as typed: "26K", "26K (any liner)", "36-42", "<=35", "43+". */
export const ruleText = (a: DraftAdder) => {
  if (a.from) return a.from + (a.pos === "any" ? " (any liner)" : "");
  const lo = a.topMin;
  const hi = a.topMax;
  if (lo != null && hi != null) return `${lo}-${hi}`;
  if (hi != null) return `<=${hi}`;
  if (lo != null && lo > 0) return `${lo}+`;
  if (lo != null) return "any listed";
  return "";
};

export const applyRule = (a: DraftAdder, txt: string) => {
  delete a.from;
  delete a.pos;
  delete a.topMin;
  delete a.topMax;
  const t = txt.trim();
  if (!t) return;
  const between = t.match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/);
  const atMost = t.match(/^(?:<=|≤|up to)\s*(\d+(?:\.\d+)?)$/i);
  const atLeast = /^any listed$/i.test(t) ? [t, 0] : t.match(/^(\d+(?:\.\d+)?)\s*\+$/);
  if (between) {
    a.topMin = Number(between[1]);
    a.topMax = Number(between[2]);
  } else if (atMost) a.topMax = Number(atMost[1]);
  else if (atLeast) a.topMin = Number(atLeast[1]);
  else {
    const liner = t.match(/^(\S+)(\s*\(any liner\))?$/i);
    a.from = liner?.[1] ?? t;
    a.pos = liner?.[2] ? "any" : "first";
  }
};

/** "ECT 32", "32ECT", "ECT32 *" → "32ect": a label as the paste matches it. */
const normLabel = (s: string | undefined) =>
  (s ?? "")
    .toLowerCase()
    .replace(/\*+/g, "")
    .replace(/\(.*?\)/g, "")
    .replace(/[\s·.:]+/g, "")
    .replace(/^ect(\d)/, "$1ect");

/** A grade key from a pasted label: "ECT 32" → "ECT32", "200 #" → "200#". */
const guessKey = (label: string) => {
  const s = label.toUpperCase();
  const ect = s.match(/ECT\s*(\d+)|(\d+)\s*ECT/);
  if (ect) return `ECT${ect[1] ?? ect[2]}`;
  const test = s.match(/(\d+)\s*#/);
  return test ? `${test[1]}#` : s.replace(/\s+/g, "");
};

interface PastedRow {
  readonly label: string;
  readonly extra: string;
  readonly prices: ReadonlyArray<number | null>;
  /** Index of the matched grade, or -1. */
  readonly gi: number;
  readonly gradeLike: boolean;
}

interface PastedGrid {
  readonly rows: ReadonlyArray<PastedRow>;
  readonly problems: ReadonlyArray<string>;
  /** Prices that can't be right: nothing is applied until they are fixed. */
  readonly refused: ReadonlyArray<string>;
  /** No labels: matched row by row. */
  readonly byPosition: boolean;
}

/**
 * A block copied from Excel: text cells name the grade, then one price per tier (text there is
 * price on request), and what follows is ignored. Rows match by name, code or grade key, the first
 * unused one winning: a list can name a grade twice (SW and DW).
 */
export const parseGrid = (
  text: string,
  name: string,
  body: DraftBody | PriceBookBody,
): PastedGrid => {
  const { tiers, grades } = body;
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.split("\t").map((c) => c.trim()))
    .filter((cells) => cells.some((c) => c !== ""));
  const rows: Array<PastedRow> = [];
  const problems: Array<string> = [];
  const refused: Array<string> = [];
  const used = new Set<number>();
  const isText = (c: string | undefined) => Number.isNaN(parsePrice(c));
  lines.forEach((cells, ri) => {
    let k = 0;
    while (cells[k] === "" ? k === 0 && isText(cells[1]) : isText(cells[k])) k++;
    const [label = "", ...more] = cells.slice(0, k).filter(Boolean);
    const extra = more.join(" ");
    const rest = cells.slice(k);
    const read = rest.map((c) => parsePrice(c));
    const last = read.findLastIndex((n) => n !== null && !Number.isNaN(n));
    if (last < 0) return; // header or section row
    tiers.forEach((tier, i) => {
      const n = read[i] ?? null;
      const where = `${label || `Row ${ri + 1}`}, ${tier.label}`;
      if (n !== null && n < 0) refused.push(`${where}: ${rest[i]} is below zero.`);
      else if (Number.isNaN(n) && /^[$\d.,\s-]*\d[$\d.,\s-]*$/.test(rest[i]!)) {
        refused.push(`${where}: “${rest[i]}” can't be read as a price.`);
      }
    });
    if (last >= tiers.length) {
      problems.push(
        `Row ${ri + 1} (“${label}”) has ${last + 1} prices but ${name} has ${tiers.length} tiers — extra columns ignored.`,
      );
    }
    const wanted = normLabel(label);
    const named = grades
      .map((g, i) => ({ g, i }))
      .filter(
        ({ g }) =>
          wanted !== "" &&
          [g.label, g.code, gradeLabel(g.key)].some((name) => normLabel(name) === wanted),
      );
    const free = named.filter(({ i }) => !used.has(i));
    const combo =
      named.length > 1 && extra
        ? free.find(({ g }) => normLabel(g.combo) === normLabel(extra))
        : undefined;
    const gi = (combo ?? free[0])?.i ?? -1;
    used.add(gi);
    rows.push({
      label,
      extra,
      prices: read
        .slice(0, Math.min(last + 1, tiers.length))
        .map((n) => (Number.isNaN(n) ? null : n)),
      gi,
      gradeLike: /ECT|\d+\s*#|^\d+\s*(B|C|D)/i.test(label),
    });
  });
  const byPosition =
    rows.length > 0 && rows.every((r) => !r.label) && rows.length === grades.length;
  return {
    rows: byPosition ? rows.map((r, i) => ({ ...r, gi: i })) : rows,
    problems,
    refused,
    byPosition,
  };
};

/** The price changes the paste would make (`pct` when both are prices), and how many stay. */
export const pasteChanges = (grid: PastedGrid, body: DraftBody) => {
  const all = grid.rows.flatMap((r) => {
    const g = body.grades[r.gi];
    if (!g) return [];
    return body.tiers.map((t, j) => ({
      grade: g.label,
      wall: g.wall,
      tier: t.label,
      from: g.prices[j] ?? null,
      to: r.prices[j] ?? null,
    }));
  });
  const changes = all
    .filter(({ from, to }) =>
      from === null || to === null ? from !== to : Math.abs(from - to) >= 1e-9,
    )
    .map((c) => ({
      ...c,
      pct: c.from && c.to !== null ? ((c.to - c.from) / c.from) * 100 : null,
    }));
  return {
    changes,
    same: all.length - changes.length,
    unmatched: grid.rows.filter((r) => r.gi < 0).length,
  };
};

/** Returns how many prices changed and grades were added. */
export const applyPaste = (grid: PastedGrid, body: DraftBody, addNew: boolean) => {
  let changed = 0;
  let added = 0;
  for (const r of grid.rows) {
    if (r.gi >= 0) {
      const g = body.grades[r.gi]!;
      body.tiers.forEach((_t, j) => {
        const nv = r.prices[j] ?? null;
        if ((g.prices[j] ?? null) !== nv) {
          g.prices[j] = nv;
          changed++;
        }
      });
    } else if (addNew && r.label && r.gradeLike) {
      const dw = /dw|double/i.test(`${r.label} ${r.extra}`);
      body.grades.push({
        id: newId(`g${added}`, body.grades),
        key: guessKey(r.label),
        label: r.label,
        wall: dw ? "DW" : "SW",
        liner: "kraft",
        flutes: null,
        ...(r.extra ? { combo: r.extra, top: r.extra.split("-")[0]! } : {}),
        mediums: dw ? 2 : 1,
        prices: body.tiers.map((_t, j) => r.prices[j] ?? null),
      });
      added++;
    }
  }
  return { changed, added };
};

export const gridText = (body: DraftBody) =>
  [
    ["Grade", ...body.tiers.map((t) => t.label)].join("\t"),
    ...body.grades.map((g) => [g.label, ...g.prices.map((v) => (v == null ? "" : v))].join("\t")),
  ].join("\n");

/** A comma/space/slash list: "b, c" → ["B", "C"]; empty → null. */
export const parseList = (v: string, upper = false): Array<string> | null => {
  const list = (upper ? v.toUpperCase() : v).split(/[,\s/]+/).filter(Boolean);
  return list.length ? list : null;
};

/** "12 days ago", "today", "starts in 3 days", "no date". */
export const ageText = (iso: string, today: string) => {
  const d = boardAgeDays(iso, today);
  if (d == null) return "no date";
  if (d < 0) return `starts in ${-d} day${d === -1 ? "" : "s"}`;
  if (d === 0) return "today";
  return `${d} day${d === 1 ? "" : "s"} ago`;
};
