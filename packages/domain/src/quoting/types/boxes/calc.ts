import type { QuotingSettingsValue } from "../../../Quote.ts";
import {
  type BoardResolution,
  CUSTOM_BOARD_TEXT,
  CUSTOMER_BOARD_TEXT,
  INSERT_CHARGE_TEXT,
  insertChargeOf,
  STOCK_COST_TEXT,
} from "../../board.ts";
import {
  breakGp,
  ceilInt,
  clamp,
  columnLabel,
  dimsText,
  inchesText,
  intText,
  marginOf,
  num,
  round16,
  type SheetLine,
  sheetOrder,
  unitPriceText,
} from "../../common.ts";
import { largestSheet, sheetTooBig } from "../../machine-rates.ts";
import { dieNotSaid, oneTimeAmountText, oneTimeCharge } from "../../one-time.ts";
import type { PalletFacts } from "../../pallet.ts";
import type {
  Alternative,
  CalcColumn,
  CalcResult,
  CalcRow,
  NearBreak,
  OneTimeCharge,
  QuotingContext,
} from "../../types.ts";
import { type DieSheetLayout, dieFits, dieSheetSummary, trimText } from "./die-sheet.ts";
import {
  type Blank,
  BOX_STYLES,
  type BoxStyle,
  blankInUse,
  blanksPerBox,
  blanksUp,
  cutFromStock,
  DIE_CUTTER_LABELS,
  type Dims,
  dieLayoutOf,
  dimsOf,
  fluteNotListed,
  isBanded,
  isDw,
  isPrinted,
  missingBoxSize,
  padLayout,
  pricesPrint,
  type ScoreLayout,
  type SheetLayout,
  scoreLayout,
  strippedByHand,
  usesAllow,
} from "./geometry.ts";
import {
  applyStyle,
  type BoxesInputs,
  type CuttingDie,
  type DieCutter,
  difficultyOf,
} from "./inputs.ts";
import { materialPartRows, materialParts } from "./material-parts.ts";
import { coloursText, customInks, printColours } from "./print.ts";
import { type BoxesRates, type MachineCost, machineCalc } from "./rates.ts";
import { scoreOverrideMismatch, withScoreOverride } from "./score-override.ts";
import { boxPallet, palletText } from "./shipping.ts";

/**
 * The box engine's calculation, a port of rl-erp legacy/js/templates/boxpad.js `calc()`. Per
 * column: board $/MSF from the price books at the column's MSF (or the manual $/MSF), material =
 * $/MSF × sq ft per box ÷ 1000 × waste (+ board set-up and custom sheet set-up ÷ qty), small-run
 * handling, each ticked machine's $/pc (gluing × difficulty, sheet machines ÷ number up), set-up
 * charges ÷ qty, ink by coverage, custom ink set-up ÷ qty (RL One only), extras, then
 * price = cost ÷ (1 − GP) + print add-on (% of material) + count & band.
 *
 * rl-erp's jumbo.xlsm applied the printing add-on only in its small-run column (a cell slip in
 * D37:H37); rl-erp, and this port, apply it to every column, as the contract says the sheet means.
 */

const fixedFormats: Record<number, Intl.NumberFormat> = {};
export const fixed = (v: number, dp: number) => {
  fixedFormats[dp] ??= new Intl.NumberFormat("en-CA", { maximumFractionDigits: dp });
  return fixedFormats[dp].format(v);
};
const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const money = (v: number) => `$${money2Format.format(v)}`;
export const sizeText = (w: number, l: number) => (w > 0 && l > 0 ? dimsText(w, l) : "—");
const upText = (u: number) => `${Math.round(u * 100) / 100} up`;
/** "12.1875 × 37.75 · 1 up → 1,030" (rl-erp sheetOrder.text). */
export const orderLineText = (line: SheetLine, sheets?: number | null) =>
  `${sizeText(line.sheetW, line.sheetL)} · ${upText(line.up)}${sheets == null ? "" : ` → ${intText(sheets)}`}`;
export const scoreText = (sl: ScoreLayout | null) =>
  sl?.corrugator.length ? sl.corrugator.map(inchesText).join(" – ") : "none";

/**
 * Small-run handling is light on single wall under 32 ECT, which a # grade is under 200#. A grade
 * that says neither is heavy.
 */
const isLight = (inp: BoxesInputs, R: BoxesRates): boolean => {
  if (isDw(inp)) return false;
  if (R.smallRun.rule === "wall") return true;
  const grade = String(inp.board.grade ?? "");
  const ect = grade.match(/ECT\s*(\d+)/i) ?? grade.match(/^(\d+)\s*ECT/i);
  if (ect) return Number(ect[1]) < 32;
  const pounds = grade.match(/(\d+)\s*#/);
  return pounds !== null && Number(pounds[1]) < 200;
};

interface BoardPrice {
  readonly perMSF: number;
  readonly ok: boolean;
  readonly manual: boolean;
  readonly res: BoardResolution | null;
  readonly reason: string;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Board $/MSF (CAD) for one column; the manual $/MSF wins when typed. */
const boardPrice = (
  ctx: QuotingContext,
  { board, msfOverride }: BoxesInputs,
  msf: number,
  w: number,
  l: number,
  millScores?: ReadonlyArray<number>,
): BoardPrice => {
  const sheet = { sheetW: r3(w), sheetL: r3(l), ...(millScores ? { millScores } : {}) };
  let res: BoardResolution | null = null;
  let reason = "";
  try {
    res = ctx.board.resolve(w > 0 && l > 0 ? { ...board, ...sheet } : board, Math.max(0, msf));
    if (res.ok && !(num(res.perMSFCAD) > 0)) {
      reason = res.reason ?? "Price book returned $0/MSF";
      res = { ...res, ok: false, reason };
    } else if (!res.ok) reason = res.reason ?? "not found";
  } catch (e) {
    reason = `Board pricing error: ${String(e)}`;
  }
  // A board typed on the quote carries its own price: an older typed $/MSF was for another board.
  const typed = board.custom ? 0 : num(msfOverride);
  if (typed > 0) return { perMSF: typed, ok: true, manual: true, res, reason };
  const ok = res?.ok === true;
  return { perMSF: res && ok ? num(res.perMSFCAD) : 0, ok, manual: false, res, reason };
};

/**
 * Whether the price a supplier gives a small run is its own: a price its list has at that size
 * (not the lowest tier's, borrowed), or a set-up charge the order pays.
 */
const smallOrderPriced = (res: BoardResolution, msf: number): boolean =>
  num(res.setupCharge) > 0 || (!res.belowMin && num(res.tier?.minMsf) <= msf + 1e-9);

/** A small run's $/MSF, the MSF it is priced at, and which rule priced it. */
interface SmallPrice extends BoardPrice {
  readonly msf: number;
  readonly rule: string;
}

/**
 * The board of a run under `smallSqft` (docs/quoting.md, "Small runs"): the $/MSF typed on the
 * quote or the board's own price as it is, else the supplier's own small-order price and set-up
 * charge when its price book has them, else its price at `smallSqft` × `smallPriceX`.
 */
const smallBoardPrice = (
  R: BoxesRates,
  msf: number,
  at: (msf: number) => BoardPrice,
): SmallPrice => {
  const own = at(msf);
  if (own.manual) return { ...own, msf, rule: "Your $/MSF, as typed" };
  if (own.res?.custom) return { ...own, msf, rule: "The board's own price" };
  if (own.ok && own.res && smallOrderPriced(own.res, msf)) {
    const setup = num(own.res.setupCharge);
    return {
      ...own,
      msf,
      rule: `${own.res.supplier || "Supplier"}'s small-order price${setup > 0 ? ` + ${money(setup)} set-up` : ""}`,
    };
  }
  const least = R.smallSqft / 1000;
  const book = at(least);
  return {
    ...book,
    perMSF: book.perMSF * R.smallPriceX,
    msf: least,
    rule: `${fixed(least, 2)} MSF price × ${fixed(R.smallPriceX, 2)} (no small-order price listed)`,
  };
};

export interface BoxGeometry {
  /** The inputs with the style applied. */
  readonly inp: BoxesInputs;
  readonly blank: Blank;
  readonly sqftBlank: number;
  /** Blanks one box takes: 2 when it is joined from two sheets, else 1. */
  readonly blanks: 1 | 2;
  /** The sheet ordered for normal columns. */
  readonly orderLine: SheetLine;
  /** The ordered sheet differs from the blank or is several up. */
  readonly customSheet: boolean;
  /** Sq ft of board bought per box: its blanks, or as much of the ordered sheets. */
  readonly sqftBox: number;
  /** Small runs: the actual sheet ÷ amount per sheet (else sqftBox). */
  readonly actualSqft: number;
  /** The actual sheet of a small run; null when none is typed. */
  readonly smallLine: SheetLine | null;
  /** Inside / outside sizes when the style uses allowances. */
  readonly dims: { readonly id: Dims; readonly od: Dims; readonly flute: string } | null;
  /** The scores in use: set by hand on the quote (`scoreOverride`), else worked out. */
  readonly scores: ScoreLayout | null;
  /** The scores worked out from the sizes, whatever was set by hand. */
  readonly workedOutScores: ScoreLayout | null;
  /** Pads and die cut, unless the sheet is set by hand. */
  readonly layout: SheetLayout | null;
}

export const boxGeometry = (
  inputs: BoxesInputs,
  R: BoxesRates,
  settings: QuotingSettingsValue,
  boardLabel: string,
): BoxGeometry => {
  const inp = applyStyle(inputs, R);
  const st = BOX_STYLES[inp.style];
  const blank = blankInUse(inp, R);
  const sqftBlank = Math.max(0, (blank.l * blank.w) / 144);
  const blanks = blanksPerBox(inp);
  const x = inp.orderSheets[0] ?? { auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null };
  const shared = {
    piecesPerUnit: blanks,
    oversPct: Math.max(0, num(x.oversPct ?? settings.oversPct)),
    boardLabel,
  };
  const orderLine: SheetLine = {
    ...shared,
    key: "blank",
    label: st.dieCut ? "Die-cut sheet" : st.padSheet ? "Pad sheet" : "Box blank",
    sheetW: x.auto ? blank.w : num(x.sheetW),
    sheetL: x.auto ? blank.l : num(x.sheetL),
    up: Math.max(1, Math.round(num(x.up) || 1)),
    pieceSqft: sqftBlank,
  };
  const osqft = (orderLine.sheetW * orderLine.sheetL) / 144;
  const customSheet = !x.auto || orderLine.up !== 1;
  const sqftBox = blanks * (customSheet && osqft > 0 ? osqft / orderLine.up : sqftBlank);
  const sheetW = num(inp.actualW);
  const sheetL = num(inp.actualL);
  const up = num(inp.perSheet);
  const hasActual = up > 0 && sheetW * sheetL > 0;
  const { mode } = inp.padSheet;
  // Worked out from the sizes, on the worked-out blank; a size set by hand keeps them, and
  // the scores in use are checked against it.
  const workedOutScores = scoreLayout(inp, blank.manual ? { ...blank, ...blank.manual } : blank);
  const inUse = withScoreOverride(workedOutScores, inp.scoreOverride);
  return {
    inp,
    blank,
    sqftBlank,
    blanks,
    orderLine,
    customSheet,
    sqftBox,
    actualSqft: hasActual ? ((sheetW * sheetL) / 144 / up) * blanks : sqftBox,
    smallLine: hasActual
      ? { ...shared, key: "small", label: "Small run (actual sheet)", sheetW, sheetL, up }
      : null,
    dims: usesAllow(inp) ? dimsOf(inp, R) : null,
    scores:
      inUse && blank.manual
        ? { ...inUse, width: round16(blank.w), length: round16(blank.l), blankManual: true }
        : inUse,
    workedOutScores,
    layout: st.padSheet && mode !== "manual" ? padLayout(inp, mode, R) : null,
  };
};

/** The rate table's machines, costed, with this quote's print and die-cut adjustments. */
export const quoteMachines = (
  inp: BoxesInputs,
  R: BoxesRates,
  settings: QuotingSettingsValue,
): ReadonlyArray<MachineCost> => {
  const { dieCut } = BOX_STYLES[inp.style];
  const priced = pricesPrint(inp);
  const perColourHrs = priced ? (printColours(inp.print) * num(R.printSetupMinPerColour)) / 60 : 0;
  return R.machines.map((m) => {
    if (priced && m.key === "jumboprint" && inp.machines.jumboprint) {
      // Set-up per colour, and ink by coverage instead of ink $/hr.
      return machineCalc({ ...m, ink: 0, setupHrs: perColourHrs }, settings);
    }
    if (dieCut && m.key === inp.dcMachine) {
      return machineCalc(
        {
          ...m,
          basis: "sheet",
          pcsPerHr: isDw(inp) && num(m.pcsPerHrDW) > 0 ? num(m.pcsPerHrDW) : num(m.pcsPerHr),
          setupHrs: num(m.setupHrs) + (isPrinted(inp) ? perColourHrs : 0),
        },
        settings,
      );
    }
    return machineCalc(m, settings);
  });
};

/** It has a wage and a speed; without, the price leaves it out. */
export const hasRate = (m: MachineCost): boolean => m.hourly > 0 && num(m.pcsPerHr) > 0;

interface PlanColumn {
  readonly key: string;
  readonly label: string;
  readonly qty: number;
  readonly small: boolean;
  readonly bracket: number | null;
}

export const planColumns = (
  inp: BoxesInputs,
  sqftBox: number,
  R: BoxesRates,
): ReadonlyArray<PlanColumn> => {
  const { mode, values, small } = inp.columns;
  const sizes = [
    ...new Set(
      values.map((v) => (mode === "qty" ? Math.round(num(v)) : num(v))).filter((v) => v > 0),
    ),
  ].sort((a, b) => a - b);
  if (mode === "qty") {
    return sizes.map((qty) => ({
      key: `q${qty}`,
      label: columnLabel("qty", qty),
      qty,
      small: qty * sqftBox < R.smallSqft,
      bracket: null,
    }));
  }
  const brackets = sizes.map((sqft) => ({
    key: `s${sqft}`,
    label: columnLabel("sqft", sqft),
    qty: sqftBox > 0 ? ceilInt(sqft / sqftBox) : 0,
    small: false,
    bracket: sqft,
  }));
  if (small?.show === false) return brackets;
  return [
    {
      key: "small",
      label: `<${intText(R.smallSqft)} sq ft`,
      qty: Math.max(1, Math.round(num(small?.qty) || 20)),
      small: true,
      bracket: null,
    },
    ...brackets,
  ];
};

/** Truck freight on one piece: over the order quantity typed, else the trucks the quantity takes. */
const freightPerPiece = (fr: BoxesInputs["freight"], qty: number, perTruck: number): number => {
  const truck = num(fr.truck);
  const orderQty = num(fr.orderQty);
  if (!(qty > 0 && truck > 0)) return 0;
  if (orderQty > 0) return truck / orderQty;
  return perTruck > 0 ? (Math.ceil(qty / perTruck) * truck) / qty : truck / qty;
};

/** What every column of a quote is priced with, cut from sheets or off a roll. */
export interface PricedJob {
  readonly inp: BoxesInputs;
  readonly R: BoxesRates;
  readonly settings: QuotingSettingsValue;
  readonly pallet: PalletFacts;
  readonly machines: ReadonlyArray<MachineCost>;
  /** What one piece takes of a machine: its blanks, × the difficulty of gluing them. */
  readonly passes: (m: MachineCost) => number;
  /** Pieces a machine makes at once. */
  readonly up: (m: MachineCost) => number;
  /** Hand stripping difficulty, 0 for none. */
  readonly stripDiff: number;
  /** Small-run handling, $ a run. */
  readonly handling: number;
}

/** What is one column's own. Dollars are a piece unless they say a run. */
interface ColumnCosts {
  readonly sqftPc: number;
  /** The MSF it is priced at; its square feet when left out. */
  readonly msf?: number;
  readonly perMSF: number;
  readonly supplierSetup?: number;
  readonly customSetup?: number;
  /** $ a run, of what the run's board comes to. */
  readonly insertOf?: (boardCost: number) => number;
  /** More production, by table row. */
  readonly also?: Readonly<Record<string, number>>;
  readonly customInk?: number;
  /** Added to the price, % of material; left out for a product that is never printed. */
  readonly printPct?: number;
  readonly values: CalcColumn["values"];
  readonly orderSheets: CalcColumn["orderSheets"];
  readonly unpriced?: string | undefined;
}

export const pricedColumn = (job: PricedJob, c: PlanColumn, b: ColumnCosts): CalcColumn => {
  const { inp, R, pallet, machines } = job;
  const { key, label, qty } = c;
  const { perMSF, supplierSetup = 0, customSetup = 0, customInk = 0 } = b;
  const gp = clamp(breakGp(inp.gpByCol, key, clamp(num(inp.gpPct), 0, 95)), 0, 95);
  const sqft = c.bracket ?? qty * b.sqftPc;
  const boardNet = (perMSF * b.sqftPc) / 1000;
  const boardPc = boardNet * (c.small ? R.wasteSmall : R.wasteNormal);
  const material = boardPc + (supplierSetup + customSetup);
  const insert = b.insertOf && qty > 0 ? b.insertOf(boardPc * qty) / qty : 0;
  const handling = c.small && qty > 0 ? job.handling / qty : 0;

  const work: Record<string, number> = {};
  let making = 0;
  const make = (row: string, v: number) => {
    work[row] = v;
    making += v;
  };
  let labourHrs = 0;
  for (const m of machines) {
    make(`m_${m.key}`, (m.perPc * job.passes(m)) / job.up(m));
    if (hasRate(m)) {
      labourHrs += num(m.setupHrs) + (qty * job.passes(m)) / job.up(m) / num(m.pcsPerHr);
    }
  }
  if (job.stripDiff > 0) make("strip", num(R.stripPerPc) * job.stripDiff);
  for (const [row, v] of Object.entries(b.also ?? {})) make(row, v);
  const setup =
    qty > 0 ? machines.reduce((a, m) => a + (c.small ? m.setupSmall : m.setup), 0) / qty : 0;
  const production = making + setup + customInk;

  const costPerPc = material + insert + handling + production;
  const printAdd = (material * (b.printPct ?? 0)) / 100;
  const band = isBanded(inp) ? num(R.bandPerPc) : 0;
  const pricePerPc = qty > 0 ? costPerPc / (1 - gp / 100) + printAdd + band : 0;
  const freightPc = freightPerPiece(inp.freight, qty, pallet.perTruck);
  const priceFreight = pricePerPc + freightPc;
  const usdSell = num(job.settings.usdSell) > 0 ? num(job.settings.usdSell) : 1;
  const total = pricePerPc * qty;
  return {
    key,
    label,
    qty,
    sqft,
    msf: b.msf ?? sqft / 1000,
    costPerPc,
    pricePerPc,
    total,
    marginPct: marginOf(pricePerPc, costPerPc),
    gpPct: gp,
    labourHrs,
    values: {
      ...work,
      ...b.values,
      sqft,
      qty,
      perMSF,
      material,
      ...materialParts({ board: boardNet, waste: boardPc - boardNet, supplierSetup, customSetup }),
      ...(insert > 0 ? { insertCharge: insert } : {}),
      handling,
      setup,
      production,
      costPerPc,
      gp,
      ...(b.printPct === undefined ? {} : { printAdd }),
      band: band || null,
      pricePerPc,
      freightPc,
      priceFreight,
      usd: pricePerPc / usdSell,
      usdFreight: priceFreight / usdSell,
      total,
      labourHrs,
      // Not prices: how many pallets and truck loads the column's quantity takes.
      pallets: pallet.perPallet > 0 && qty > 0 ? ceilInt(qty / pallet.perPallet) : null,
      truckLoads: pallet.perTruck > 0 && qty > 0 ? qty / pallet.perTruck : null,
    },
    orderSheets: b.orderSheets,
    ...(b.unpriced === undefined ? {} : { unpriced: b.unpriced }),
  };
};

export const tableRow = (
  key: string,
  label: string,
  fmt: CalcRow["fmt"] = "money4",
  more: Partial<CalcRow> = {},
): CalcRow => ({ key, label, fmt, ...more });

/** The table under the material, in rl-erp's order; the optional rows go where it has them. */
export const priceRows = (
  { inp, pallet, machines, stripDiff, handling }: PricedJob,
  own: {
    readonly anySmall: boolean;
    readonly machineLabel: (m: MachineCost) => string;
    readonly ink?: ReadonlyArray<CalcRow>;
    readonly extras?: ReadonlyArray<CalcRow>;
    readonly customInk?: ReadonlyArray<CalcRow>;
    readonly printAdd?: ReadonlyArray<CalcRow>;
    readonly noPallets?: boolean;
  },
): ReadonlyArray<CalcRow> => {
  const { one } = BOX_STYLES[inp.style];
  const freight = num(inp.freight.truck) > 0;
  const setups = machines.filter((m) => m.setup > 0).map((m) => `${m.label} ${money(m.setup)}`);
  return [
    ...(own.anySmall
      ? [tableRow("handling", `Small-run handling (${money(handling)} a run)`)]
      : []),
    ...machines.map((m, i) =>
      tableRow(`m_${m.key}`, own.machineLabel(m), "money4", {
        ...(i === 0 ? { section: "Production" } : {}),
        ...(m.hourly > 0 ? {} : { hint: "no rate" }),
      }),
    ),
    ...(stripDiff > 0 ? [tableRow("strip", `Hand stripping (difficulty ${stripDiff})`)] : []),
    ...(own.ink ?? []),
    ...(isBanded(inp) ? [tableRow("band", "Count & band (added to price)")] : []),
    ...(own.extras ?? []),
    tableRow("setup", `Set-up charge${setups.length ? ` (${setups.join(", ")} a run)` : ""}`),
    ...(own.customInk ?? []),
    tableRow("production", `Production / ${one}`),
    tableRow("costPerPc", `Total cost / ${one}`, "money4", { strong: true, section: "Price" }),
    tableRow("gp", "Gross profit", "pct"),
    ...(own.printAdd ?? []),
    tableRow("pricePerPc", "Selling price", "money4", { strong: true }),
    ...(freight ? [tableRow("priceFreight", "Including freight")] : []),
    tableRow("usd", "US$ selling price"),
    ...(freight ? [tableRow("usdFreight", "US$ incl. freight")] : []),
    tableRow("total", "Total $", "money", { strong: true }),
    tableRow("labourHrs", "Labour hrs", "num"),
    ...(pallet.perPallet > 0 && !own.noPallets
      ? [
          tableRow("pallets", `Pallets (${intText(pallet.perPallet)} per pallet)`, "int", {
            section: "Shipping",
          }),
          tableRow("truckLoads", `Truck loads (${intText(pallet.perTruck)} a truck)`, "num"),
        ]
      : []),
  ];
};

/** How the job ships, for the summary, and what to check about it. */
export const palletSummary = (
  pallet: PalletFacts,
  { one, many }: Pick<BoxStyle, "one" | "many">,
): {
  readonly summary: CalcResult["summary"];
  readonly warnings: ReadonlyArray<string>;
} => {
  const { truck: t, load, piece } = pallet;
  return {
    summary:
      pallet.perPallet > 0
        ? [
            { label: "Per pallet", value: palletText(pallet) },
            {
              label: "Truck",
              value: `${intText(t.pallets)} pallets (${t.across} across × ${t.along}${t.high > 1 ? ` × ${t.high} high` : ""}) · ${intText(pallet.perTruck)} ${many} a truck`,
            },
          ]
        : [{ label: "Per pallet", value: "—" }],
    warnings:
      load.oversize && !pallet.typed
        ? [
            `The ${one} ships ${dimsText(piece.w, piece.l)}, bigger than the ${dimsText(load.pallet.w, load.pallet.l)} pallet with ${inchesText(load.allowed)} overhang: worked out at one a layer. Check the pallet or type the quantity per pallet.`,
          ]
        : [],
  };
};

interface Built {
  readonly result: CalcResult;
  readonly geometry: BoxGeometry;
}

/** A column, whether it is a small run, and the price book's answer it is priced on. */
interface BuiltColumn {
  readonly col: CalcColumn;
  readonly small: boolean;
  readonly res: BoardResolution | null;
}

export const calcBoxes = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
  opts: {
    /** Without the near price breaks and the other sheet choice, each of which calculates again. */
    readonly plain?: boolean;
    /** A piece of a laminated box: not what ships, so no pallet is worked out for it. */
    readonly part?: boolean;
  } = {},
): Built => {
  const boardLabel = ctx.board.label(inputs.board);
  const g = boxGeometry(inputs, R, ctx.settings, boardLabel);
  const { inp, blank, blanks, sqftBlank, sqftBox, actualSqft, smallLine, layout } = g;
  const { orderLine: oline, customSheet: custom } = g;
  const st = BOX_STYLES[inp.style];
  const { one, many, dieCut: dc } = st;
  const warnings: Array<string> = [];
  const M = quoteMachines(inp, R, ctx.settings);
  const ticked = M.filter((m) => inp.machines[m.key]);
  const print = isPrinted(inp);
  const pr = print && pricesPrint(inp) ? inp.print : null;
  const colours = pr ? printColours(pr) : 0;
  const coverage = pr ? clamp(num(pr.coverage), 0, 100) : 0;
  const onJumbo = !!(inp.machines.jumbo || inp.machines.jumboprint);
  const extras = Object.entries(st.extras ? R.extras : {}).filter(([k]) => inp.extras[k]);
  const extrasCut = extras.filter(([, x]) => onJumbo || !x.jumboOnly);
  if (extrasCut.length < extras.length) {
    warnings.push(
      "Handholes are cut on the Jumbo: tick Jumbo plain or Jumbo printing to price them.",
    );
  }
  const jumboWages = M.find((m) => m.key === "jumbo")?.totalWages ?? 0;
  // A laminated box's pieces can take their size from the blank: the box says what it needs.
  const missing = opts.part ? null : missingBoxSize(inp);
  if (missing !== null) {
    warnings.push(`Enter the ${missing} of the box: it is priced and described without.`);
  } else if (!(sqftBlank > 0)) {
    warnings.push("Enter the length and width to work out the blank.");
  }
  // Styles laid out by formula only stack by the board's thickness.
  const fluteUse = usesAllow(inp) ? "the blank" : opts.part ? null : "the stack height";
  const flute = fluteUse && fluteNotListed(inp, R, fluteUse);
  if (flute) warnings.push(flute);
  const scoresOff = scoreOverrideMismatch(g.scores);
  if (scoresOff) warnings.push(scoresOff);
  const sheetSized = oline.sheetW * oline.sheetL > 0;
  const supplied = inp.boardSupplied === true;
  if (custom && !sheetSized) {
    warnings.push("Enter the sheet size to order: costing uses the blank until you do.");
  }
  const die = layout?.die;
  // A typed finished size is a die whose pieces nest, so they need less than side by side.
  if (custom && sheetSized && !die?.typed && sqftBox / blanks + 1e-9 < sqftBlank) {
    warnings.push(
      `The ordered sheet ÷ number up (${fixed(sqftBox / blanks, 2)} sq ft) is smaller than the blank (${fixed(sqftBlank, 2)} sq ft): check the sheet size and number up.`,
    );
  }
  const asked = dieLayoutOf(inp, R);
  const onSheet = (die: DieSheetLayout) => dieFits(die, oline.sheetW, oline.sheetL);
  if (asked && inp.padSheet.mode === "stock" && sheetSized && !onSheet(asked)) {
    const sheet = sizeText(oline.sheetW, oline.sheetL);
    warnings.push(
      onSheet({ ...asked, sheetW: asked.finishedW, sheetL: asked.finishedL })
        ? `The stock sheet leaves less trim than the ${trimText(asked)} asked for: ${trimText(die ?? asked)} on a ${sheet} sheet.`
        : `The die (${sizeText(asked.finishedW, asked.finishedL)} finished size) doesn't fit on the ${sheet} stock sheet: cut fewer out or choose another sheet.`,
    );
  }
  const onStock = cutFromStock(inp);
  if (onStock && sheetSized && sqftBlank > 0 && blanksUp(blank, oline.sheetW, oline.sheetL) === 0) {
    warnings.push(
      `The blank (${dimsText(blank.w, blank.l)}) doesn't fit on the ${dimsText(oline.sheetW, oline.sheetL)} stock sheet: choose another sheet.`,
    );
  }
  if (dc) {
    const cutter = M.find((m) => m.key === inp.dcMachine);
    if (cutter && !hasRate(cutter)) warnings.push(noCutterRate(inp.dcMachine));
    const tooBig = sheetTooBig(
      { w: oline.sheetW, l: oline.sheetL },
      largestSheet(ctx.machines, cutter?.machineCode),
      DIE_CUTTER_LABELS[inp.dcMachine],
    );
    if (tooBig) warnings.push(tooBig);
    if (sqftBlank > 0 && isDieUnsaid(inp.die)) warnings.push(dieNotSaid());
  }
  for (const m of ticked) {
    // "To be decided" is never priced, and the die cutter is said above.
    if (m.key === "tbd" || (dc && m.key === inp.dcMachine) || hasRate(m)) continue;
    warnings.push(
      `${m.label} has no rate yet, so the price leaves it out: enter its wage and speed on Quoting rates, under Boxes.`,
    );
  }
  // Custom inks, $ for the run. The small-run set-up multiplier is for machine time, not ink.
  const customInkCount = pr ? customInks(pr) : 0;
  const customInkRun = customInkCount * Math.max(0, num(R.customInkSetup));
  const pallet = boxPallet(inp, blank, R, { auto: !opts.part });
  const plan = planColumns(inp, sqftBox, R);
  const anySmall = plan.some((c) => c.small);
  if (anySmall && !smallLine && !st.padSheet && !onStock) {
    warnings.push("No actual sheet size for small runs: using the calculated blank.");
  }
  // A small-run sheet typed smaller than the blank under-prices the small runs.
  if (
    anySmall &&
    smallLine &&
    !st.padSheet &&
    sqftBlank > 0 &&
    actualSqft / blanks + 1e-9 < sqftBlank * 0.98
  ) {
    warnings.push(
      `The small-run sheet (${dimsText(smallLine.sheetW, smallLine.sheetL)}, ${smallLine.up} per sheet = ${fixed(actualSqft / blanks, 2)} sq ft a ${blanks > 1 ? "blank" : one}) is smaller than the blank (${fixed(sqftBlank, 2)} sq ft): check the actual sheet size.`,
    );
  }
  const mill = g.scores?.corrugator;
  const [priceW, priceL] = custom && sheetSized ? [oline.sheetW, oline.sheetL] : [blank.w, blank.l];
  const diff = difficultyOf(inp);
  const job: PricedJob = {
    inp,
    R,
    settings: ctx.settings,
    pallet,
    machines: ticked,
    // A box of two sheets runs two blanks, and glues a joint on each.
    passes: (m) => (m.key === "gluing" ? diff : 1) * blanks,
    up: (m) => (m.basis === "sheet" ? oline.up : 1),
    stripDiff:
      dc && strippedByHand(inp.dcMachine) ? clamp(Math.round(num(inp.stripDiff)), 0, 4) : 0,
    handling: isLight(inp, R) ? R.smallRun.light : R.smallRun.heavy,
  };

  const cols = plan.map((c): BuiltColumn => {
    const { qty } = c;
    const actual = c.small ? smallLine : null;
    const [w, l] = actual ? [actual.sheetW, actual.sheetL] : [priceW, priceL];
    // The scores on one blank's width: a sheet of several across is slit between them.
    const millScores = mill?.length && blank.w > 0 && w < 2 * blank.w ? mill : undefined;
    const at = (msf: number): BoardPrice =>
      supplied
        ? { perMSF: 0, ok: true, manual: true, res: null, reason: "" }
        : boardPrice(ctx, inp, msf, w, l, millScores);
    const small = c.small ? smallBoardPrice(R, (qty * actualSqft) / 1000, at) : null;
    const msf = small?.msf ?? (c.bracket ?? qty * sqftBox) / 1000;
    const bp = small ?? at(msf);
    const res = bp.manual ? null : bp.res;
    if (!bp.ok) {
      warnings.push(
        `No board price (${bp.reason || "not found"}): type a $/MSF in the Board card.`,
      );
    }
    warnings.push(...(bp.res?.warnings ?? []));
    const perRun = (v: number) => (qty > 0 ? v / qty : 0);
    const sqftPc = c.small ? actualSqft : sqftBox;
    const supplierSetup = perRun(Math.max(0, num(res?.setupCharge)));
    // A custom no-trim sheet carries a one-time set-up, spread over the run.
    const customSetup =
      !supplied && st.padSheet && inp.padSheet.mode === "custom"
        ? perRun(num(R.padCustomSetup))
        : 0;
    // The supplier's charge for a small sheet, already in `perMSF`: said beside it.
    const smallSheet =
      (res?.adders ?? []).reduce((sum, a) => sum + (a.size ? num(a.perMSF) : 0), 0) *
      (num(res?.perMSF) > 0 ? bp.perMSF / num(res?.perMSF) : 1);
    const os = sheetOrder(actual ?? oline, qty);
    const col = pricedColumn(job, c, {
      sqftPc,
      msf,
      perMSF: bp.perMSF,
      supplierSetup,
      customSetup,
      insertOf: (boardCost) => (bp.ok ? insertChargeOf(res, boardCost) : 0),
      also: {
        ...(pr ? { ink: (sqftPc / 1000) * num(R.inkPerMSF) * colours * (coverage / 100) } : {}),
        ...(extrasCut.length
          ? {
              extras: extrasCut.reduce(
                (a, [, x]) => a + num(x.perPc) + perRun((num(x.setupMin) / 60) * jumboWages),
                0,
              ),
            }
          : {}),
      },
      customInk: perRun(customInkRun),
      printPct: print ? num(R.printMaterialPct) : 0,
      values: {
        ...(smallSheet > 0 ? { smallSheet } : {}),
        ...(customInkRun > 0 ? { customInk: perRun(customInkRun) } : {}),
        os_blank: actual ? null : os.sheets,
        os_small: actual ? os.sheets : null,
        tier: supplied
          ? CUSTOMER_BOARD_TEXT
          : bp.manual
            ? "your $/MSF"
            : res?.custom
              ? res.stockPartNo
                ? STOCK_COST_TEXT
                : CUSTOM_BOARD_TEXT
              : [res?.supplier, res?.tier?.label].filter((x) => x).join(" "),
        boardRule: supplied ? null : (small?.rule ?? null),
        boardSetup: supplierSetup + customSetup,
      },
      orderSheets: [os],
      unpriced: bp.ok ? undefined : bp.reason || "no price book prices it",
    });
    return { col, small: c.small, res };
  });

  const columns = cols.map((c) => c.col);
  const printLabel = coloursText(colours, pr?.inks);
  const rows: Array<CalcRow> = [
    tableRow("sqft", "Total sq ft", "int", { section: "Quantity" }),
    tableRow("qty", `${many[0]?.toUpperCase()}${many.slice(1)} required`, "int"),
    tableRow("os_blank", `Sheets to order: ${oline.label} ${orderLineText(oline)}`, "int"),
    ...(anySmall && smallLine
      ? [tableRow("os_small", `Sheets to order, small run: ${orderLineText(smallLine)}`, "int")]
      : []),
    tableRow("perMSF", "Material $/MSF", "money", { section: "Material" }),
    ...(columns.some((c) => c.values.boardRule)
      ? [tableRow("boardRule", "Small-run board price", "text")]
      : []),
    tableRow("material", `Material / ${one}${custom ? ` (sheet ÷ ${oline.up} up)` : ""}`),
    ...materialPartRows(columns),
    ...(columns.some((c) => c.values.insertCharge)
      ? [tableRow("insertCharge", INSERT_CHARGE_TEXT)]
      : []),
    ...priceRows(job, {
      anySmall,
      machineLabel: (m) =>
        m.label +
        (m.key === "gluing" ? ` ×${diff}` : "") +
        (m.key === "jumboprint" && pr ? ` (${printLabel})` : "") +
        (dc && m.key === inp.dcMachine
          ? ` (${intText(m.pcsPerHr)} sheets/hr ÷ ${oline.up} up${print ? `, ${printLabel}` : ""})`
          : ""),
      ink: pr ? [tableRow("ink", `Ink (${fixed(coverage, 1)}% coverage)`)] : [],
      extras: extrasCut.length
        ? [tableRow("extras", extrasCut.map(([k, x]) => x.label ?? k).join(", "))]
        : [],
      customInk:
        customInkRun > 0
          ? [
              tableRow(
                "customInk",
                `Custom ink set-up (${customInkCount} × ${money(num(R.customInkSetup))})`,
              ),
            ]
          : [],
      printAdd: print
        ? [
            tableRow(
              "printAdd",
              `Printing add-on (${fixed(num(R.printMaterialPct), 2)}% of material)`,
            ),
          ]
        : [],
      noPallets: opts.part === true,
    }),
  ];

  // Summary beside the table.
  const firstCol = (cols.find((c) => !c.small) ?? cols[0])?.col;
  const summary: Array<CalcResult["summary"][number]> = [];
  if (layout && layout.up > 0) {
    if (die) summary.push(...dieSheetSummary(die));
    else
      summary.push({
        label: dc ? "Pieces per sheet" : "Pads per sheet",
        value: `${layout.up} up (${layout.cols} × ${layout.rows}) on ${sizeText(oline.sheetW, oline.sheetL)}${
          inp.padSheet.mode === "stock" ? ` · trim ${layout.trimPct.toFixed(1)}%` : " · no trim"
        }`,
      });
  }
  if (g.dims) {
    const { id, od, flute } = g.dims;
    summary.push(
      { label: "Inside (ID)", value: `${dimsText(id.L, id.W, id.D)} in` },
      { label: "Outside (OD)", value: `${dimsText(od.L, od.W, od.D)} in · ${flute} flute` },
    );
  }
  summary.push(
    {
      label: "Blank (W × L)",
      value:
        sqftBox > 0
          ? `${dimsText(blank.w, blank.l)} in${blanks > 1 ? ` · ${blanks} sheets a ${one}` : ""}`
          : "—",
    },
    {
      label: `Sq ft / ${one}`,
      value: `${fixed(sqftBox, 3)}${custom ? ` (ordered sheet ÷ ${oline.up}${blanks > 1 ? ` × ${blanks}` : ""})` : ""}${
        anySmall && smallLine ? ` · small run ${fixed(actualSqft, 2)}` : ""
      }`,
    },
    { label: "Sheet to order", value: orderLineText(oline, firstCol?.orderSheets[0]?.sheets) },
    {
      label: "Board",
      value: `${boardLabel || "—"}${supplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`,
    },
  );
  if (firstCol && !supplied) {
    const { perMSF, tier } = firstCol.values;
    summary.push({
      label: "$/MSF",
      value: num(perMSF) > 0 ? `${money(num(perMSF))}${tier ? ` · ${tier}` : ""}` : "no price",
    });
  }
  if (!opts.part && sqftBlank > 0) {
    const ships = palletSummary(pallet, st);
    summary.push(...ships.summary);
    warnings.push(...ships.warnings);
  }
  const plates = pr
    ? oneTimeCharge(
        { key: "plates", label: "Printing plates", kind: "plates" },
        num(pr.plateCost),
        pr.toConfirm,
        pr.status,
      )
    : [];
  for (const p of plates) summary.push({ label: "Printing plates", value: oneTimeAmountText(p) });
  if (dc) summary.push({ label: "Cutting die", value: dieText(inp.die) });

  return {
    geometry: g,
    result: {
      columns,
      rows,
      summary,
      warnings: [...new Set(warnings)],
      nearBreaks: opts.plain ? [] : nearBreakList(inp, R, ctx, cols, sqftBox),
      oneTime: [...plates, ...(dc ? dieCharges(inp.die) : [])],
      alternatives: opts.plain ? [] : sheetAlternatives(inp, R, ctx, columns),
      ...(opts.part ? {} : { pallet }),
    },
  };
};

/** The one-time charge of a die: none for one named by its number alone, which they have. */
export const dieCharges = (die: CuttingDie): ReadonlyArray<OneTimeCharge> =>
  oneTimeCharge(
    { key: "die", label: "Cutting die", kind: "die" },
    die.cost,
    die.toConfirm,
    die.status,
  );

/** The job runs on a die they already have: it has a number and nothing is said of its cost. */
export const isExistingDie = (die: CuttingDie): boolean =>
  die.number !== "" && dieCharges(die).length === 0;

/** Nothing says what the die costs, or that there is one already. */
export const isDieUnsaid = (die: CuttingDie): boolean =>
  die.number === "" && dieCharges(die).length === 0;

/** What to say of a die cutter whose rate row is empty. */
export const noCutterRate = (cutter: DieCutter, table = "Boxes"): string =>
  `${DIE_CUTTER_LABELS[cutter]} die cutting has no rate, so the price leaves it out: enter its wage and speed on Quoting rates, under ${table}.`;

/** What the die comes to, for staff. */
export const dieText = (die: CuttingDie): string => {
  if (isExistingDie(die)) return `existing die ${die.number}: no charge`;
  const [charge] = dieCharges(die);
  if (!charge) return "enter the die cost";
  return `${die.number ? `die ${die.number}: ` : ""}${oneTimeAmountText(charge)}`;
};

/**
 * A quantity column within `settings.nearBreakPct` of the board book's next tier gets the
 * quantity that reaches it and the price there, so the editor can offer "Add n".
 */
const nearBreakList = (
  inp: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
  cols: ReadonlyArray<BuiltColumn>,
  sqftBox: number,
): ReadonlyArray<NearBreak> => {
  if (inp.columns.mode !== "qty" || num(inp.msfOverride) > 0 || !(sqftBox > 0)) return [];
  const { one, many } = BOX_STYLES[inp.style];
  const pct = num(ctx.settings.nearBreakPct) || 15;
  const have = new Set(inp.columns.values.map(num));
  const out: Array<NearBreak> = [];
  for (const { col, small, res } of cols) {
    if (small || !res?.ok || !res.tier || !res.nextTier) continue;
    const min = num(res.nextTier.minMsf);
    const msf = num(col.msf);
    if (!(min > msf + 1e-9) || (min - msf) / min > pct / 100) continue;
    const qty = ceilInt((min * 1000) / sqftBox);
    if (have.has(qty)) continue;
    have.add(qty);
    const columns = { mode: "qty", values: [qty] } as const;
    const [sub] = calcBoxes({ ...inp, columns }, R, ctx, { plain: true }).result.columns;
    const price = sub?.pricePerPc ?? 0;
    out.push({
      columnKey: col.key,
      qty,
      pricePerPc: price,
      note: `${intText(col.qty)} ${many} is close to ${res.supplier ? `${res.supplier}'s ` : "the "}${res.nextTier.label} break: ${intText(qty)} (+${intText(qty - col.qty)}) reach it at ${unitPriceText(price)}/${one} vs ${unitPriceText(col.pricePerPc)}.`,
    });
  }
  return out;
};

/** The other sheet choice (stock with trim vs custom no-trim), where it is cheaper. */
const sheetAlternatives = (
  inp: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
  columns: ReadonlyArray<CalcColumn>,
): ReadonlyArray<Alternative> => {
  if (!BOX_STYLES[inp.style].padSheet || inp.padSheet.mode === "manual") return [];
  const other = inp.padSheet.mode === "custom" ? "stock" : "custom";
  // The number out is the estimator's, so no stock sheet is suggested in its place.
  if (inp.dieSheet && other === "stock") return [];
  const lay = padLayout(inp, other, R);
  if (!(lay.up > 0)) return [];
  if (other === "custom" && lay.trimPct < 0.01 && padLayout(inp, "stock", R).trimPct < 0.01)
    return [];
  const padSheet = { ...inp.padSheet, mode: other } as const;
  const sub = calcBoxes({ ...inp, padSheet }, R, ctx, { plain: true }).result.columns;
  const pairs = columns.flatMap((own, i) => {
    const there = sub[i];
    return there ? [{ own, there: there.pricePerPc }] : [];
  });
  if (!pairs.some(({ own, there }) => (own.pricePerPc - there) * own.qty > 0.005)) return [];
  const size = sizeText(lay.sheetW, lay.sheetL);
  return [
    {
      key: `sheet-${other}`,
      label:
        other === "stock"
          ? `Stock ${size} sheet (${lay.up} up, trim ${lay.trimPct.toFixed(1)}%)`
          : lay.die
            ? `Custom ${size} sheet, ${trimText(lay.die)} trim (${lay.up} out)`
            : `Custom ${size} sheet, no trim (${lay.up} up)`,
      pricePerPc: Object.fromEntries(pairs.map(({ own, there }) => [own.key, there])),
      patch: { padSheet },
    },
  ];
};
