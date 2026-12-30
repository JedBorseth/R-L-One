import { LB_PER_TON, SQ_FT_PER_MSF } from "../../Roll.ts";
import {
  breakGp,
  columnLabel,
  gpByColIfAny,
  inchesText,
  intText,
  marginOf,
  normalizeColumns,
  num,
  numOr,
  r2,
} from "../common.ts";
import { refreshFigures, setupFiguresPart } from "../copied-rates.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
} from "../types.ts";
import {
  defaultSheeterRates,
  type RollPricedBy,
  type RollStock,
  type SheeterRates,
  sheeterRates,
} from "./sheeter.ts";

/**
 * Rolls sold by the roll: single face, kraft paper, bubble, chipboard, linerboard
 * (docs/quoting.md, "Rolls"). A roll is bought in finished and sold on, so its price is what the
 * supplier charges, plus shipping it in, at a margin. Suppliers price rolls in several ways:
 *
 *   roll        = price
 *   inch        = price × width                       (for the length quoted)
 *   msf         = price × width ÷ 12 × feet ÷ 1,000
 *   ton         = price × lb ÷ 2,000
 *   lb of a roll = as typed, else MSF × lb per MSF
 *
 *   cost / roll  = (supplier's price + shipping in ÷ rolls), US$ at the quote's buying rate
 *   price / roll = cost ÷ (1 − margin), to the cent
 */

export const ROLL_PRICED_BY: ReadonlyArray<{
  readonly value: RollPricedBy;
  readonly label: string;
  /** After the price: "$1.20 per inch of width". */
  readonly per: string;
}> = [
  { value: "roll", label: "Roll", per: "per roll" },
  { value: "inch", label: "Inch of width", per: "per inch of width" },
  { value: "msf", label: "MSF", per: "per MSF" },
  { value: "ton", label: "Ton", per: "per ton" },
];

export const ROLL_SUPPLIER_MAX = 80;

export interface RollInputs extends BaseInputs {
  /** What the roll is: "B flute single face", "40pt chip". */
  readonly material: string;
  /** Inches. */
  readonly rollW: number;
  readonly lengthFt: number;
  readonly pricedBy: RollPricedBy;
  /** The supplier's price, in `currency`, per `pricedBy`. */
  readonly cost: number;
  readonly currency: "CAD" | "USD";
  /** lb per 1,000 sq ft; 0 when not known. A roll priced by the ton needs it, or `rollWeight`. */
  readonly weightPerMSF: number;
  /** lb of one roll, when the supplier says; left out to work it out from the size. */
  readonly rollWeight?: number;
  /** Shipping the order in, in `currency`, shared by its rolls. */
  readonly freight: number;
  /** Who sells it: a supplier on file (`supplierCode`) or a name typed. */
  readonly supplier: string;
  readonly supplierCode?: string;
  readonly marginPct: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, d = "") => (typeof v === "string" ? v : d);

const pricedByOf = (v: unknown, d: RollPricedBy): RollPricedBy =>
  ROLL_PRICED_BY.find((p) => p.value === v)?.value ?? d;

/**
 * The rolls offered on a quote: those kept as rolls on Quoting rates, then the reference stock
 * sheets are cut from, which is bought by the ton in any size.
 */
export const rollStocks = (R: SheeterRates): ReadonlyArray<RollStock> => [
  ...R.rolls.filter(isRecord).map((r) => ({
    label: text(r.label),
    pricedBy: pricedByOf(r.pricedBy, "roll"),
    cost: num(r.cost),
    currency: r.currency === "USD" ? ("USD" as const) : ("CAD" as const),
    rollW: num(r.rollW),
    lengthFt: num(r.lengthFt),
    weight: num(r.weight),
  })),
  ...R.chips.map((c) => ({
    label: c.label,
    pricedBy: "ton" as const,
    cost: num(c.ton),
    currency: "CAD" as const,
    rollW: 0,
    lengthFt: 0,
    weight: num(c.weight),
  })),
];

/** The quote on a roll stock from Setup: its price, weight and the size it comes in. */
export const rollWithStock = (I: RollInputs, stock: RollStock): RollInputs => {
  // A weight typed for one roll was the last stock's.
  const { rollWeight: _, ...rest } = I;
  const figures = { cost: stock.cost, weightPerMSF: stock.weight };
  return {
    ...rest,
    material: stock.label,
    pricedBy: stock.pricedBy,
    currency: stock.currency,
    ...(stock.rollW > 0 ? { rollW: stock.rollW } : {}),
    ...(stock.lengthFt > 0 ? { lengthFt: stock.lengthFt } : {}),
    ...figures,
    setupFigures: figures,
  };
};

/** Whether the quote is for this stock, priced as the stock is and in a size it comes in. */
export const isRollStock = (I: RollInputs, stock: RollStock) =>
  stock.label.trim().toLowerCase() === I.material.trim().toLowerCase() &&
  stock.pricedBy === I.pricedBy &&
  stock.currency === I.currency &&
  (stock.rollW === 0 || stock.rollW === I.rollW) &&
  (stock.lengthFt === 0 || stock.lengthFt === I.lengthFt);

/** The supplier's price and the weight at today's Setup figures (`copied-rates.ts`). */
const atTodaysRates = (I: RollInputs, ctx: QuotingContext): RollInputs => {
  const stock = rollStocks(sheeterRates(ctx)).find((s) => isRollStock(I, s));
  if (!stock) return I;
  const { values, setupFigures } = refreshFigures(
    {
      cost: { onQuote: I.cost, today: stock.cost },
      weightPerMSF: { onQuote: I.weightPerMSF, today: stock.weight },
    },
    I.setupFigures,
  );
  return { ...I, ...values, setupFigures };
};

/** One roll: its area, weight and what the supplier charges for it, before shipping it in. */
export const rollFacts = (I: RollInputs, ctx: QuotingContext) => {
  const sqft = (Math.max(0, num(I.rollW)) / 12) * Math.max(0, num(I.lengthFt));
  const msf = sqft / SQ_FT_PER_MSF;
  const lbs = num(I.rollWeight) > 0 ? num(I.rollWeight) : msf * Math.max(0, num(I.weightPerMSF));
  const price = Math.max(0, num(I.cost));
  /** In the supplier's currency. */
  const supplierPrice =
    I.pricedBy === "inch"
      ? price * Math.max(0, num(I.rollW))
      : I.pricedBy === "msf"
        ? price * msf
        : I.pricedBy === "ton"
          ? (price * lbs) / LB_PER_TON
          : price;
  const fx = I.currency === "USD" ? num(ctx.settings.fxUSDCAD) || 1 : 1;
  return { sqft, msf, lbs, supplierPrice, fx, material: supplierPrice * fx };
};

const money = (v: number) =>
  `$${v.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

/** "US$1.20 per inch of width". */
export const rollPriceText = (I: Pick<RollInputs, "cost" | "currency" | "pricedBy">) =>
  `${I.currency === "USD" ? "US" : ""}${money(num(I.cost))} ${
    ROLL_PRICED_BY.find((p) => p.value === I.pricedBy)?.per ?? ""
  }`;

const sizeText = (I: RollInputs) =>
  `${inchesText(num(I.rollW))} in × ${intText(num(I.lengthFt))} ft`;
const nameOf = (I: RollInputs) => I.material.trim() || "Material";

/** Why the roll has no cost, as the breaks and the editor say it; null when it has one. */
const unpricedOf = (I: RollInputs, lbs: number) =>
  !(num(I.cost) > 0)
    ? "no supplier's price for the roll"
    : I.pricedBy === "ton" && !(lbs > 0)
      ? "no weight for a roll priced by the ton"
      : null;

const calc = (I: RollInputs, ctx: QuotingContext): CalcResult => {
  const f = rollFacts(I, ctx);
  const unpriced = unpricedOf(I, f.lbs);
  const warnings: Array<string> = [];
  if (!(num(I.rollW) > 0) || !(num(I.lengthFt) > 0)) {
    warnings.push("Enter the roll's width and length.");
  }
  if (unpriced !== null) {
    warnings.push(
      num(I.cost) > 0
        ? "Enter the weight per MSF, or the weight of a roll."
        : "Enter what the supplier charges for the roll.",
    );
  }
  const quantities = [
    ...new Set(I.columns.values.map((q) => Math.round(num(q))).filter((q) => q > 0)),
  ].sort((a, b) => a - b);
  if (quantities.length === 0) warnings.push("Add at least one price column.");
  const columns = quantities.map((qty): CalcColumn => {
    const key = `q${qty}`;
    const freight = (Math.max(0, num(I.freight)) * f.fx) / qty;
    const cost = f.material + freight;
    const gp = Math.min(0.95, Math.max(0, breakGp(I.gpByCol, key, I.marginPct) / 100));
    const price = r2(cost / (1 - gp));
    const total = r2(price * qty);
    return {
      key,
      label: columnLabel("qty", qty),
      qty,
      sqft: null,
      msf: null,
      costPerPc: cost,
      pricePerPc: price,
      total,
      marginPct: marginOf(price, cost),
      gpPct: gp * 100,
      labourHrs: 0,
      values: {
        supplierPrice: f.supplierPrice,
        material: f.material,
        freight,
        costShown: cost,
        marginShown: gp * 100,
        sell: price,
        orderTotal: total,
        rollMsf: f.msf,
        orderLbs: f.lbs * qty,
      },
      orderSheets: [],
      ...(unpriced === null ? {} : { unpriced }),
    };
  });
  const rows: Array<CalcRow> = [
    ...(I.currency === "USD"
      ? [
          {
            key: "supplierPrice",
            label: "Supplier's price / roll, US$",
            fmt: "money4",
            section: "Roll",
          } as const,
        ]
      : []),
    {
      key: "material",
      label: I.currency === "USD" ? `In CA$ (× ${f.fx})` : "Supplier's price / roll",
      fmt: "money4",
      ...(I.currency === "USD" ? {} : { section: "Roll" }),
    },
    ...(num(I.freight) > 0
      ? [{ key: "freight", label: "Shipping it in / roll", fmt: "money4" } as const]
      : []),
    { key: "costShown", label: "Total cost / roll", fmt: "money4", strong: true },
    { key: "marginShown", label: "Margin", fmt: "pct", section: "Price" },
    { key: "sell", label: "Selling price / roll", fmt: "money", strong: true },
    { key: "orderTotal", label: "Order total", fmt: "money" },
    { key: "rollMsf", label: "MSF per roll", fmt: "num", section: "Size" },
    ...(f.lbs > 0 ? [{ key: "orderLbs", label: "Order weight (lb)", fmt: "int" } as const] : []),
  ];
  return {
    columns,
    rows,
    summary: [
      { label: "Roll", value: `${nameOf(I)}, ${sizeText(I)}` },
      { label: "Supplier's price", value: rollPriceText(I) },
      ...(I.supplier.trim() === "" ? [] : [{ label: "Supplier", value: I.supplier.trim() }]),
      ...(f.lbs > 0 ? [{ label: "Weight", value: `${intText(f.lbs)} lb a roll` }] : []),
    ],
    warnings,
    nearBreaks: [],
    oneTime: [],
    alternatives: [],
  };
};

const describe = (I: RollInputs): QuoteDescription => ({
  title: `${nameOf(I)} roll ${sizeText(I)}`,
  dims: null,
  dimsAre: null,
  lines: [`${nameOf(I)} roll, ${sizeText(I)}`],
  boardLabel: nameOf(I),
});

const toSpec = (I: RollInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const f = rollFacts(I, ctx);
  const supplier = I.supplier.trim();
  const freight = num(I.freight);
  const us = I.currency === "USD" ? "US" : "";
  return {
    style: "Roll",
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
    boardLabel: nameOf(I),
    joint: "none",
    closure: "none",
    route: [],
    sheets: [],
    ...(I.supplierCode && f.supplierPrice > 0
      ? {
          boughtFrom: {
            supplierCode: I.supplierCode,
            price: f.supplierPrice,
            currency: I.currency,
          },
        }
      : {}),
    jobNotes: [
      `Roll ${sizeText(I)}${f.lbs > 0 ? `, ${intText(f.lbs)} lb` : ""}`,
      `Bought ${supplier === "" ? "" : `from ${supplier} `}at ${rollPriceText(I)}${
        I.pricedBy === "roll" ? "" : ` (${us}${money(r2(f.supplierPrice))} a roll)`
      }`,
      ...(freight > 0 ? [`Shipping it in: ${us}${money(freight)} an order`] : []),
      `Quantity: ${intText(column.qty)} rolls`,
    ],
  };
};

const defaults = (ctx: QuotingContext): RollInputs => {
  const R = sheeterRates(ctx);
  const start: RollInputs = {
    columns: { mode: "qty", values: [...R.rollColumns] },
    material: "B flute single face",
    rollW: 48,
    lengthFt: 250,
    pricedBy: "inch",
    // Nobody's price is on file for it, so the quote cannot go out until one is typed.
    cost: 0,
    currency: "USD",
    weightPerMSF: 0,
    freight: 0,
    supplier: "",
    marginPct: R.rollMarginPct,
  };
  // The first roll kept on Quoting rates, when there is one.
  const first = R.rolls.length > 0 ? rollStocks(R)[0] : undefined;
  return first ? rollWithStock(start, first) : start;
};

const normalize = (raw: unknown, ctx: QuotingContext): RollInputs => {
  const d = defaults(ctx);
  if (!isRecord(raw)) return d;
  const n = (k: keyof RollInputs) => Math.max(0, numOr(raw[k], d[k] as number));
  const supplier = text(raw.supplier).slice(0, ROLL_SUPPLIER_MAX);
  const code = text(raw.supplierCode).trim();
  return {
    columns: { mode: "qty", values: normalizeColumns(raw.columns, d.columns).values },
    material: text(raw.material, d.material),
    rollW: n("rollW"),
    lengthFt: n("lengthFt"),
    pricedBy: pricedByOf(raw.pricedBy, d.pricedBy),
    cost: n("cost"),
    currency: raw.currency === "USD" || raw.currency === "CAD" ? raw.currency : d.currency,
    weightPerMSF: n("weightPerMSF"),
    ...(num(raw.rollWeight) > 0 ? { rollWeight: num(raw.rollWeight) } : {}),
    freight: n("freight"),
    supplier,
    ...(code === "" ? {} : { supplierCode: code }),
    marginPct: numOr(raw.marginPct, d.marginPct),
    ...gpByColIfAny(raw),
    ...setupFiguresPart(raw),
  };
};

/** Rolls sold by the roll. Rates key "sheeter", shared with the sheets cut from rolls. */
export const rollEngine: QuoteEngine<RollInputs> = {
  id: "roll",
  title: "Rolls",
  sub: "Single face, paper, bubble, chipboard and liner sold by the roll, bought in",
  group: "Partitions & sheets",
  order: 85,
  ratesKey: "sheeter",
  columnModes: ["qty"],
  unit: "rolls",
  boughtIn: true,
  defaults,
  normalize,
  atTodaysRates,
  calc,
  describe,
  toSpec,
  defaultRates: defaultSheeterRates,
  rates: sheeterRates,
};
