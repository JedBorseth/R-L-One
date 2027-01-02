import { bestRollFit, LB_PER_TON } from "../../Roll.ts";
import {
  ceilInt,
  clone,
  columnLabel,
  dimsText,
  gpByColIfAny,
  intText,
  marginOf,
  mergeRates,
  normalizeColumns,
  num,
  numOr,
} from "../common.ts";
import { type CopiedFigure, refreshFigures, setupFiguresPart } from "../copied-rates.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  ColumnsInput,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  RollOrder,
  SpecDraft,
  SpecRouteDraft,
} from "../types.ts";
import { money } from "./boxes/calc.ts";
import { partitionRates } from "./partition/rates.ts";
import { boolOr, div, gpFraction, isRecord, r3, recordOf } from "./shared.ts";

/**
 * Sheeter & laminating (rl-erp legacy/js/templates/sheeter.js, SHEETER COSTING in
 * partition.xlsm). Linerboard / chipboard sheets cut from roll stock priced per ton:
 *
 *   sheets / MSF   = 1000 ÷ (W × L ÷ 144)
 *   weight / sheet = lb per MSF ÷ sheets per MSF
 *   sheets / ton   = 2000 ÷ weight per sheet
 *   cost / sheet   = $/ton ÷ sheets per ton × (1 + waste)
 *   total / sheet  = cost + convert & overhead (+ transportation when ticked)
 *   selling        = total × (1 + markup)
 *   laminating     = hourly ÷ pcs/hr + glue/sheet; laminated piece = 2 × total/sheet + laminate
 *   US$            = CAD ÷ usdSell
 */

/** A reference roll stock price (rl-erp SHEETER COSTING E2:G6). */
export interface SheeterChip {
  readonly label: string;
  /** lb per MSF. */
  readonly weight: number;
  /** $ per ton. */
  readonly ton: number;
  /** Convert + overhead $/sheet for this stock, when it differs. */
  readonly convert?: number;
}

/** Rates key "sheeter", shaped like rl-erp's `settings.quoting.sheeter`. Numbers are placeholders. */
export interface SheeterRates {
  /** Board waste on the sheet cost, %. */
  readonly wastePct: number;
  /** Convert + overhead $/sheet. */
  readonly convert: number;
  /** Transportation $/sheet. */
  readonly transport: number;
  readonly markupPct: number;
  /** Laminating glue $/sheet, pieces/hr and $/hr. */
  readonly lamGlue: number;
  readonly lamPcsHr: number;
  readonly lamHourly: number;
  readonly sheeterSetupHrs: number;
  readonly sheeterRunPerHr: number;
  readonly chips: ReadonlyArray<SheeterChip>;
  readonly columns: ReadonlyArray<number>;
  readonly sqftColumns: ReadonlyArray<number>;
  /** RL One machines for the route. */
  readonly sheeterMachineCode: string | null;
  readonly laminatorMachineCode: string | null;
}

export const defaultSheeterRates = (): SheeterRates => ({
  wastePct: 5,
  convert: 0.05,
  transport: 0.02,
  markupPct: 40,
  lamGlue: 0.1,
  lamPcsHr: 400,
  lamHourly: 0,
  sheeterSetupHrs: 0.5,
  sheeterRunPerHr: 800,
  chips: [
    { label: "18pt chip", weight: 50, ton: 1000 },
    { label: "25pt chip", weight: 70, ton: 1000 },
    { label: "30pt chip", weight: 80, ton: 1000 },
    { label: "40pt chip", weight: 110, ton: 1000 },
    { label: "10pt liner", weight: 35, ton: 1200 },
    { label: "Natural kraft", weight: 300, ton: 800, convert: 0.02 },
  ],
  columns: [300, 2795],
  sqftColumns: [5000, 10000, 25000],
  sheeterMachineCode: null,
  laminatorMachineCode: null,
});

export const sheeterRates = (ctx: QuotingContext): SheeterRates =>
  mergeRates(defaultSheeterRates(), ctx.savedRates("sheeter"));

/** The sheet's roll-length calculators (A44:F61). */
export interface SheeterRolls {
  /** Length from diameter (in): roll OD, core OD, thickness pt. */
  readonly do: number;
  readonly di: number;
  readonly pt: number;
  /** Length from weight (metric): gross kg, core kg, width cm, g/m². */
  readonly grossKg: number;
  readonly coreKg: number;
  readonly widthCm: number;
  readonly gsm: number;
  /** Length from diameter (metric): roll OD cm, core OD cm, thickness µm. */
  readonly doCm: number;
  readonly diCm: number;
  readonly micron: number;
  /** Length from weight (imperial): gross lb, core lb, width in, g/m². */
  readonly grossLb: number;
  readonly coreLb: number;
  readonly widthIn: number;
  readonly gsm2: number;
  /** Conversions: points → g/m², density × points → lb/MSF. */
  readonly ptConv: number;
  readonly density: number;
  readonly densPt: number;
}

export const SHEETER_DEFAULT_ROLLS: SheeterRolls = {
  do: 60,
  di: 12,
  pt: 16.5,
  grossKg: 510,
  coreKg: 10,
  widthCm: 100,
  gsm: 100,
  doCm: 100,
  diCm: 16,
  micron: 200,
  grossLb: 2623,
  coreLb: 22,
  widthIn: 34.75,
  gsm2: 309,
  ptConv: 15.5,
  density: 2.75,
  densPt: 28,
};

/** Roll-length helpers, the sheet's own formulas (approximate: no productivity losses). */
export const sheeterRollCalc = (r: SheeterRolls) => ({
  /** Feet, from OD and core in inches and caliper in points (B48). */
  ftByDia: div(1000 * 3.1426 * (num(r.do) ** 2 - num(r.di) ** 2), num(r.pt) * 48),
  /** Metres, from weight in kg (F49). */
  mByWeight: div(100000 * (num(r.grossKg) - num(r.coreKg)), num(r.widthCm) * num(r.gsm)),
  /** Metres, from OD and core in cm and caliper in µm (B55). */
  mByDia: div(1000 * 3.1426 * (num(r.doCm) ** 2 - num(r.diCm) ** 2), num(r.micron) * 40),
  /** Feet, from weight in lb (F57). */
  ftByWeight: div(58590 * (num(r.grossLb) - num(r.coreLb)), num(r.widthIn) * num(r.gsm2)),
  /** 12 pt = 270 g/m² (E61). */
  gsm: (num(r.ptConv) * 270) / 12,
  /** density × points = lb per 1,000 sq ft (B35). */
  lbMSF: num(r.density) * num(r.densPt),
});

export interface SheeterInputs extends BaseInputs {
  readonly columns: ColumnsInput;
  /** Roll stock name. */
  readonly material: string;
  readonly costPerTon: number;
  readonly weightPerMSF: number;
  /** Sheet size, inches. */
  readonly sheetW: number;
  readonly sheetL: number;
  /** $ per sheet. */
  readonly convert: number;
  readonly transport: number;
  readonly addTransport: boolean;
  readonly markupPct: number;
  /** Two sheets laminated into one piece. */
  readonly laminate: boolean;
  readonly lamGlue: number;
  readonly lamPcsHr: number;
  readonly lamHourly: number;
  readonly rolls: SheeterRolls;
}

/** The per-sheet maths (rl-erp `perSheet`). */
export const sheeterPerSheet = (I: SheeterInputs, R: SheeterRates) => {
  const W = num(I.sheetW);
  const L = num(I.sheetL);
  const sqft = (W * L) / 144;
  const sheetsPerMSF = div(1000, sqft);
  const weightSheet = div(num(I.weightPerMSF), sheetsPerMSF);
  const sheetsPerTon = div(2000, weightSheet);
  const costSheet = div(num(I.costPerTon), sheetsPerTon) * (1 + R.wastePct / 100);
  const transport = I.addTransport ? I.transport : 0;
  const total = costSheet + I.convert + transport;
  const laminate = div(I.lamHourly, I.lamPcsHr) + I.lamGlue;
  return {
    W,
    L,
    sqft,
    sheetsPerMSF,
    weightSheet,
    sheetsPerTon,
    costSheet,
    convert: I.convert,
    transport,
    total,
    laminate,
    twoSheets: total * 2,
    lamTotal: total * 2 + laminate,
  };
};

const TRANSPORT_ROW: ReadonlyArray<CalcRow> = [
  { key: "transportSheet", label: "Transportation per sheet", fmt: "money4" },
];
const LAMINATE_ROWS: ReadonlyArray<CalcRow> = [
  { key: "twoSheets", label: "2 sheets", fmt: "money4", section: "Laminating" },
  { key: "lamPc", label: "Laminate (glue + labour)", fmt: "money4" },
  { key: "lamTotal", label: "Total cost laminated piece", fmt: "money4", strong: true },
];

const sheeterCalc = (I: SheeterInputs, ctx: QuotingContext): CalcResult => {
  const R = sheeterRates(ctx);
  const usd = num(ctx.settings.usdSell) > 0 ? num(ctx.settings.usdSell) : 1.32;
  const p = sheeterPerSheet(I, R);
  const warnings: Array<string> = [];
  if (!(p.sqft > 0)) warnings.push("Enter the sheet size.");
  if (!(num(I.costPerTon) > 0) || !(num(I.weightPerMSF) > 0)) {
    warnings.push("Enter the roll stock cost per ton and weight per MSF.");
  }
  const lam = I.laminate;
  const markup = I.markupPct / 100;
  const costPc = lam ? p.lamTotal : p.total;
  const sheetsPerPc = lam ? 2 : 1;
  const unpriced = !(num(I.costPerTon) > 0)
    ? "no cost per ton for the roll stock"
    : !(num(I.weightPerMSF) > 0)
      ? "no weight per MSF for the roll stock"
      : null;
  const { mode, values } = I.columns;
  const quantities = values
    .map((v) =>
      mode === "qty"
        ? { value: Math.round(v), qty: Math.round(v) }
        : { value: v, qty: p.sqft > 0 ? ceilInt(v / (p.sqft * sheetsPerPc)) : 0 },
    )
    .filter((c, i, all) => c.value > 0 && all.findIndex((x) => x.value === c.value) === i);
  if (!quantities.length) warnings.push("Add at least one price column.");
  const columns = quantities.map(({ value, qty }): CalcColumn => {
    const key = `${mode === "qty" ? "q" : "s"}${value}`;
    // A break's own gross profit (RL One) prices it at cost ÷ (1 − gp); the rest take the markup.
    const own = I.gpByCol?.[key];
    const gp = own === undefined ? null : gpFraction(num(own));
    const sellPc = gp === null ? costPc * (1 + markup) : costPc / (1 - gp);
    const sheets = qty * sheetsPerPc;
    const lbs = sheets * p.weightSheet;
    const sqft = sheets * p.sqft;
    return {
      key,
      label: columnLabel(mode, value),
      qty,
      sqft,
      msf: sqft / 1000,
      costPerPc: costPc,
      pricePerPc: sellPc,
      total: sellPc * qty,
      marginPct: marginOf(sellPc, costPc),
      gpPct: gp === null ? div(markup, 1 + markup) * 100 : gp * 100,
      labourHrs: qty
        ? R.sheeterSetupHrs + div(sheets, R.sheeterRunPerHr) + (lam ? div(qty, I.lamPcsHr) : 0)
        : 0,
      values: {
        sheetsPerMSF: p.sheetsPerMSF,
        weightSheet: p.weightSheet,
        sheetsPerTon: p.sheetsPerTon,
        costSheet: p.costSheet,
        convertSheet: p.convert,
        transportSheet: p.transport,
        totalSheet: p.total,
        costMSF: p.sheetsPerMSF * p.total,
        lamPc: p.laminate,
        twoSheets: p.twoSheets,
        lamTotal: p.lamTotal,
        markupShown: gp === null ? markup * 100 : div(gp, 1 - gp) * 100,
        sellPc,
        nQty: qty,
        nSheets: sheets,
        orderTotal: sellPc * qty,
        usdCost: costPc / usd,
        usdSell: sellPc / usd,
        lbs,
        tons: lbs / 2000,
      },
      orderSheets: [],
      ...(unpriced === null || !(qty > 0) ? {} : { unpriced }),
    };
  });
  const rows: ReadonlyArray<CalcRow> = [
    { key: "sheetsPerMSF", label: "Sheets per MSF", fmt: "num", section: "Sheet" },
    { key: "weightSheet", label: "Weight per sheet (lb)", fmt: "num" },
    { key: "sheetsPerTon", label: "Sheets per ton", fmt: "num" },
    { key: "costSheet", label: `Cost per sheet (+${R.wastePct}%)`, fmt: "money4" },
    { key: "convertSheet", label: "Convert + overhead", fmt: "money4" },
    ...(I.addTransport ? TRANSPORT_ROW : []),
    { key: "totalSheet", label: "Total cost per sheet CAD", fmt: "money4", strong: true },
    { key: "costMSF", label: "Cost per MSF", fmt: "money" },
    ...(lam ? LAMINATE_ROWS : []),
    { key: "markupShown", label: "Markup", fmt: "pct", section: "Price" },
    { key: "usdCost", label: `US$ cost (÷ ${usd})`, fmt: "money4" },
    { key: "nQty", label: lam ? "Laminated pieces" : "Sheets", fmt: "int" },
    { key: "lbs", label: "Order weight (lb)", fmt: "int" },
    { key: "tons", label: "Tons", fmt: "num" },
    {
      key: "sellPc",
      label: `Selling price / ${lam ? "piece" : "sheet"}`,
      fmt: "money4",
      strong: true,
    },
    { key: "orderTotal", label: "Order total", fmt: "money", strong: true },
    { key: "usdSell", label: `US$ selling (÷ ${usd})`, fmt: "money4" },
  ];
  const summary = [
    {
      label: "Roll stock",
      value: `${I.material || "Custom"} — $${num(I.costPerTon)}/ton, ${num(I.weightPerMSF)} lb/MSF`,
    },
    {
      label: "Sheet",
      value: `${dimsText(p.W, p.L)} in (${p.sqft.toFixed(3)} sq ft)`,
    },
    {
      label: "Laminating",
      value: lam ? `2 sheets + $${p.laminate.toFixed(3)} laminate per piece` : "no",
    },
    { label: "US$ rate", value: `CAD ÷ ${usd}` },
  ];
  return { columns, rows, summary, warnings, nearBreaks: [], oneTime: [], alternatives: [] };
};

/** The reference stock a quote's material names, if Setup lists it. */
export const rollStockNamed = (material: string, R: SheeterRates): SheeterChip | undefined => {
  const name = material.trim().toLowerCase();
  return R.chips.find((c) => c.label.trim().toLowerCase() === name);
};

/** What Setup says today for the figures a sheeter quote copies. */
const sheeterSetup = (material: string, R: SheeterRates) => {
  const chip = rollStockNamed(material, R);
  return {
    costPerTon: chip && num(chip.ton),
    weightPerMSF: chip && num(chip.weight),
    convert: num(chip?.convert ?? R.convert),
    transport: R.transport,
    lamGlue: R.lamGlue,
    lamPcsHr: R.lamPcsHr,
    lamHourly: R.lamHourly,
  };
};

/** The quote on a reference stock from Setup: its price, weight and convert charge. */
export const sheeterWithStock = (
  I: SheeterInputs,
  chip: SheeterChip,
  R: SheeterRates,
): SheeterInputs => {
  const stock = {
    costPerTon: num(chip.ton),
    weightPerMSF: num(chip.weight),
    convert: num(chip.convert ?? R.convert),
  };
  // A convert charge typed for the job stays, unless the stock has its own.
  const typed = I.setupFigures?.convert !== undefined && I.convert !== I.setupFigures.convert;
  return {
    ...I,
    material: chip.label,
    ...stock,
    ...(typed && chip.convert === undefined ? { convert: I.convert } : {}),
    setupFigures: { ...I.setupFigures, ...stock },
  };
};

/** The roll price, charges and laminating at today's Setup figures (`copied-rates.ts`). */
const sheeterAtTodaysRates = (I: SheeterInputs, ctx: QuotingContext): SheeterInputs => {
  const today = sheeterSetup(I.material, sheeterRates(ctx));
  const keys = Object.keys(today) as Array<keyof typeof today>;
  const { values, setupFigures } = refreshFigures(
    Object.fromEntries(
      keys.map((key) => [key, { onQuote: I[key], today: today[key], perJob: key === "lamPcsHr" }]),
    ) as Record<keyof typeof today, CopiedFigure>,
    I.setupFigures,
  );
  return { ...I, ...values, setupFigures };
};

const sheeterDefaults = (ctx: QuotingContext): SheeterInputs => {
  const R = sheeterRates(ctx);
  const material = "40pt chip";
  const chip = R.chips.find((c) => c.label === material);
  const { costPerTon, weightPerMSF, ...charges } = sheeterSetup(material, R);
  const stock =
    costPerTon === undefined || weightPerMSF === undefined ? {} : { costPerTon, weightPerMSF };
  return {
    columns: { mode: "qty", values: [...R.columns] },
    material,
    costPerTon: chip ? num(chip.ton) : 1000,
    weightPerMSF: chip ? num(chip.weight) : 110,
    ...charges,
    sheetW: 40,
    sheetL: 48,
    addTransport: false,
    markupPct: R.markupPct,
    laminate: false,
    setupFigures: { ...charges, ...stock },
    rolls: clone(SHEETER_DEFAULT_ROLLS),
  };
};

const sheeterNormalize = (raw: unknown, ctx: QuotingContext): SheeterInputs => {
  const d = sheeterDefaults(ctx);
  if (!isRecord(raw)) return d;
  const n = (k: keyof SheeterInputs) => numOr(raw[k], d[k] as number);
  const rollsRaw = recordOf(raw.rolls);
  const rolls = Object.fromEntries(
    Object.entries(SHEETER_DEFAULT_ROLLS).map(([k, v]) => [k, numOr(rollsRaw[k], v)]),
  ) as unknown as SheeterRolls;
  return {
    columns: normalizeColumns(raw.columns, d.columns),
    material: typeof raw.material === "string" ? raw.material : d.material,
    costPerTon: n("costPerTon"),
    weightPerMSF: n("weightPerMSF"),
    sheetW: n("sheetW"),
    sheetL: n("sheetL"),
    convert: n("convert"),
    transport: n("transport"),
    addTransport: boolOr(raw.addTransport, d.addTransport),
    markupPct: n("markupPct"),
    ...gpByColIfAny(raw),
    laminate: boolOr(raw.laminate, d.laminate),
    lamGlue: n("lamGlue"),
    lamPcsHr: n("lamPcsHr"),
    lamHourly: n("lamHourly"),
    ...setupFiguresPart(raw),
    rolls,
  };
};

const sheetSize = (I: SheeterInputs) => dimsText(num(I.sheetW), num(I.sheetL));

const sheeterDescribe = (I: SheeterInputs): QuoteDescription => {
  const sheets = `${I.material || "Roll stock"} sheets ${sheetSize(I)}`;
  return {
    title: `${sheets}${I.laminate ? " laminated" : ""}`,
    dims: { length: num(I.sheetL), width: num(I.sheetW), depth: 0 },
    dimsAre: null,
    lines: [`${sheets} in`, I.laminate ? "Laminated (2 sheets)" : "Single sheet"],
    boardLabel: I.material || null,
    colours: 0,
  };
};

/**
 * The roll behind the sheets: of the roll widths bought (the partition rates' list, the one
 * place they are kept), the one that wastes least. A sheet wider than every roll gets one its
 * own width, to be sorted out by whoever buys it.
 */
const sheeterRollOrders = (
  I: SheeterInputs,
  sheets: number,
  ctx: QuotingContext,
): ReadonlyArray<RollOrder> => {
  const grade = I.material.trim();
  const sheetW = num(I.sheetW);
  const sheetL = num(I.sheetL);
  const lbPerMsf = num(I.weightPerMSF);
  if (grade === "" || !(lbPerMsf > 0)) return [];
  const fitOn = (widthsIn: ReadonlyArray<number>) =>
    bestRollFit({
      sheetWidthIn: sheetW,
      sheetLengthIn: sheetL,
      sheets,
      widthsIn,
      directional: false,
    });
  const fit = fitOn(partitionRates(ctx).rollWidths) ?? fitOn([Math.min(sheetW, sheetL)]);
  if (fit === null) return [];
  const lbs = (fit.sqFt / 1000) * lbPerMsf;
  return [
    {
      key: "sheet",
      label: "Sheets",
      grade,
      rollW: fit.widthIn,
      sheetL: fit.turned ? sheetW : sheetL,
      sheets,
      linFt: Math.round(fit.linFt),
      msf: r3(fit.sqFt / 1000),
      lbPerMsf,
      lbs: Math.round(lbs),
      tons: r3(lbs / LB_PER_TON),
      perTon: num(I.costPerTon),
    },
  ];
};

const sheeterToSpec = (I: SheeterInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const R = sheeterRates(ctx);
  const p = sheeterPerSheet(I, R);
  const perPiece = I.laminate ? 2 : 1;
  const sheets = num(column.values.nSheets) || column.qty * perPiece;
  const lbs = sheets * p.weightSheet;
  const rolls = sheeterRollOrders(I, sheets, ctx);
  const grade = I.material.trim();
  const stock = I.material || "roll stock";
  const route: Array<SpecRouteDraft> = [
    {
      machineKey: "sheeter",
      label: `Sheet ${stock} to ${sheetSize(I)} in`,
      setupMinutes: Math.round(R.sheeterSetupHrs * 60),
      // A laminated piece is two sheets, and the item counts pieces.
      runPerHour: R.sheeterRunPerHr / perPiece,
      basis: I.laminate ? "pieces" : "sheets",
      operators: 1,
      machineCode: R.sheeterMachineCode,
    },
  ];
  if (I.laminate) {
    route.push({
      machineKey: "laminator",
      label: "Laminate 2 sheets",
      setupMinutes: 0,
      runPerHour: I.lamPcsHr,
      basis: "pieces",
      operators: 1,
      machineCode: R.laminatorMachineCode,
    });
  }
  return {
    style: "Sheet",
    description: sheeterDescribe(I).lines[0] ?? "",
    lengthIn: p.L,
    widthIn: p.W,
    depthIn: 0,
    blankWidthIn: p.W,
    blankLengthIn: p.L,
    numberUp: 1,
    dieCut: false,
    printed: false,
    colours: 0,
    board: null,
    boardLabel: I.material || null,
    ...(grade === "" ? {} : { rollGrade: grade }),
    ...(rolls.length > 0 ? { rolls } : {}),
    // A laminated piece takes two sheets, so its job cuts and draws rolls for two.
    ...(I.laminate ? { piecesPerUnit: 2 } : {}),
    joint: "none",
    closure: "none",
    route,
    sheets: [],
    jobNotes: [
      `Sheeted ${stock}, ${sheetSize(I)} in`,
      `${num(I.weightPerMSF)} lb/MSF at ${money(num(I.costPerTon))}/ton`,
      ...(I.laminate ? ["Laminated: 2 sheets per piece"] : []),
      `Quantity: ${intText(column.qty)}${I.laminate ? " pieces" : " sheets"}`,
      `Roll stock: ${intText(lbs)} lb (${r3(lbs / 2000)} tons)`,
    ],
    ...(I.laminate
      ? { floorNotes: ["Laminated: 2 sheets glued face to face make one piece"] }
      : {}),
  };
};

/** Sheeter & laminating. Rates key "sheeter". */
export const sheeterEngine: QuoteEngine<SheeterInputs> = {
  id: "sheeter",
  title: "Sheeter & laminating",
  sub: "Linerboard and chipboard sheets from roll stock, laminated pieces, roll calculators",
  group: "Partitions & sheets",
  order: 80,
  ratesKey: "sheeter",
  columnModes: ["qty", "sqft"],
  unit: "sheets",
  defaults: sheeterDefaults,
  normalize: sheeterNormalize,
  atTodaysRates: sheeterAtTodaysRates,
  calc: sheeterCalc,
  describe: sheeterDescribe,
  toSpec: sheeterToSpec,
  defaultRates: defaultSheeterRates,
  rates: sheeterRates,
};
