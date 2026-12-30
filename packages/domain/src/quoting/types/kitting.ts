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

/**
 * Kitted (rl-erp `legacy/js/templates/laminate.js`, type 'kitting', CONTRACT-10 round 19):
 * labour only, "super variable". Any number of labour lines (task, people, $/hr each, set-up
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

export type KittingBasis = "perHr" | "minPer" | "hours";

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

export interface KittingInputs extends BaseInputs {
  /** What goes in the kit. */
  readonly desc: string;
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
export const nextKittingId = (prefix: string, taken: ReadonlyArray<{ readonly id: string }>) => {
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

const div = (a: number, b: number) => (b && Number.isFinite(b) ? a / b : 0);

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
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, d = "") =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : d;

/** Quantities: whole, positive, unique, ascending (as rl-erp). */
const quantities = (I: KittingInputs) =>
  [...new Set(I.columns.values.map((x) => Math.round(num(x))).filter((x) => x > 0))].sort(
    (a, b) => a - b,
  );

const marginFraction = (I: KittingInputs, colKey: string) =>
  Math.min(0.95, Math.max(0, breakGp(I.gpByCol, colKey, I.marginPct) / 100));

const calc = (I: KittingInputs, _ctx: QuotingContext): CalcResult => {
  const warnings: Array<string> = [];
  if (!I.lines.length && !I.costs.length && !I.priceExtras?.length && !I.rateExtras?.length)
    warnings.push("Add a labour line to price the kitting.");
  for (const l of I.lines) {
    if (l.basis === "perHr" && !(l.speed > 0)) {
      warnings.push(`${l.task || "A labour line"}: enter kits per hour.`);
    }
  }
  const columns: Array<CalcColumn> = quantities(I).map((q) => {
    const values: Record<string, number | string | null> = {};
    let cost = 0;
    let hrs = 0;
    for (const l of I.lines) {
      const r = kittingLineCost(l, q);
      values[`l_${l.id}`] = div(r.cost, q);
      cost += r.cost;
      hrs += r.ph;
    }
    for (const c of I.costs) {
      const v = c.per === "job" ? c.amount : c.amount * q;
      values[`x_${c.id}`] = div(v, q);
      cost += v;
    }
    const pc = div(cost, q);
    const m = marginFraction(I, `q${q}`);
    const price = roundUnitPrice(q > 0 ? pc / (1 - m) : 0);
    const total = r2(price * q);
    Object.assign(values, {
      costShown: pc,
      marginShown: m * 100,
      sell: price,
      orderTotal: total,
      labourHrs: hrs,
    });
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
      gpPct: m * 100,
      labourHrs: hrs,
      values,
      orderSheets: [],
    };
  });
  const rows: Array<CalcRow> = [
    ...I.lines.map(
      (l, i): CalcRow => ({
        key: `l_${l.id}`,
        label: `${l.task || "Labour"} (${num(l.people)} × ${money(l.rate)}/hr)`,
        fmt: "money4",
        ...(i === 0 ? { section: "Labour" } : {}),
      }),
    ),
    ...I.costs.map(
      (c, i): CalcRow => ({
        key: `x_${c.id}`,
        label: `${c.desc || "Other cost"}${c.per === "job" ? " (per job)" : ""}`,
        fmt: "money4",
        ...(i === 0 ? { section: "Other costs" } : {}),
      }),
    ),
    { key: "costShown", label: "Total cost / kit", fmt: "money4", strong: true, section: "Price" },
    { key: "marginShown", label: "Margin", fmt: "pct" },
    { key: "sell", label: "Selling price / kit", fmt: "money4", strong: true },
    { key: "orderTotal", label: "Total $", fmt: "money" },
    { key: "labourHrs", label: "Labour hrs", fmt: "num", hint: "Person-hours" },
  ];
  const summary = [
    ...(I.desc ? [{ label: "Kit", value: I.desc }] : []),
    ...I.lines.map((l) => ({
      label: l.task || "Labour",
      value: `${num(l.people)} people × ${money(l.rate)}/hr · ${
        l.basis === "minPer"
          ? `${l.minPer} min per kit`
          : l.basis === "hours"
            ? `${l.hours} h fixed`
            : `${intText(l.speed)} kits/hr`
      }${l.setupMin ? ` · set-up ${l.setupMin} min` : ""}`,
    })),
  ];
  return {
    columns,
    rows,
    summary,
    warnings,
    nearBreaks: [],
    oneTime: [],
    alternatives: [],
  };
};

const describe = (I: KittingInputs): QuoteDescription => ({
  title: I.desc ? `Kitting: ${I.desc}` : "Kitting",
  dims: null,
  dimsAre: null,
  lines: [
    I.desc ? `Kitting: ${I.desc}` : "Kitting (labour)",
    ...I.lines.map((l) => l.task).filter(Boolean),
  ],
  boardLabel: null,
});

const toSpec = (I: KittingInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const R = kittingRates(ctx);
  const q = num(column.qty);
  const route: Array<SpecRouteDraft> = I.lines.map((l) => {
    const r = kittingLineCost(l, q);
    return {
      machineKey: "assembly",
      label: `${l.task || "Kitting"} — ${num(l.people)} people`,
      setupMinutes: l.setupMin,
      runPerHour:
        l.basis === "perHr"
          ? l.speed
          : Math.round(div(q, Math.max(1e-9, r.elapsed - l.setupMin / 60)) * 100) / 100,
      basis: "pieces",
      operators: Math.max(1, num(l.people)),
      machineCode: R.machineCode,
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
      ...I.lines.map((l) => `· ${l.task || "Labour"}, ${num(l.people)} people`),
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

const normalize = (raw: unknown, ctx: QuotingContext): KittingInputs => {
  const d = defaults(ctx);
  if (!isRecord(raw)) return d;
  const R = kittingRates(ctx);
  const lines: Array<KittingLine> = [];
  for (const v of Array.isArray(raw.lines) ? raw.lines : []) {
    const o = isRecord(v) ? v : {};
    const id = str(o.id);
    lines.push({
      id: id && !lines.some((x) => x.id === id) ? id : nextKittingId("k", lines),
      task: str(o.task),
      people: num(o.people),
      rate: numOr(o.rate, R.ratePerPerson),
      ...(typeof o.setupRate === "number" && Number.isFinite(o.setupRate)
        ? { setupRate: o.setupRate }
        : {}),
      basis: o.basis === "minPer" || o.basis === "hours" ? o.basis : "perHr",
      speed: num(o.speed),
      minPer: num(o.minPer),
      hours: num(o.hours),
      setupMin: num(o.setupMin),
    });
  }
  const costs: Array<KittingCost> = [];
  for (const v of Array.isArray(raw.costs) ? raw.costs : []) {
    const o = isRecord(v) ? v : {};
    const id = str(o.id);
    costs.push({
      id: id && !costs.some((x) => x.id === id) ? id : nextKittingId("x", costs),
      desc: str(o.desc),
      amount: num(o.amount),
      per: o.per === "job" ? "job" : "kit",
    });
  }
  const columns = normalizeColumns(raw.columns, d.columns);
  return {
    columns: { mode: "qty", values: columns.values },
    desc: str(raw.desc),
    lines: Array.isArray(raw.lines) ? lines : d.lines,
    costs,
    // rl-erp: a blank margin is 35% (the owner's); here, the rate table's margin.
    marginPct: numOr(raw.marginPct, R.marginPct),
    ...(num(raw.boardSqft) > 0 ? { boardSqft: num(raw.boardSqft) } : {}),
    ...gpByColIfAny(raw),
  };
};

export const kittingEngine: QuoteEngine<KittingInputs> = {
  id: "kitting",
  title: "Kitted",
  sub: "Labour only: any tasks, people and rates, plus other costs per kit or per job",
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
