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

/**
 * The Board prices screen's editing model (a port of rl-erp's legacy/js/modules/pricebook.js):
 * a book is edited as a mutable draft and saved whole with a reason.
 */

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

export const toDraft = (b: PriceBook): DraftBook => ({
  code: b.code,
  name: b.name,
  supplierCode: b.supplierCode,
  currency: b.currency,
  effectiveDate: b.effectiveDate,
  active: b.active,
  body: JSON.parse(JSON.stringify(b.body)) as DraftBody,
});

/** Waiting prices as the editor edits them: the book with its next list and that list's date. */
export const waitingDraft = (b: PriceBook, waiting: ScheduledPriceBook): DraftBook => ({
  ...toDraft(b),
  currency: waiting.currency,
  effectiveDate: waiting.effectiveDate,
  body: JSON.parse(JSON.stringify(waiting.body)) as DraftBody,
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

/** A unique id with a prefix, e.g. "g_lx2k9a". */
export const newId = (prefix: string, taken: ReadonlyArray<string>) => {
  let i = 0;
  let id = `${prefix}_${Date.now().toString(36)}`;
  while (taken.includes(id)) id = `${prefix}_${Date.now().toString(36)}${++i}`;
  return id;
};

/** "$1,234.50", "US 12", "—" → number, null (blank = price on request) or NaN. */
export const parsePrice = (v: string | null | undefined): number | null => {
  if (v == null) return null;
  const s = String(v).trim().replace(/^US/i, "").trim();
  if (s === "" || s === "-" || s === "$" || s === "—") return null;
  return readNumber(s) ?? Number.NaN;
};

/** Up to 4 decimals (a supplier's sheet can carry 13); the exact value stays unless edited. */
export const fmt4 = (v: number | null | undefined) =>
  v == null ? "" : String(Math.round(v * 1e4) / 1e4);

/** An adder's outside-liner rule as typed: "26K", "26K (any liner)", "36-42", "<=35", "43+". */
export const ruleText = (a: PriceAdder | DraftAdder) => {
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
  if (/^any listed$/i.test(t)) {
    a.topMin = 0;
    return;
  }
  let m = t.match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/);
  if (m) {
    a.topMin = Number(m[1]);
    a.topMax = Number(m[2]);
    return;
  }
  m = t.match(/^(?:<=|≤|up to)\s*(\d+(?:\.\d+)?)$/i);
  if (m) {
    a.topMax = Number(m[1]);
    return;
  }
  m = t.match(/^(\d+(?:\.\d+)?)\s*\+$/);
  if (m) {
    a.topMin = Number(m[1]);
    return;
  }
  m = t.match(/^(\S+)(\s*\(any liner\))?$/i);
  a.from = m ? m[1]! : t;
  a.pos = m?.[2] ? "any" : "first";
};

/** "ECT 32", "32ECT", "ECT32 *" → "32ect": a label as the paste matches it. */
const normLabel = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/\*+/g, "")
    .replace(/\(.*?\)/g, "")
    .replace(/[\s·.:]+/g, "")
    .replace(/^ect(\d)/, "$1ect");

/** A grade key from a pasted label: "ECT 32" → "ECT32", "200 #" → "200#". */
export const guessKey = (label: string) => {
  const s = label.toUpperCase();
  let m = s.match(/ECT\s*(\d+)|(\d+)\s*ECT/);
  if (m) return `ECT${m[1] ?? m[2]}`;
  m = s.match(/(\d+)\s*#/);
  if (m) return `${m[1]}#`;
  return s.replace(/\s+/g, "") || "CUSTOM";
};

export interface PastedRow {
  readonly label: string;
  readonly extra: string;
  readonly prices: ReadonlyArray<number | null>;
  /** Index of the matched grade, or -1. */
  readonly gi: number;
  /** Looks like a grade, so it can be added as a new one. */
  readonly gradeLike: boolean;
}

export interface PastedGrid {
  readonly rows: ReadonlyArray<PastedRow>;
  readonly problems: ReadonlyArray<string>;
  /** Prices that can't be right: nothing is applied until they are fixed. */
  readonly refused: ReadonlyArray<string>;
  /** No labels: matched row by row. */
  readonly byPosition: boolean;
}

/**
 * Reads a block copied from Excel (tab-separated): leading text cells are the grade's name
 * (and combo), then one price per tier; text among the prices = price on request; anything
 * after the last number (codes) is ignored. Rows match grades by name, code or grade key,
 * the first unused one winning (a list can name a grade twice, SW and DW).
 */
export const parseGrid = (
  text: string,
  name: string,
  body: DraftBody | PriceBookBody,
): PastedGrid => {
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((r) => r.some((c) => c.trim() !== ""));
  const nT = body.tiers.length;
  const rows: Array<PastedRow> = [];
  const problems: Array<string> = [];
  const refused: Array<string> = [];
  const used = new Set<number>();
  const isText = (c: string) => Number.isNaN(parsePrice(c));
  lines.forEach((cells, ri) => {
    const vals = cells.map((c) => c.trim());
    let k = 0;
    while (
      k < vals.length &&
      (vals[k] === "" ? k === 0 && vals.length > 1 && isText(vals[1]!) : isText(vals[k]!))
    )
      k++;
    const lead = vals.slice(0, k).filter(Boolean);
    const rest = vals.slice(k);
    let last = -1;
    rest.forEach((c, i) => {
      const n = parsePrice(c);
      if (n != null && !Number.isNaN(n)) last = i;
    });
    if (last < 0) return; // header or section row
    let nums = rest.slice(0, last + 1).map((c) => {
      const n = parsePrice(c);
      return n == null || Number.isNaN(n) ? null : n;
    });
    const label = lead[0] ?? "";
    const extra = lead.slice(1).join(" ");
    rest.slice(0, nT).forEach((c, i) => {
      const n = parsePrice(c);
      const tier = body.tiers[i]?.label ?? `price ${i + 1}`;
      if (n !== null && n < 0) {
        refused.push(`${label || `Row ${ri + 1}`}, ${tier}: ${c} is below zero.`);
      } else if (Number.isNaN(n) && /^[$\d.,\s-]*\d[$\d.,\s-]*$/.test(c)) {
        refused.push(`${label || `Row ${ri + 1}`}, ${tier}: “${c}” can't be read as a price.`);
      }
    });
    if (nums.length > nT) {
      problems.push(
        `Row ${ri + 1} (“${label}”) has ${nums.length} prices but ${name} has ${nT} tiers — extra columns ignored.`,
      );
      nums = nums.slice(0, nT);
    }
    const nl = normLabel(label);
    const cand = body.grades
      .map((g, i) => ({ g, i }))
      .filter(
        ({ g }) =>
          nl &&
          (normLabel(g.label) === nl ||
            normLabel(g.code) === nl ||
            normLabel(gradeLabel(g.key)) === nl),
      );
    let pick: { i: number } | null = null;
    if (cand.length > 1 && extra)
      pick =
        cand.find(
          ({ g, i }) =>
            !used.has(i) &&
            normLabel(String(g.combo ?? "").replace(/^\*/, "")) ===
              normLabel(extra.replace(/^\*/, "")),
        ) ?? null;
    if (!pick) pick = cand.find(({ i }) => !used.has(i)) ?? null;
    if (pick) used.add(pick.i);
    rows.push({
      label,
      extra,
      prices: nums,
      gi: pick ? pick.i : -1,
      gradeLike: /ECT|\d+\s*#|^\d+\s*(B|C|D)/i.test(label),
    });
  });
  const byPosition =
    rows.length > 0 && rows.every((r) => !r.label) && rows.length === body.grades.length;
  return {
    rows: byPosition ? rows.map((r, i) => ({ ...r, gi: i })) : rows,
    problems,
    refused,
    byPosition,
  };
};

/** One price change the paste would make. */
export interface PriceChange {
  readonly grade: string;
  readonly wall: string;
  readonly tier: string;
  readonly from: number | null;
  readonly to: number | null;
  /** % change, when both are prices. */
  readonly pct: number | null;
}

export const pasteChanges = (grid: PastedGrid, body: DraftBody) => {
  const changes: Array<PriceChange> = [];
  let same = 0;
  for (const r of grid.rows) {
    if (r.gi < 0) continue;
    const g = body.grades[r.gi]!;
    body.tiers.forEach((t, j) => {
      const ov = g.prices[j] ?? null;
      const nv = j < r.prices.length ? (r.prices[j] ?? null) : null;
      if (ov === nv || (ov != null && nv != null && Math.abs(ov - nv) < 1e-9)) {
        same++;
        return;
      }
      changes.push({
        grade: g.label,
        wall: g.wall,
        tier: t.label,
        from: ov,
        to: nv,
        pct: ov != null && nv != null && ov ? ((nv - ov) / ov) * 100 : null,
      });
    });
  }
  return { changes, same, unmatched: grid.rows.filter((r) => r.gi < 0).length };
};

/** Applies a paste to the draft; returns how many prices changed and grades were added. */
export const applyPaste = (grid: PastedGrid, body: DraftBody, addNew: boolean) => {
  let changed = 0;
  let added = 0;
  for (const r of grid.rows) {
    if (r.gi >= 0) {
      const g = body.grades[r.gi]!;
      body.tiers.forEach((_t, j) => {
        const nv = j < r.prices.length ? (r.prices[j] ?? null) : null;
        if ((g.prices[j] ?? null) !== nv) {
          g.prices[j] = nv;
          changed++;
        }
      });
    } else if (addNew && r.label && r.gradeLike) {
      const dw = /dw|double/i.test(`${r.label} ${r.extra}`);
      body.grades.push({
        id: newId(
          `g${added}`,
          body.grades.map((g) => g.id),
        ),
        key: guessKey(r.label),
        label: r.label,
        wall: dw ? "DW" : "SW",
        liner: "kraft",
        flutes: null,
        ...(r.extra ? { combo: r.extra, top: r.extra.split("-")[0]! } : {}),
        mediums: dw ? 2 : 1,
        prices: body.tiers.map((_t, j) => (j < r.prices.length ? (r.prices[j] ?? null) : null)),
      });
      added++;
    }
  }
  return { changed, added };
};

/** The grid as tab-separated text, for Excel. */
export const gridText = (body: DraftBody | PriceBookBody) =>
  [
    ["Grade", ...body.tiers.map((t) => t.label)].join("\t"),
    ...body.grades.map((g) => [g.label, ...g.prices.map((v) => (v == null ? "" : v))].join("\t")),
  ].join("\n");

/** A comma/space/slash list: "b, c" → ["B", "C"]; empty → null. */
export const parseList = (v: string, upper = false): Array<string> | null => {
  const arr = v
    .split(/[,\s/]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return arr.length ? (upper ? arr.map((x) => x.toUpperCase()) : arr) : null;
};

/** "12 days ago", "today", "starts in 3 days", "no date". */
export const ageText = (iso: string, today: string) => {
  const d = boardAgeDays(iso, today);
  if (d == null) return "no date";
  if (d < 0) return `starts in ${-d} day${d === -1 ? "" : "s"}`;
  if (d === 0) return "today";
  return `${d} day${d === 1 ? "" : "s"} ago`;
};
