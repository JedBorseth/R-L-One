import {
  breakGp,
  clone,
  columnLabel,
  gpByColIfAny,
  intText,
  marginOf,
  mergeRates,
  normalizeColumns,
  num,
  numOr,
  r2,
  roundUnitPrice,
} from "../common.ts";
import { outsideWorkPart } from "../price-extras.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecRouteDraft,
} from "../types.ts";
import { div, gpFraction, isRecord, recordOf, wholeQuantities } from "./shared.ts";

/**
 * Kitted (rl-erp `legacy/js/templates/laminate.js`, type 'kitting', CONTRACT-10 round 19), and
 * what goes in the kit, which rl-erp left out: each item or bought-in part at how many a kit takes
 * × what one costs at the quantity the kits need. Any number of labour lines (task, people, $/hr each, set-up
 * minutes), each by kits per hour (crew), labour minutes per kit, or fixed hours per person;
 * other costs per kit or per job; price = cost ÷ (1 − margin). Quantity columns only.
 *
 * One labour line for q kits (person-hours × $/hr each):
 *   set-up   = set-up min ÷ 60 × people            (the whole crew sets up)
 *   kits/hr  = q ÷ kits per hour × people
 *   min/kit  = q × minutes per kit ÷ 60            (labour minutes; people only shorten the time)
 *   hours    = hours × people                      (per person, whatever the quantity)
 * The selling price per kit is rounded like every quote's unit price (3 dp).
 */

type KittingBasis = "perHr" | "minPer" | "hours";

export interface KittingLine {
  /** Stable id: the bottom-table row is `l_<id>`. */
  readonly id: string;
  readonly task: string;
  readonly people: number;
  /** CAD per hour, each person. */
  readonly rate: number;
  /** The rate table's $/hr when the line was added: a `rate` that differs was typed. */
  readonly setupRate?: number;
  readonly basis: KittingBasis;
  /** Kits per hour, the whole crew (basis perHr). */
  readonly speed: number;
  /** Labour minutes per kit (basis minPer). */
  readonly minPer: number;
  /** Hours per person (basis hours). */
  readonly hours: number;
  readonly setupMin: number;
}

export interface KittingCost {
  readonly id: string;
  readonly desc: string;
  /** CAD. */
  readonly amount: number;
  readonly per: "kit" | "job";
}

/** An item made here or a part bought in, and how many of it go in one kit. */
export interface KittingPart {
  readonly id: string;
  readonly kind: "item" | "part" | "quote";
  /** The item's number; "" until one is picked, and for a bought-in part. */
  readonly itemNo: string;
  /** The bought-in part; 0 until one is picked, and for an item. */
  readonly partId: number;
  /** The quote it is priced on, for a part that is no item yet; left out for the others. */
  readonly quoteNo?: number;
  /** What it is, for the costing rows and the customer's requirements. */
  readonly name: string;
  readonly per: number;
  /** What one costs, typed; null takes `costs`. */
  readonly cost: number | null;
  /** What one costs when so many kits are made, typed for each; takes the place of `cost`. */
  readonly costAt?: ReadonlyArray<{ readonly kits: number; readonly cost: number }>;
  /** What one costs at each quantity, as RL One had it when the part was picked. */
  readonly costs: ReadonlyArray<{ readonly qty: number; readonly cost: number }>;
}

export interface KittingInputs extends BaseInputs {
  /** What goes in the kit. */
  readonly desc: string;
  /** Left out on a quote from before a kit had parts: its price stays the labour alone. */
  readonly parts?: ReadonlyArray<KittingPart>;
  readonly lines: ReadonlyArray<KittingLine>;
  readonly costs: ReadonlyArray<KittingCost>;
  /** Sq ft of board in one kit, so breaks can be by MSF; left out when it is not said. */
  readonly boardSqft?: number;
  readonly marginPct: number;
}

export interface KittingRates {
  /** New labour lines start at this $/hr each. */
  readonly ratePerPerson: number;
  readonly marginPct: number;
  /** Quantities a new quote starts with. */
  readonly columns: ReadonlyArray<number>;
  /** RL One addition: the machine (work centre) a won quote's kitting steps land on. */
  readonly machineCode: string | null;
}

/** PLACEHOLDER rates (made-up round numbers) until the owner enters the real ones. */
export const KITTING_DEFAULT_RATES: KittingRates = {
  ratePerPerson: 30,
  marginPct: 30,
  columns: [500, 1000, 2500, 5000],
  machineCode: null,
};

export const KITTING_BASES: ReadonlyArray<{
  readonly value: KittingBasis;
  readonly label: string;
}> = [
  { value: "perHr", label: "Kits / hr" },
  { value: "minPer", label: "Min / kit" },
  { value: "hours", label: "Fixed hours" },
];

/** The next free id with a prefix ("k1", "k2" ...), deterministic. */
const nextKittingId = (prefix: string, taken: ReadonlyArray<{ readonly id: string }>) => {
  const used = new Set(taken.map((x) => x.id));
  let i = taken.length + 1;
  while (used.has(`${prefix}${i}`)) i += 1;
  return `${prefix}${i}`;
};

export const newKittingLine = (
  rates: KittingRates,
  taken: ReadonlyArray<{ readonly id: string }>,
): KittingLine => ({
  id: nextKittingId("k", taken),
  task: "Assemble kits",
  people: 2,
  rate: rates.ratePerPerson,
  setupRate: rates.ratePerPerson,
  basis: "perHr",
  speed: 60,
  minPer: 2,
  hours: 1,
  setupMin: 15,
});

export const newKittingCost = (taken: ReadonlyArray<{ readonly id: string }>): KittingCost => ({
  id: nextKittingId("x", taken),
  desc: "",
  amount: 0,
  per: "kit",
});

export const newKittingPart = (
  kind: KittingPart["kind"],
  taken: ReadonlyArray<{ readonly id: string }>,
): KittingPart => ({
  id: nextKittingId("p", taken),
  kind,
  itemNo: "",
  partId: 0,
  name: "",
  per: 1,
  cost: null,
  costs: [],
});

/** Whether a row names something yet; one that doesn't costs nothing and is not converted. */
export const isPickedPart = (p: KittingPart) =>
  p.kind === "item"
    ? p.itemNo.trim() !== ""
    : p.kind === "quote"
      ? num(p.quoteNo) > 0
      : p.partId > 0;

const partName = (p: KittingPart) =>
  p.kind === "quote"
    ? p.name || "Quoted part"
    : p.kind === "item"
      ? [p.itemNo.trim(), p.name].filter((s) => s !== "").join(" · ")
      : p.name || "Bought-in part";

/**
 * What one of a part costs when `kits` are made: the cost typed (for that many kits, when each
 * quantity has its own), else the item's or the part's quote's at the quantity they need, which
 * is its break at or below that (a smaller run than any takes the smallest break). Null when
 * nothing says.
 */
export const kittingPartCost = (p: KittingPart, kits: number): number | null => {
  if (p.costAt !== undefined) return atOrBelow(p.costAt, (c) => c.kits, kits)?.cost ?? null;
  if (p.cost !== null) return p.cost;
  return atOrBelow(p.costs, (c) => c.qty, kits * p.per)?.cost ?? null;
};

/** The entry at the largest quantity that is not over `quantity`, else the smallest one. */
const atOrBelow = <T>(
  list: ReadonlyArray<T>,
  of: (x: T) => number,
  quantity: number,
): T | undefined => {
  const sorted = [...list].sort((a, b) => of(a) - of(b));
  return sorted.filter((x) => of(x) <= quantity).at(-1) ?? sorted[0];
};

/** The part costs a kit's quantities can't be trusted at, for the warnings. */
const costDoubts = (parts: ReadonlyArray<KittingPart>, quantities: ReadonlyArray<number>) =>
  parts.flatMap((p) => {
    if (p.costAt !== undefined) return [];
    if (p.cost !== null) {
      if (quantities.length < 2 || !(p.cost > 0)) return [];
      const own = quantities.map(
        (q) => `$${unitText(kittingPartCost({ ...p, cost: null }, q) ?? 0)} at ${intText(q)}`,
      );
      const instead = `, where its own costing is ${own.join(", ")}. Clear it to use those`;
      return [
        `${partName(p)}: the $${unitText(p.cost)} typed is used at every quantity${p.costs.length > 1 ? instead : ""}.`,
      ];
    }
    // A bought-in part's one cost is at 1, so nothing is under it.
    const least = Math.min(...p.costs.map((c) => c.qty));
    const short = quantities.filter((q) => q * p.per < least);
    return p.costs.length > 0 && short.length > 0
      ? [
          `${partName(p)} is costed from ${intText(least)} up, so ${short.map(intText).join(", ")} kits take that cost, which is too low for a smaller run.`,
        ]
      : [];
  });

const unitText = (v: number) => roundUnitPrice(v).toFixed(3);

/** One labour line for q kits: cost, person-hours and elapsed hours. */
export const kittingLineCost = (l: KittingLine, q: number) => {
  const ppl = Math.max(0, l.people);
  const setupH = l.setupMin / 60;
  let runPH: number;
  if (l.basis === "minPer") runPH = (q * l.minPer) / 60;
  else if (l.basis === "hours") runPH = l.hours * ppl;
  else runPH = div(q, l.speed) * ppl;
  const ph = setupH * ppl + runPH;
  return { cost: ph * l.rate, ph, elapsed: setupH + (ppl > 0 ? runPH / ppl : 0) };
};

const money = (v: number) => `$${v.toFixed(2)}`;
const str = (v: unknown, d = "") =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : d;

/** One row of the kit's cost: a part, a labour line or another cost. */
interface KitRow {
  readonly key: string;
  readonly label: string;
  readonly section: string;
  /** What it costs for `q` kits, by the kit and in all. */
  readonly at: (q: number) => { readonly perKit: number; readonly all: number };
}

const kitRows = (I: KittingInputs, parts: ReadonlyArray<KittingPart>): ReadonlyArray<KitRow> => [
  ...parts.map((p) => ({
    key: `p_${p.id}`,
    label: `${partName(p)} × ${p.per}`,
    section: "What goes in the kit",
    at: (q: number) => {
      const perKit = (kittingPartCost(p, q) ?? 0) * p.per;
      return { perKit, all: perKit * q };
    },
  })),
  ...I.lines.map((l) => ({
    key: `l_${l.id}`,
    label: `${l.task || "Labour"} (${l.people} × ${money(l.rate)}/hr)`,
    section: "Labour",
    at: (q: number) => {
      const { cost } = kittingLineCost(l, q);
      return { perKit: cost / q, all: cost };
    },
  })),
  ...I.costs.map((c) => ({
    key: `x_${c.id}`,
    label: `${c.desc || "Other cost"}${c.per === "job" ? " (per job)" : ""}`,
    section: "Other costs",
    at: (q: number) => {
      const all = c.per === "job" ? c.amount : c.amount * q;
      return { perKit: all / q, all };
    },
  })),
];

const calc = (I: KittingInputs): CalcResult => {
  const quantities = wholeQuantities(I.columns.values);
  const parts = (I.parts ?? []).filter(isPickedPart);
  const warnings: Array<string> = [];
  if (I.parts !== undefined && parts.length === 0) {
    warnings.push(
      "Nothing is in the kit yet, so the price is the labour alone. Add the items and bought-in parts, unless the customer supplies them all.",
    );
  }
  warnings.push(...costDoubts(parts, quantities));
  if (!I.lines.length && !I.costs.length && !I.priceExtras?.length && !I.rateExtras?.length)
    warnings.push("Add a labour line to price the kitting.");
  for (const l of I.lines) {
    if (l.basis === "perHr" && !(l.speed > 0)) {
      warnings.push(`${l.task || "A labour line"}: enter kits per hour.`);
    }
  }
  const noCost = parts.filter((p) => kittingPartCost(p, 1) === null).map(partName);
  const kit = kitRows(I, parts);
  const columns = quantities.map((q): CalcColumn => {
    const costs = kit.map((row) => ({ key: row.key, ...row.at(q) }));
    const pc = costs.reduce((a, c) => a + c.all, 0) / q;
    const labourHrs = I.lines.reduce((a, l) => a + kittingLineCost(l, q).ph, 0);
    const margin = gpFraction(breakGp(I.gpByCol, `q${q}`, I.marginPct));
    const price = roundUnitPrice(pc / (1 - margin));
    const total = r2(price * q);
    return {
      key: `q${q}`,
      label: columnLabel("qty", q),
      qty: q,
      sqft: null,
      msf: null,
      costPerPc: pc,
      pricePerPc: price,
      total,
      marginPct: marginOf(price, pc),
      gpPct: margin * 100,
      labourHrs,
      values: {
        ...Object.fromEntries(costs.map((c) => [c.key, c.perKit])),
        costShown: pc,
        marginShown: margin * 100,
        sell: price,
        orderTotal: total,
        labourHrs,
      },
      orderSheets: [],
      ...(noCost.length > 0 ? { unpriced: `no cost for ${noCost.join(", ")}` } : {}),
    };
  });
  const rows: ReadonlyArray<CalcRow> = [
    ...kit.map(
      ({ key, label, section }, i): CalcRow => ({
        key,
        label,
        fmt: "money4",
        ...(kit[i - 1]?.section === section ? {} : { section }),
      }),
    ),
    { key: "costShown", label: "Total cost / kit", fmt: "money4", strong: true, section: "Price" },
    { key: "marginShown", label: "Margin", fmt: "pct" },
    { key: "sell", label: "Selling price / kit", fmt: "money4", strong: true },
    { key: "orderTotal", label: "Total $", fmt: "money" },
    { key: "labourHrs", label: "Labour hrs", fmt: "num", hint: "Person-hours" },
  ];
  const paceOf = (l: KittingLine) =>
    l.basis === "minPer"
      ? `${l.minPer} min per kit`
      : l.basis === "hours"
        ? `${l.hours} h fixed`
        : `${intText(l.speed)} kits/hr`;
  const summary = [
    ...(I.desc ? [{ label: "Kit", value: I.desc }] : []),
    ...parts.map((p) => ({ label: `${p.per} per kit`, value: partName(p) })),
    ...I.lines.map((l) => ({
      label: l.task || "Labour",
      value: `${l.people} people × ${money(l.rate)}/hr · ${paceOf(l)}${l.setupMin ? ` · set-up ${l.setupMin} min` : ""}`,
    })),
  ];
  return { columns, rows, summary, warnings, nearBreaks: [], oneTime: [], alternatives: [] };
};

const describe = (I: KittingInputs): QuoteDescription => ({
  title: I.desc ? `Kitting: ${I.desc}` : "Kitting",
  dims: null,
  dimsAre: null,
  // Kits with parts say what is in one, whether or not anybody wrote it out again.
  lines: [
    I.desc
      ? `Kitting: ${I.desc}`
      : (I.parts ?? []).some(isPickedPart)
        ? "Kit, packed"
        : "Kitting (labour)",
    ...(I.parts ?? [])
      .filter((p) => isPickedPart(p) && p.per > 0)
      .map((p) => `${p.per} × ${p.name || partName(p)}`),
    ...I.lines.map((l) => l.task).filter(Boolean),
  ],
  boardLabel: null,
});

const toSpec = (I: KittingInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const { machineCode } = kittingRates(ctx);
  const q = num(column.qty);
  const route = I.lines.map((l): SpecRouteDraft => {
    const runHours = Math.max(1e-9, kittingLineCost(l, q).elapsed - l.setupMin / 60);
    return {
      machineKey: "assembly",
      label: `${l.task || "Kitting"} — ${l.people} people`,
      ...(l.task.trim() ? { words: l.task.trim() } : {}),
      setupMinutes: l.setupMin,
      runPerHour: l.basis === "perHr" ? l.speed : Math.round((q / runHours) * 100) / 100,
      basis: "pieces",
      operators: Math.max(1, l.people),
      machineCode,
    };
  });
  return {
    style: "Kit",
    description: describe(I).title,
    lengthIn: 0,
    widthIn: 0,
    depthIn: 0,
    blankWidthIn: 0,
    blankLengthIn: 0,
    numberUp: 1,
    dieCut: false,
    printed: false,
    colours: 0,
    board: null,
    boardLabel: null,
    joint: "none",
    closure: "none",
    route,
    sheets: [],
    jobNotes: [
      `Kitting${I.desc ? `: ${I.desc}` : ""}`,
      `${intText(q)} kits`,
      ...(I.parts ?? []).filter(isPickedPart).map((p) => `· ${p.per} × ${partName(p)}`),
      ...I.lines.map((l) => `· ${l.task || "Labour"}, ${l.people} people`),
      ...I.costs.filter((c) => c.desc).map((c) => `· ${c.desc}`),
    ],
    ...outsideWorkPart(I.costs),
  };
};

export const kittingRates = (ctx: QuotingContext): KittingRates =>
  mergeRates(KITTING_DEFAULT_RATES, ctx.savedRates("kitting"));

const defaults = (ctx: QuotingContext): KittingInputs => {
  const R = kittingRates(ctx);
  return {
    columns: { mode: "qty", values: [...R.columns] },
    desc: "",
    parts: [],
    lines: [newKittingLine(R, [])],
    costs: [],
    marginPct: R.marginPct,
  };
};

/** Every line's $/hr brought up to the rate table's, but for those typed (`copied-rates.ts`). */
const atTodaysRates = (I: KittingInputs, ctx: QuotingContext): KittingInputs => {
  const today = kittingRates(ctx).ratePerPerson;
  return {
    ...I,
    lines: I.lines.map((l) => ({
      ...l,
      rate: l.setupRate !== undefined && l.rate !== l.setupRate ? l.rate : today,
      setupRate: today,
    })),
  };
};

/** A stored list's records; one with no id, or an id an earlier one has, is given the next. */
const readList = <T>(
  raw: unknown,
  prefix: string,
  read: (o: Readonly<Record<string, unknown>>) => T,
): ReadonlyArray<T & { readonly id: string }> => {
  const list: Array<T & { readonly id: string }> = [];
  for (const o of (Array.isArray(raw) ? raw : []).map(recordOf)) {
    const id = str(o.id);
    const taken = id === "" || list.some((x) => x.id === id);
    list.push({ id: taken ? nextKittingId(prefix, list) : id, ...read(o) });
  }
  return list;
};

const readLine = (o: Readonly<Record<string, unknown>>, rate: number) => ({
  task: str(o.task),
  people: num(o.people),
  rate: numOr(o.rate, rate),
  ...(typeof o.setupRate === "number" && Number.isFinite(o.setupRate)
    ? { setupRate: o.setupRate }
    : {}),
  basis: KITTING_BASES.find((b) => b.value === o.basis)?.value ?? "perHr",
  speed: num(o.speed),
  minPer: num(o.minPer),
  hours: num(o.hours),
  setupMin: num(o.setupMin),
});

/** What one costs at each quantity, whose field is `key`; rows that don't say both are dropped. */
const readCosts = <K extends string>(raw: unknown, key: K) =>
  (Array.isArray(raw) ? raw : [])
    .map(recordOf)
    .filter((c) => num(c[key]) > 0 && typeof c.cost === "number" && c.cost >= 0)
    .map((c) => ({ [key]: num(c[key]), cost: c.cost }) as Record<K | "cost", number>);

const readPart = (o: Readonly<Record<string, unknown>>): Omit<KittingPart, "id"> => ({
  kind: o.kind === "part" || o.kind === "quote" ? o.kind : "item",
  ...(num(o.quoteNo) > 0 ? { quoteNo: Math.round(num(o.quoteNo)) } : {}),
  itemNo: str(o.itemNo),
  partId: Math.max(0, Math.round(num(o.partId))),
  name: str(o.name),
  per: Math.max(0, num(o.per)),
  cost: typeof o.cost === "number" && o.cost >= 0 ? o.cost : null,
  ...(Array.isArray(o.costAt) ? { costAt: readCosts(o.costAt, "kits") } : {}),
  costs: readCosts(o.costs, "qty"),
});

const readCost = (o: Readonly<Record<string, unknown>>): Omit<KittingCost, "id"> => ({
  desc: str(o.desc),
  amount: num(o.amount),
  per: o.per === "job" ? "job" : "kit",
});

const normalize = (raw: unknown, ctx: QuotingContext): KittingInputs => {
  const d = defaults(ctx);
  if (!isRecord(raw)) return d;
  const { ratePerPerson, marginPct } = kittingRates(ctx);
  return {
    columns: { mode: "qty", values: normalizeColumns(raw.columns, d.columns).values },
    desc: str(raw.desc),
    ...(Array.isArray(raw.parts) ? { parts: readList(raw.parts, "p", readPart) } : {}),
    lines: Array.isArray(raw.lines)
      ? readList(raw.lines, "k", (o) => readLine(o, ratePerPerson))
      : d.lines,
    costs: readList(raw.costs, "x", readCost),
    // rl-erp: a blank margin is 35% (the owner's); here, the rate table's margin.
    marginPct: numOr(raw.marginPct, marginPct),
    ...(num(raw.boardSqft) > 0 ? { boardSqft: num(raw.boardSqft) } : {}),
    ...gpByColIfAny(raw),
  };
};

export const kittingEngine: QuoteEngine<KittingInputs> = {
  id: "kitting",
  title: "Kitted",
  sub: "Items and bought-in parts packed together: what goes in one, and the labour",
  group: "Laminated & kitted",
  order: 100,
  ratesKey: "kitting",
  columnModes: ["qty"],
  unit: "kits",
  defaults,
  normalize,
  atTodaysRates,
  calc,
  describe,
  toSpec,
  defaultRates: () => clone(KITTING_DEFAULT_RATES),
  rates: kittingRates,
};
