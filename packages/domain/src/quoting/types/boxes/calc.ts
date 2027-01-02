import type { BoardSpec, QuotingSettingsValue } from "../../../Quote.ts";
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
import { blankFitsSheet, sheetTooSmallText } from "../../over-layout.ts";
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
import { dieFits, dieSheetSummary, trimText } from "./die-sheet.ts";
import {
  type Blank,
  BOX_STYLES,
  blankInUse,
  blanksPerBox,
  blanksUp,
  cutFromStock,
  DIE_CUTTER_LABELS,
  type Dims,
  dieLayoutOf,
  dimsOf,
  fluteNotListed,
  isDw,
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
import { boxPallet, loadText, perPalletText, shipsText } from "./shipping.ts";

/**
 * The box engine's calculation, a port of rl-erp legacy/js/templates/boxpad.js `calc()`
 * (current rounds). Per column: board $/MSF from the price books at the column's MSF (or the
 * manual $/MSF), material = $/MSF × sq ft per box ÷ 1000 × waste (+ board set-up and custom
 * sheet set-up ÷ qty), small-run handling, each ticked machine's $/pc (gluing × difficulty,
 * sheet machines ÷ number up), set-up charges ÷ qty, ink by coverage, custom ink set-up ÷ qty
 * (RL One only), extras, then
 * price = cost ÷ (1 − GP) + print add-on (% of material) + count & band.
 *
 * rl-erp's jumbo.xlsm applied the printing add-on only in its small-run column (a cell slip in
 * D37:H37); rl-erp, and this port, apply it to every column, as the contract says the sheet means.
 */

// ---------------------------------------------------------------------------------------
// Text

const fixedFormats = new Map<number, Intl.NumberFormat>();
export const fixed = (v: number, dp: number) => {
  let nf = fixedFormats.get(dp);
  if (!nf) {
    nf = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 0, maximumFractionDigits: dp });
    fixedFormats.set(dp, nf);
  }
  return nf.format(v);
};
const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const money = (v: number) => `$${money2Format.format(v)}`;
const dimsText3 = (d: Dims) => [d.L, d.W, d.D].map(inchesText).join(" × ");
export const sizeText = (w: number, l: number) =>
  w > 0 && l > 0 ? `${inchesText(w)} × ${inchesText(l)}` : "—";
const upText = (u: number) =>
  `${Math.abs(u - Math.round(u)) < 1e-9 ? String(Math.round(u)) : String(Math.round(u * 100) / 100)} up`;
/** "12.1875 × 37.75 · 1 up → 1,030" (rl-erp sheetOrder.text). */
export const orderLineText = (line: SheetLine, sheets?: number | null) =>
  `${sizeText(line.sheetW, line.sheetL)} · ${upText(line.up)}${sheets == null ? "" : ` → ${intText(sheets)}`}`;
export const scoreText = (sl: ScoreLayout | null) =>
  sl?.corrugator.length ? sl.corrugator.map(inchesText).join(" – ") : "none";

// ---------------------------------------------------------------------------------------
// Board

/** Small-run handling rule: SW under 32 ECT is light (rl-erp reads the grade's ECT). */
const ectOf = (spec: BoardSpec): number => {
  const g = String(spec.grade ?? "");
  let m = g.match(/ECT\s*(\d+)/i) ?? g.match(/^(\d+)\s*ECT/i);
  if (m) return Number(m[1]);
  m = g.match(/(\d+)\s*#/);
  if (m) {
    const b = Number(m[1]);
    return b < 150
      ? 23
      : b < 175
        ? 26
        : b < 200
          ? 29
          : b < 250
            ? 32
            : b < 275
              ? 40
              : b < 350
                ? 44
                : 55;
  }
  return 32;
};
const isLight = (spec: BoardSpec, R: BoxesRates) => {
  if (String(spec.wall).toUpperCase() === "DW") return false;
  if (R.smallRun.rule === "wall") return true;
  return ectOf(spec) < 32;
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
  spec: BoardSpec,
  override: number | null,
  msf: number,
  w: number,
  l: number,
  millScores?: ReadonlyArray<number>,
): BoardPrice => {
  const sp: BoardSpec =
    w > 0 && l > 0
      ? { ...spec, sheetW: r3(w), sheetL: r3(l), ...(millScores ? { millScores } : {}) }
      : spec;
  let res: BoardResolution | null = null;
  let reason = "";
  try {
    res = ctx.board.resolve(sp, Math.max(0, msf));
    if (res.ok && !(num(res.perMSFCAD) > 0)) {
      reason = res.reason ?? "Price book returned $0/MSF";
      res = { ...res, ok: false, reason };
    } else if (!res.ok) reason = res.reason ?? "not found";
  } catch (e) {
    reason = `Board pricing error: ${String(e)}`;
  }
  // A board typed on the quote carries its own price: an older typed $/MSF was for another board.
  const ov = spec.custom ? 0 : num(override);
  if (ov > 0) return { perMSF: ov, ok: true, manual: true, res, reason };
  const ok = !!res?.ok;
  return { perMSF: ok && res ? num(res.perMSFCAD) : 0, ok, manual: false, res, reason };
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

// ---------------------------------------------------------------------------------------
// Geometry for a quote

export interface BoxGeometry {
  /** The inputs with the style applied. */
  readonly inp: BoxesInputs;
  readonly rates: BoxesRates;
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
  readonly hasActual: boolean;
  /** Small runs: the actual sheet ÷ amount per sheet (else sqftBox). */
  readonly actualSqft: number;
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
  const auto = x.auto !== false;
  const overs =
    x.oversPct === null ? Math.max(0, num(settings.oversPct)) : Math.max(0, num(x.oversPct));
  const orderLine: SheetLine = {
    key: "blank",
    label: st.padSheet ? (st.dieCut ? "Die-cut sheet" : "Pad sheet") : "Box blank",
    sheetW: auto ? blank.w : num(x.sheetW),
    sheetL: auto ? blank.l : num(x.sheetL),
    up: Math.max(1, Math.round(num(x.up) || 1)),
    piecesPerUnit: blanks,
    oversPct: overs,
    boardLabel,
    pieceSqft: sqftBlank,
  };
  const osqft = (orderLine.sheetW * orderLine.sheetL) / 144;
  const customSheet = !auto || orderLine.up !== 1;
  const sqftBox = blanks * (customSheet && osqft > 0 ? osqft / orderLine.up : sqftBlank);
  const aW = num(inp.actualW);
  const aL = num(inp.actualL);
  const per = num(inp.perSheet);
  const hasActual = per > 0 && aW * aL > 0;
  const actualSqft = hasActual ? ((aW * aL) / 144 / per) * blanks : sqftBox;
  const smallLine: SheetLine | null = hasActual
    ? {
        key: "small",
        label: "Small run (actual sheet)",
        sheetW: aW,
        sheetL: aL,
        up: per || 1,
        piecesPerUnit: blanks,
        oversPct: overs,
        boardLabel,
      }
    : null;
  const layout =
    st.padSheet && inp.padSheet.mode !== "manual"
      ? padLayout(inp, inp.padSheet.mode === "custom" ? "custom" : "stock", R)
      : null;
  // Worked out from the sizes, on the worked-out blank; a size set by hand keeps them, and
  // the scores in use are checked against it.
  const workedOutScores = scoreLayout(inp, blank.manual ? { ...blank, ...blank.manual } : blank);
  const inUse = withScoreOverride(workedOutScores, inp.scoreOverride);
  return {
    inp,
    rates: R,
    blank,
    sqftBlank,
    blanks,
    orderLine,
    customSheet,
    sqftBox,
    hasActual,
    actualSqft,
    smallLine,
    dims: usesAllow(inp) ? dimsOf(inp, R) : null,
    scores:
      inUse && blank.manual
        ? { ...inUse, width: round16(blank.w), length: round16(blank.l), blankManual: true }
        : inUse,
    workedOutScores,
    layout,
  };
};

// ---------------------------------------------------------------------------------------
// Machines in use

/** The rate table's machines, costed, with this quote's print and die-cut adjustments. */
export const quoteMachines = (
  inp: BoxesInputs,
  R: BoxesRates,
  settings: QuotingSettingsValue,
): ReadonlyArray<MachineCost> => {
  const st = BOX_STYLES[inp.style];
  const priced = pricesPrint(inp);
  const colours = priced ? printColours(inp.print) : 0;
  const perColourHrs = (colours * num(R.printSetupMinPerColour)) / 60;
  const dcPrinted = st.dieCut && inp.dcPrinted && !strippedByHand(inp.dcMachine) && priced;
  return R.machines.map((m) => {
    if (priced && m.key === "jumboprint" && inp.machines.jumboprint) {
      // Round 9: set-up per colour, ink by coverage instead of ink $/hr.
      return machineCalc({ ...m, ink: 0, setupHrs: perColourHrs }, settings);
    }
    if (st.dieCut && m.key === inp.dcMachine) {
      // Round 15: the cutter runs sheets, at its DW speed on double wall; printing adds set-up per colour.
      return machineCalc(
        {
          ...m,
          basis: "sheet",
          pcsPerHr: isDw(inp) && num(m.pcsPerHrDW) > 0 ? num(m.pcsPerHrDW) : num(m.pcsPerHr),
          setupHrs: num(m.setupHrs) + (dcPrinted ? perColourHrs : 0),
        },
        settings,
      );
    }
    return machineCalc(m, settings);
  });
};

/** "Set-up charge (Jumbo printing $45.00, Gluing $30.00 a run)": whose it is, small runs more. */
export const setupLabel = (machines: ReadonlyArray<MachineCost>): string => {
  const said = machines.filter((m) => m.setup > 0).map((m) => `${m.label} ${money(m.setup)}`);
  return said.length === 0 ? "Set-up charge" : `Set-up charge (${said.join(", ")} a run)`;
};

// ---------------------------------------------------------------------------------------
// Calc

export interface PlanColumn {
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
  const c = inp.columns;
  const out: Array<PlanColumn> = [];
  if (c.mode === "qty") {
    const uniq = [...new Set(c.values.map((x) => Math.round(num(x))).filter((x) => x > 0))].sort(
      (a, b) => a - b,
    );
    for (const qty of uniq) {
      out.push({
        key: `q${qty}`,
        label: columnLabel("qty", qty),
        qty,
        small: qty * sqftBox < R.smallSqft,
        bracket: null,
      });
    }
    return out;
  }
  const uniq = [...new Set(c.values.map(num).filter((x) => x > 0))].sort((a, b) => a - b);
  if (c.small?.show !== false) {
    out.push({
      key: "small",
      label: `<${intText(R.smallSqft)} sq ft`,
      qty: Math.max(1, Math.round(num(c.small?.qty) || 20)),
      small: true,
      bracket: null,
    });
  }
  for (const S of uniq) {
    out.push({
      key: `s${S}`,
      label: columnLabel("sqft", S),
      qty: sqftBox > 0 ? ceilInt(S / sqftBox) : 0,
      small: false,
      bracket: S,
    });
  }
  return out;
};

/** Truck freight on one piece: over the order quantity typed, else the trucks the quantity takes. */
export const freightPerPiece = (
  fr: BoxesInputs["freight"],
  qty: number,
  perTruck: number,
): number => {
  const truck = num(fr.truck);
  const orderQty = num(fr.orderQty);
  if (!(qty > 0 && truck > 0)) return 0;
  if (orderQty > 0) return truck / orderQty;
  return perTruck > 0 ? (Math.ceil(qty / perTruck) * truck) / qty : truck / qty;
};

/** The table's pallets and truck loads, for a pallet with a quantity on it. */
export const palletRows = (pallet: PalletFacts): ReadonlyArray<CalcRow> => [
  {
    key: "pallets",
    label: `Pallets (${intText(pallet.perPallet)} per pallet)`,
    fmt: "int",
    section: "Shipping",
  },
  {
    key: "truckLoads",
    label: `Truck loads (${intText(pallet.perTruck)} a truck)`,
    fmt: "num",
  },
];

/** How the job ships, for the summary, and what to check about it. */
export const palletSummary = (
  pallet: PalletFacts,
  one: string,
  many: string,
): {
  readonly summary: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly warnings: ReadonlyArray<string>;
} => {
  const on = pallet.perPallet > 0;
  const t = pallet.truck;
  return {
    summary: [
      {
        label: "Per pallet",
        value: on
          ? `${perPalletText(pallet)} · ${shipsText(pallet)} · load ${loadText(pallet)}`
          : "—",
      },
      ...(on
        ? [
            {
              label: "Truck",
              value: `${intText(t.pallets)} pallets (${t.across} across × ${t.along}${t.high > 1 ? ` × ${t.high} high` : ""}) · ${intText(pallet.perTruck)} ${many} a truck`,
            },
          ]
        : []),
    ],
    warnings:
      pallet.load.oversize && !pallet.typed
        ? [
            `The ${one} ships ${inchesText(pallet.piece.w)} × ${inchesText(pallet.piece.l)}, bigger than the ${inchesText(pallet.load.pallet.w)} × ${inchesText(pallet.load.pallet.l)} pallet with ${inchesText(pallet.load.allowed)} overhang: worked out at one a layer. Check the pallet or type the quantity per pallet.`,
          ]
        : [],
  };
};

interface Built {
  readonly result: CalcResult;
  readonly geometry: BoxGeometry;
  readonly cols: ReadonlyArray<{
    readonly col: CalcColumn;
    readonly small: boolean;
    readonly res: BoardResolution | null;
  }>;
}

export interface BoxCalcOptions {
  /** Work out near price breaks (each is another calculation). */
  readonly near?: boolean;
  /** Price the other sheet choice for pads and die cut. */
  readonly alt?: boolean;
  /**
   * Work out the quantity per pallet when none is typed, with the pallet rows, summary and
   * warnings (default on). A laminated box's pieces turn it off: the piece is not what ships.
   */
  readonly pallet?: boolean;
}

export const calcBoxes = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
  opts: BoxCalcOptions = {},
): Built => {
  const S = ctx.settings;
  const boardLabel = ctx.board.label(inputs.board);
  const g = boxGeometry(inputs, R, S, boardLabel);
  const inp = g.inp;
  const st = BOX_STYLES[inp.style];
  const one = st.one;
  const unitWord = st.many;
  const warnings: Array<string> = [];
  const M = quoteMachines(inp, R, S);
  const blank = g.blank;
  const pr = pricesPrint(inp) ? inp.print : null;
  const colours = pr ? printColours(pr) : 0;
  const coverage = pr ? clamp(num(pr.coverage), 0, 100) : 0;
  const dc = st.dieCut;
  const byHand = strippedByHand(inp.dcMachine);
  const dcPrinted = dc && inp.dcPrinted && !byHand && !!pr;
  const stripDiff = dc && byHand ? clamp(Math.round(num(inp.stripDiff)), 0, 4) : 0;
  const onJumbo = !!(inp.machines.jumbo || inp.machines.jumboprint);
  const extrasOn: Readonly<Record<string, boolean>> = st.extras ? inp.extras : {};
  const extraKeys = Object.keys(R.extras).filter(
    (k) => extrasOn[k] && (!R.extras[k]?.jumboOnly || onJumbo),
  );
  if (Object.keys(R.extras).some((k) => extrasOn[k] && R.extras[k]?.jumboOnly && !onJumbo)) {
    warnings.push(
      "Handholes are cut on the Jumbo: tick Jumbo plain or Jumbo printing to price them.",
    );
  }
  const extraSetupRate = M.find((m) => m.key === "jumbo")?.totalWages ?? 0;
  // A laminated box's pieces can take their size from the blank: the box says what it needs.
  const missing = opts.pallet === false ? null : missingBoxSize(inp);
  if (missing !== null) {
    warnings.push(`Enter the ${missing} of the box: it is priced and described without.`);
  } else if (!(g.sqftBlank > 0)) {
    warnings.push("Enter the length and width to work out the blank.");
  }
  // Styles laid out by formula only stack by the board's thickness.
  const flute = usesAllow(inp)
    ? fluteNotListed(inp, R, "the blank")
    : opts.pallet === false
      ? null
      : fluteNotListed(inp, R, "the stack height");
  if (flute !== null) warnings.push(flute);
  const scoresOff = scoreOverrideMismatch(g.scores);
  if (scoresOff) warnings.push(scoresOff);
  const oline = g.orderLine;
  const osqft = (oline.sheetW * oline.sheetL) / 144;
  const custom = g.customSheet;
  const sqftBox = g.sqftBox;
  const blanks = g.blanks;
  const supplied = inp.boardSupplied === true;
  if (custom && !(osqft > 0)) {
    warnings.push("Enter the sheet size to order: costing uses the blank until you do.");
  }
  const die = g.layout?.die;
  const onStock = cutFromStock(inp);
  const sheet = { w: oline.sheetW, l: oline.sheetL };
  // A sheet laid out for a die is made to the die, or its own warning says it is too small.
  const tooSmall = onStock
    ? osqft > 0 && g.sqftBlank > 0 && blanksUp(blank, sheet.w, sheet.l) === 0
    : custom && !die && !blankFitsSheet(blank, sheet, st.padSheet);
  // A chosen stock sheet that none come off leaves the sheet to order as it was before. A custom one
  // is then cut to the piece itself.
  const { piece, stock: from } = g.layout ?? {};
  const noneOut =
    inp.padSheet.mode === "stock" &&
    !die &&
    g.layout?.up === 0 &&
    piece &&
    from &&
    piece.w * piece.l * from.sheetW * from.sheetL > 0;
  // A typed finished size is a die whose pieces nest, so they need less than side by side.
  if (noneOut) {
    warnings.push(sheetTooSmallText(piece, { w: from.sheetW, l: from.sheetL }, true));
  } else if (tooSmall) warnings.push(sheetTooSmallText(blank, sheet, onStock));
  else if (custom && osqft > 0 && !die?.typed && sqftBox / blanks + 1e-9 < g.sqftBlank) {
    warnings.push(
      `The ordered sheet ÷ number up (${fixed(sqftBox / blanks, 2)} sq ft) is smaller than the blank (${fixed(g.sqftBlank, 2)} sq ft): check the sheet size and number up.`,
    );
  }
  const asked = dieLayoutOf(inp, R);
  if (
    asked &&
    inp.padSheet.mode === "stock" &&
    osqft > 0 &&
    !dieFits(asked, oline.sheetW, oline.sheetL)
  ) {
    const bare = dieFits(
      { ...asked, sheetW: asked.finishedW, sheetL: asked.finishedL },
      oline.sheetW,
      oline.sheetL,
    );
    warnings.push(
      bare
        ? `The stock sheet leaves less trim than the ${trimText(asked)} asked for: ${trimText(die ?? asked)} on a ${sizeText(oline.sheetW, oline.sheetL)} sheet.`
        : `The die (${sizeText(asked.finishedW, asked.finishedL)} finished size) doesn't fit on the ${sizeText(oline.sheetW, oline.sheetL)} stock sheet: cut fewer out or choose another sheet.`,
    );
  }
  const actualSqft = g.actualSqft;
  const diff = difficultyOf(inp);
  const quoteGp = clamp(num(inp.gpPct), 0, 95);
  const ticked = M.filter((m) => inp.machines[m.key]);
  if (dc) {
    const cutter = ticked.find((m) => m.key === inp.dcMachine);
    if (cutter && !(cutter.hourly > 0 && num(cutter.pcsPerHr) > 0)) {
      warnings.push(noCutterRate(inp.dcMachine));
    }
    const tooBig = sheetTooBig(
      { w: oline.sheetW, l: oline.sheetL },
      largestSheet(ctx.machines, M.find((m) => m.key === inp.dcMachine)?.machineCode),
      DIE_CUTTER_LABELS[inp.dcMachine],
    );
    if (tooBig) warnings.push(tooBig);
    if (g.sqftBlank > 0 && isDieUnsaid(inp.die)) warnings.push(dieNotSaid());
  }
  for (const m of ticked) {
    // "To be decided" is never priced, and the die cutter is said above.
    if (m.key === "tbd" || (dc && m.key === inp.dcMachine)) continue;
    if (!(m.hourly > 0 && num(m.pcsPerHr) > 0)) warnings.push(noMachineRate(m.label));
  }
  const light = isLight(inp.board, R);
  const print = !!inp.machines.jumboprint || dcPrinted;
  // Custom inks, $ for the run. The small-run set-up multiplier is for machine time, not ink.
  const customInkCount = pr && print ? customInks(pr) : 0;
  const customInkRun = customInkCount * Math.max(0, num(R.customInkSetup));
  const fr = inp.freight;
  // Pallets per truck lay the loaded pallets on the trailer floor (shipping.ts), not rl-erp's
  // ⌊truck length ÷ blank width⌋ × 2: a deliberate departure (docs/quoting.md, "Pallets and
  // trucks"). The freight per piece formula is rl-erp's.
  const showPallet = opts.pallet !== false;
  const pallet = boxPallet(inp, blank, R, { auto: showPallet });
  const perPallet = pallet.perPallet;
  const boxesPerTruck = pallet.perTruck;
  const truck = num(fr.truck);
  const usdSell = num(S.usdSell) > 0 ? num(S.usdSell) : 1;

  const plan = planColumns(inp, sqftBox, R);
  const padMode = st.padSheet && !dc;
  if (plan.some((c) => c.small) && !g.hasActual && !padMode && !dc && !onStock) {
    warnings.push("No actual sheet size for small runs: using the calculated blank.");
  }
  // Round 24: a typed small-run sheet smaller than the blank under-prices the small runs.
  if (
    plan.some((c) => c.small) &&
    g.hasActual &&
    !padMode &&
    !dc &&
    g.sqftBlank > 0 &&
    actualSqft / blanks + 1e-9 < g.sqftBlank * 0.98
  ) {
    warnings.push(
      `The small-run sheet (${inchesText(num(inp.actualW))} × ${inchesText(num(inp.actualL))}, ${num(inp.perSheet)} per sheet = ${fixed(actualSqft / blanks, 2)} sq ft a ${blanks > 1 ? "blank" : one}) is smaller than the blank (${fixed(g.sqftBlank, 2)} sq ft): check the actual sheet size.`,
    );
  }
  const smallLine = g.smallLine;
  const upN = Math.max(1, num(oline.up) || 1);
  const boardWarn = new Set<string>();
  // The scores on one blank's width: a sheet of several across is slit between them.
  const millOn = (sheetW: number) =>
    g.scores && g.scores.corrugator.length > 0 && blank.w > 0 && sheetW < 2 * blank.w
      ? g.scores.corrugator
      : undefined;
  const [priceW, priceL] = custom && osqft > 0 ? [oline.sheetW, oline.sheetL] : [blank.w, blank.l];

  const cols = plan.map((c) => {
    const qty = c.qty;
    const gp = clamp(breakGp(inp.gpByCol, c.key, quoteGp), 0, 95);
    const [w, l] = c.small && g.hasActual ? [num(inp.actualW), num(inp.actualL)] : [priceW, priceL];
    const at = (msf: number): BoardPrice =>
      supplied
        ? { perMSF: 0, ok: true, manual: true, res: null, reason: "" }
        : boardPrice(ctx, inp.board, inp.msfOverride, msf, w, l, millOn(w));
    const small = c.small ? smallBoardPrice(R, (qty * actualSqft) / 1000, at) : null;
    const msf = small?.msf ?? (c.bracket !== null ? c.bracket / 1000 : (qty * sqftBox) / 1000);
    const bp = small ?? at(msf);
    if (!bp.ok)
      boardWarn.add(
        `No board price (${bp.reason || "not found"}): type a $/MSF in the Board card.`,
      );
    for (const w of bp.res?.warnings ?? []) boardWarn.add(String(w));
    const perMSF = bp.perMSF;
    const sqftPc = c.small ? actualSqft : sqftBox;
    // Round 12: a custom no-trim sheet carries a one-time set-up, spread over the run.
    const customSetup =
      !supplied && st.padSheet && inp.padSheet.mode === "custom" && qty > 0
        ? num(R.padCustomSetup) / qty
        : 0;
    const supplierSetup =
      !bp.manual && bp.res && num(bp.res.setupCharge) > 0 && qty > 0
        ? num(bp.res.setupCharge) / qty
        : 0;
    const boardSetup = supplierSetup + customSetup;
    const boardNet = (perMSF * sqftPc) / 1000;
    const boardPc = boardNet * (c.small ? R.wasteSmall : R.wasteNormal);
    const material = boardPc + boardSetup;
    // The supplier's insert charge, when ticked: once an order, on the board it buys.
    const insert = !bp.manual && bp.ok && qty > 0 ? insertChargeOf(bp.res, boardPc * qty) / qty : 0;
    const handling = c.small && qty > 0 ? (light ? R.smallRun.light : R.smallRun.heavy) / qty : 0;
    const values: Record<string, number | string | null> = {};
    let machines = 0;
    for (const m of ticked) {
      // A box of two sheets runs two blanks, and glues a joint on each.
      const v =
        (m.perPc * (m.key === "gluing" ? diff : 1) * blanks) / (m.basis === "sheet" ? upN : 1);
      values[`m_${m.key}`] = v;
      machines += v;
    }
    if (stripDiff > 0) {
      const v = num(R.stripPerPc) * stripDiff;
      values.strip = v;
      machines += v;
    }
    const setup =
      qty > 0 ? ticked.reduce((a, m) => a + (c.small ? m.setupSmall : m.setup), 0) / qty : 0;
    if (pr && print) {
      const v = (sqftPc / 1000) * num(R.inkPerMSF) * colours * (coverage / 100);
      values.ink = v;
      machines += v;
    }
    if (extraKeys.length) {
      const v = extraKeys.reduce((a, k) => {
        const x = R.extras[k];
        if (!x) return a;
        return a + num(x.perPc) + (qty > 0 ? ((num(x.setupMin) / 60) * extraSetupRate) / qty : 0);
      }, 0);
      values.extras = v;
      machines += v;
    }
    const customInkPc = qty > 0 ? customInkRun / qty : 0;
    if (customInkRun > 0) values.customInk = customInkPc;
    const production = machines + setup + customInkPc;
    const cost = material + insert + handling + production;
    const printAdd = print ? (material * num(R.printMaterialPct)) / 100 : 0;
    const band = st.padSheet && !dc && inp.band ? num(R.bandPerPc) : 0;
    const price = qty > 0 ? cost / (1 - gp / 100) + printAdd + band : 0;
    const freightPc = freightPerPiece(fr, qty, boxesPerTruck);
    let hrs = 0;
    for (const m of ticked) {
      if (m.hourly > 0 && num(m.pcsPerHr) > 0) {
        hrs +=
          num(m.setupHrs) +
          (qty * blanks * (m.key === "gluing" ? diff : 1)) /
            (m.basis === "sheet" ? upN : 1) /
            num(m.pcsPerHr);
      }
    }
    const line = c.small && smallLine ? smallLine : oline;
    const os = sheetOrder(line, qty);
    const tier = supplied
      ? CUSTOMER_BOARD_TEXT
      : bp.manual
        ? "your $/MSF"
        : bp.res?.custom
          ? bp.res.stockPartNo
            ? STOCK_COST_TEXT
            : CUSTOM_BOARD_TEXT
          : [bp.res?.supplier, bp.res?.tier?.label].filter((x) => x).join(" ");
    // Supplier's charge for a small sheet, already in `perMSF`: said beside it.
    const smallSheet = bp.manual
      ? 0
      : (bp.res?.adders ?? []).reduce((sum, a) => sum + (a.size ? num(a.perMSF) : 0), 0) *
        (bp.res && num(bp.res.perMSF) > 0 ? perMSF / num(bp.res.perMSF) : 1);
    Object.assign(values, {
      ...(smallSheet > 0 ? { smallSheet } : {}),
      sqft: c.bracket ?? qty * sqftPc,
      qty,
      os_blank: c.small && smallLine ? null : os.sheets,
      os_small: c.small && smallLine ? os.sheets : null,
      perMSF,
      tier,
      boardRule: supplied ? null : (small?.rule ?? null),
      material,
      ...(insert > 0 ? { insertCharge: insert } : {}),
      handling,
      setup,
      production,
      costPerPc: cost,
      gp,
      printAdd,
      band: band || null,
      pricePerPc: price,
      freightPc,
      priceFreight: price + freightPc,
      usd: price / usdSell,
      usdFreight: (price + freightPc) / usdSell,
      total: price * qty,
      labourHrs: hrs,
      boardSetup,
      ...materialParts({ board: boardNet, waste: boardPc - boardNet, supplierSetup, customSetup }),
      // Not prices: how many pallets and truck loads the column's quantity takes.
      pallets: perPallet > 0 && qty > 0 ? ceilInt(qty / perPallet) : null,
      truckLoads: boxesPerTruck > 0 && qty > 0 ? qty / boxesPerTruck : null,
    });
    const col: CalcColumn = {
      key: c.key,
      label: c.label,
      qty,
      sqft: c.bracket ?? qty * sqftPc,
      msf,
      costPerPc: cost,
      pricePerPc: price,
      total: price * qty,
      marginPct: marginOf(price, cost),
      gpPct: gp,
      labourHrs: hrs,
      values,
      orderSheets: [os],
      ...(bp.ok ? {} : { unpriced: bp.reason || "no price book prices it" }),
    };
    return { col, small: c.small, res: bp.manual ? null : bp.res };
  });
  for (const w of boardWarn) warnings.push(w);

  // Bottom table rows, in rl-erp's order.
  const anySmall = cols.some((c) => c.small);
  const ruled = cols.some((c) => c.col.values.boardRule);
  const rows: Array<CalcRow> = [
    { key: "sqft", label: "Total sq ft", fmt: "int", section: "Quantity" },
    { key: "qty", label: `${unitWord[0]?.toUpperCase()}${unitWord.slice(1)} required`, fmt: "int" },
    {
      key: "os_blank",
      label: `Sheets to order: ${oline.label} ${sizeText(oline.sheetW, oline.sheetL)} · ${upText(oline.up)}`,
      fmt: "int",
    },
  ];
  if (anySmall && smallLine) {
    rows.push({
      key: "os_small",
      label: `Sheets to order, small run: ${orderLineText(smallLine)}`,
      fmt: "int",
    });
  }
  rows.push(
    { key: "perMSF", label: "Material $/MSF", fmt: "money", section: "Material" },
    ...(ruled ? [{ key: "boardRule", label: "Small-run board price", fmt: "text" as const }] : []),
    {
      key: "material",
      label: custom ? `Material / ${one} (sheet ÷ ${oline.up} up)` : `Material / ${one}`,
      fmt: "money4",
    },
    ...materialPartRows(cols.map((c) => c.col)),
  );
  if (cols.some((c) => c.col.values.insertCharge))
    rows.push({ key: "insertCharge", label: INSERT_CHARGE_TEXT, fmt: "money4" });
  if (anySmall)
    rows.push({
      key: "handling",
      label: `Small-run handling (${money(light ? R.smallRun.light : R.smallRun.heavy)} a run)`,
      fmt: "money4",
    });
  let first = true;
  const printLabel = coloursText(colours, pr?.inks);
  for (const m of ticked) {
    const label =
      m.label +
      (m.key === "gluing" ? ` ×${diff}` : "") +
      (m.key === "jumboprint" && pr ? ` (${printLabel})` : "") +
      (dc && m.key === inp.dcMachine
        ? ` (${intText(m.pcsPerHr)} sheets/hr ÷ ${upN} up${dcPrinted ? `, ${printLabel}` : ""})`
        : "");
    rows.push({
      key: `m_${m.key}`,
      label,
      fmt: "money4",
      ...(first ? { section: "Production" } : {}),
      ...(m.hourly > 0 ? {} : { hint: "no rate" }),
    });
    first = false;
  }
  if (stripDiff > 0)
    rows.push({ key: "strip", label: `Hand stripping (difficulty ${stripDiff})`, fmt: "money4" });
  if (pr && print)
    rows.push({ key: "ink", label: `Ink (${fixed(coverage, 1)}% coverage)`, fmt: "money4" });
  if (st.padSheet && !dc && inp.band) {
    rows.push({ key: "band", label: "Count & band (added to price)", fmt: "money4" });
  }
  if (extraKeys.length) {
    rows.push({
      key: "extras",
      label: extraKeys.map((k) => R.extras[k]?.label ?? k).join(", "),
      fmt: "money4",
    });
  }
  rows.push(
    { key: "setup", label: setupLabel(ticked), fmt: "money4" },
    ...(customInkRun > 0
      ? [
          {
            key: "customInk",
            label: `Custom ink set-up (${customInkCount} × ${money(num(R.customInkSetup))})`,
            fmt: "money4" as const,
          },
        ]
      : []),
    { key: "production", label: `Production / ${one}`, fmt: "money4" },
    {
      key: "costPerPc",
      label: `Total cost / ${one}`,
      fmt: "money4",
      strong: true,
      section: "Price",
    },
    { key: "gp", label: "Gross profit", fmt: "pct" },
  );
  if (print)
    rows.push({
      key: "printAdd",
      label: `Printing add-on (${fixed(num(R.printMaterialPct), 2)}% of material)`,
      fmt: "money4",
    });
  rows.push({ key: "pricePerPc", label: "Selling price", fmt: "money4", strong: true });
  if (truck > 0) rows.push({ key: "priceFreight", label: "Including freight", fmt: "money4" });
  rows.push({ key: "usd", label: "US$ selling price", fmt: "money4" });
  if (truck > 0) rows.push({ key: "usdFreight", label: "US$ incl. freight", fmt: "money4" });
  rows.push(
    { key: "total", label: "Total $", fmt: "money", strong: true },
    { key: "labourHrs", label: "Labour hrs", fmt: "num" },
  );
  if (showPallet && perPallet > 0) {
    rows.push(...palletRows(pallet));
  }

  // Summary beside the table.
  const firstCol = cols.find((c) => !c.small) ?? cols[0];
  const summary: Array<{ label: string; value: string }> = [];
  if (st.padSheet && g.layout && g.layout.up > 0) {
    const lay = g.layout;
    if (die) summary.push(...dieSheetSummary(die));
    else
      summary.push({
        label: dc ? "Pieces per sheet" : "Pads per sheet",
        value: `${lay.up} up (${lay.cols} × ${lay.rows}) on ${sizeText(oline.sheetW, oline.sheetL)}${
          inp.padSheet.mode === "stock" ? ` · trim ${lay.trimPct.toFixed(1)}%` : " · no trim"
        }`,
      });
  }
  if (g.dims) {
    summary.push(
      { label: "Inside (ID)", value: `${dimsText3(g.dims.id)} in` },
      { label: "Outside (OD)", value: `${dimsText3(g.dims.od)} in · ${g.dims.flute} flute` },
    );
  }
  summary.push(
    {
      label: "Blank (W × L)",
      value:
        sqftBox > 0
          ? `${inchesText(blank.w)} × ${inchesText(blank.l)} in${blanks > 1 ? ` · ${blanks} sheets a ${one}` : ""}`
          : "—",
    },
    {
      label: `Sq ft / ${one}`,
      value: `${fixed(sqftBox, 3)}${custom ? ` (ordered sheet ÷ ${oline.up}${blanks > 1 ? ` × ${blanks}` : ""})` : ""}${
        anySmall && g.hasActual ? ` · small run ${fixed(actualSqft, 2)}` : ""
      }`,
    },
    {
      label: "Sheet to order",
      value: orderLineText(oline, firstCol ? (firstCol.col.orderSheets[0]?.sheets ?? null) : null),
    },
    {
      label: "Board",
      value: `${boardLabel || "—"}${supplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`,
    },
  );
  if (firstCol && !supplied) {
    const per = num(firstCol.col.values.perMSF);
    const tier = String(firstCol.col.values.tier ?? "");
    summary.push({
      label: "$/MSF",
      value: per > 0 ? `${money(per)}${tier ? ` · ${tier}` : ""}` : "no price",
    });
  }
  if (showPallet && g.sqftBlank > 0) {
    const ships = palletSummary(pallet, one, unitWord);
    summary.push(...ships.summary);
    warnings.push(...ships.warnings);
  }
  const oneTime: Array<OneTimeCharge> = [];
  const plates = oneTimeCharge(
    { key: "plates", label: "Printing plates", kind: "plates" },
    pr && print ? num(pr.plateCost) : 0,
    pr && print ? pr.toConfirm : false,
    pr && print ? pr.status : undefined,
  );
  for (const p of plates) summary.push({ label: "Printing plates", value: oneTimeAmountText(p) });
  oneTime.push(...plates);
  if (dc) {
    const charges = dieCharges(inp.die);
    summary.push({ label: "Cutting die", value: dieText(inp.die) });
    oneTime.push(...charges);
  }

  const columns = cols.map((c) => c.col);
  const nearBreaks =
    opts.near === false ? [] : nearBreakList(inp, R, ctx, cols, sqftBox, unitWord, one);
  const alternatives = opts.alt === false ? [] : sheetAlternatives(inp, R, ctx, columns);
  return {
    geometry: g,
    cols,
    result: {
      columns,
      rows,
      summary,
      warnings: [...new Set(warnings)],
      nearBreaks,
      oneTime,
      alternatives,
      ...(showPallet ? { pallet } : {}),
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

/** The same of any other machine ticked on the quote. */
export const noMachineRate = (label: string): string =>
  `${label} has no rate yet, so the price leaves it out: enter its wage and speed on Quoting rates, under Boxes.`;

/** What the die comes to, for staff. */
export const dieText = (die: CuttingDie): string => {
  if (isExistingDie(die)) return `existing die ${die.number}: no charge`;
  const [charge] = dieCharges(die);
  if (!charge) return "enter the die cost";
  return `${die.number ? `die ${die.number}: ` : ""}${oneTimeAmountText(charge)}`;
};

/**
 * Round 9: a quantity column within `settings.nearBreakPct` of the board book's next tier gets
 * the quantity that reaches it and the price there, so the editor can offer "Add n".
 */
const nearBreakList = (
  inp: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
  cols: Built["cols"],
  sqftBox: number,
  unitWord: string,
  one: string,
): ReadonlyArray<NearBreak> => {
  if (inp.columns.mode !== "qty" || num(inp.msfOverride) > 0 || !(sqftBox > 0)) return [];
  const pct = num(ctx.settings.nearBreakPct) || 15;
  const have = inp.columns.values.map(num);
  const seen = new Set<number>();
  const out: Array<NearBreak> = [];
  for (const { col, small, res } of cols) {
    if (small || !(col.qty > 0) || !res?.ok || !res.tier || !res.nextTier) continue;
    const next = res.nextTier;
    const min = num(next.minMsf);
    const msf = num(col.msf);
    if (!(min > msf + 1e-9)) continue;
    if ((min - msf) / min > pct / 100) continue;
    const qty = Math.ceil((min * 1000) / sqftBox - 1e-9);
    if (seen.has(qty) || have.includes(qty)) continue;
    seen.add(qty);
    const sub = calcBoxes({ ...inp, columns: { mode: "qty", values: [qty] } }, R, ctx, {
      near: false,
      alt: false,
    }).result.columns[0];
    const price = sub?.pricePerPc ?? 0;
    out.push({
      columnKey: col.key,
      qty,
      pricePerPc: price,
      note: `${intText(col.qty)} ${unitWord} is close to ${res.supplier ? `${res.supplier}'s ` : "the "}${next.label} break: ${intText(qty)} (+${intText(qty - col.qty)}) reach it at ${unitPriceText(price)}/${one} vs ${unitPriceText(col.pricePerPc)}.`,
    });
  }
  return out;
};

/** Round 12 / 15: price the other sheet choice (stock with trim vs custom no-trim) where it is cheaper. */
const sheetAlternatives = (
  inp: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
  columns: ReadonlyArray<CalcColumn>,
): ReadonlyArray<Alternative> => {
  const st = BOX_STYLES[inp.style];
  if (!st.padSheet || inp.padSheet.mode === "manual") return [];
  const other = inp.padSheet.mode === "custom" ? "stock" : "custom";
  // The number out is the estimator's, so no stock sheet is suggested in its place.
  if (inp.dieSheet && other === "stock") return [];
  const lay = padLayout(inp, other, R);
  if (!(lay.up > 0)) return [];
  if (other === "custom" && lay.trimPct < 0.01 && padLayout(inp, "stock", R).trimPct < 0.01)
    return [];
  const padSheet = { ...inp.padSheet, mode: other } as const;
  const sub = calcBoxes({ ...inp, padSheet }, R, ctx, { near: false, alt: false }).result;
  const pricePerPc: Record<string, number> = {};
  let cheaper = false;
  columns.forEach((c, i) => {
    const o = sub.columns[i];
    if (!o) return;
    pricePerPc[c.key] = o.pricePerPc;
    if ((c.pricePerPc - o.pricePerPc) * c.qty > 0.005) cheaper = true;
  });
  if (!cheaper) return [];
  const size = sizeText(lay.sheetW, lay.sheetL);
  return [
    {
      key: `sheet-${other}`,
      label:
        other === "custom"
          ? lay.die
            ? `Custom ${size} sheet, ${trimText(lay.die)} trim (${lay.up} out)`
            : `Custom ${size} sheet, no trim (${lay.up} up)`
          : `Stock ${size} sheet (${lay.up} up, trim ${lay.trimPct.toFixed(1)}%)`,
      pricePerPc,
      patch: { padSheet },
    },
  ];
};
