import { LB_PER_TON, perTonToPerMsf } from "../../../Roll.ts";
import {
  breakGp,
  clamp,
  inchesText,
  intText,
  marginOf,
  num,
  type SheetLine,
  sheetOrder,
  unitPriceText,
} from "../../common.ts";
import { refreshFigures } from "../../copied-rates.ts";
import { dieNotSaid } from "../../one-time.ts";
import { COUNT_AND_BAND } from "../../route-notes.ts";
import type {
  CalcColumn,
  CalcResult,
  CalcRow,
  QuotingContext,
  RollOrder,
  SpecDraft,
  SpecRouteDraft,
} from "../../types.ts";
import { partitionRates } from "../partition/rates.ts";
import { rollStockNamed, type SheeterChip, sheeterRates } from "../sheeter.ts";
import {
  dieCharges,
  dieText,
  fixed,
  freightPerPiece,
  isDieUnsaid,
  money,
  noCutterRate,
  palletRows,
  palletSummary,
  planColumns,
  setupLabel,
  sizeText,
} from "./calc.ts";
import { blankInUse, DIE_CUTTER_LABELS, missingBoxSize, strippedByHand } from "./geometry.ts";
import { applyStyle, type BoxesInputs } from "./inputs.ts";
import { materialPartRows, materialParts } from "./material-parts.ts";
import { type BoxesRates, type MachineCost, machineCalc } from "./rates.ts";
import {
  mostPadsOnRoll,
  type PadRollLayout,
  type PadRollStock,
  padRollLayout,
} from "./roll-stock.ts";
import { boxPallet, loadText, perPalletText, shipsText } from "./shipping.ts";
import { describeBoxes, dieNote } from "./spec.ts";

/**
 * Pads cut from a roll (docs/quoting.md, "Pads from a roll"). RL One only: rl-erp priced them on
 * the partition sheet (die cut) or the sheeter's (a flat waste %).
 *
 *   $/MSF          = $/ton × lb per MSF ÷ 2,000
 *   sq ft a pad    = roll width × length cut ÷ 144 ÷ pads a cut (the trim is in it)
 *   material / pad = $/MSF × sq ft ÷ 1,000 × the boxes rates' waste
 *
 * The rest is a pad's as `calcBoxes` prices it: the sheeter, and the die cutter when it is die
 * cut, at the boxes rates; set-up over the run; small-run waste and handling; gross profit; count
 * and band; pallets and freight.
 */

const padOf = (inputs: BoxesInputs) => ({ w: num(inputs.W), l: num(inputs.L) });

/** What the quote's pads are cut within: the roll named, or every width, and the longest cut. */
const rollRoom = (stock: PadRollStock, R: BoxesRates, ctx: QuotingContext) => {
  const P = partitionRates(ctx);
  return {
    widths: stock.rollW === null ? P.rollWidths : [stock.rollW],
    maxL: num(P.maxSheetL),
    dieCut: stock.cut === "die",
    numberOut: stock.numberOut,
    trim: rollPadTrim(stock, R),
    gutter: num(R.dcGutter),
  };
};

/** The layout of the quote's pads on its roll; null when they don't fit. */
export const rollPadLayout = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
): PadRollLayout | null =>
  inputs.rollStock ? padRollLayout(padOf(inputs), rollRoom(inputs.rollStock, R, ctx)) : null;

/** The most pads a die can cut from one sheet of the roll, whatever number out is typed. */
export const mostRollPads = (
  inputs: BoxesInputs,
  stock: PadRollStock,
  R: BoxesRates,
  ctx: QuotingContext,
): number => mostPadsOnRoll(padOf(inputs), rollRoom(stock, R, ctx));

/** Trim round the die, inches, both sides together: the quote's, else the boxes rates'. */
export const rollPadTrim = (stock: PadRollStock, R: BoxesRates): number =>
  stock.trim ?? num(R.dcTrim);

/** Why the pad has no price: its roll stock's figures, or no roll it fits, `most` a sheet. */
const unpricedReason = (
  stock: PadRollStock,
  lay: PadRollLayout | null,
  most: number,
): string | null =>
  !(stock.costPerTon > 0)
    ? "no cost per ton for the roll stock"
    : !(stock.weightPerMSF > 0)
      ? "no weight per MSF for the roll stock"
      : lay === null
        ? tooManyOut(stock, most)
          ? `${intText(stock.numberOut)} out don't fit the roll: lower the number out to ${intText(most)} or less`
          : "the pad doesn't fit the roll"
        : null;

/** The die is to cut more pads than one sheet of the roll holds, and fewer would fit. */
const tooManyOut = (
  stock: PadRollStock,
  most: number,
): stock is PadRollStock & { readonly numberOut: number } =>
  stock.cut === "die" && stock.numberOut !== null && most > 0 && stock.numberOut > most;

/** What the roll gives, in words: `4 across a 48" roll, 11" a cut`. */
const layoutText = (lay: PadRollLayout, dieCut: boolean): string =>
  dieCut
    ? `${intText(lay.out)} out (${lay.across} × ${lay.along}) on ${sizeText(lay.rollW, lay.cutL)} sheets off a ${inchesText(lay.rollW)}" roll`
    : `${intText(lay.across)} across a ${inchesText(lay.rollW)}" roll, cut every ${inchesText(lay.cutL)}"`;

const wasteText = (lay: PadRollLayout): string =>
  `${inchesText(lay.trimW)}" trim across the roll, ${fixed(lay.wastePct, 1)}% waste`;

/** The cuts a quantity takes, overs included, as a sheet line. */
const cutLine = (
  inp: BoxesInputs,
  stock: PadRollStock,
  lay: PadRollLayout,
  ctx: QuotingContext,
): SheetLine => {
  const own = inp.orderSheets[0]?.oversPct ?? null;
  return {
    key: "pad",
    label: "Pads",
    sheetW: lay.rollW,
    sheetL: lay.cutL,
    up: lay.out,
    piecesPerUnit: 1,
    oversPct: Math.max(0, own ?? num(ctx.settings.oversPct)),
    boardLabel: stock.material,
  };
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The roll behind a quantity of pads: feet, MSF and weight, overs included. */
const rollOrder = (
  inp: BoxesInputs,
  stock: PadRollStock,
  lay: PadRollLayout,
  qty: number,
  ctx: QuotingContext,
): RollOrder => {
  const cuts = sheetOrder(cutLine(inp, stock, lay, ctx), qty);
  const lbs = cuts.msf * stock.weightPerMSF;
  return {
    key: "pad",
    label: "Pads",
    grade: stock.material.trim(),
    rollW: lay.rollW,
    sheetL: lay.cutL,
    sheets: cuts.sheets,
    linFt: Math.round((cuts.sheets * lay.cutL) / 12),
    msf: r3(cuts.msf),
    lbPerMsf: stock.weightPerMSF,
    lbs: Math.round(lbs),
    tons: r3(lbs / LB_PER_TON),
    perTon: stock.costPerTon,
  };
};

/** The sheeter, then the die cutter when it is die cut, each with $ and speed for one of its runs. */
const rollMachines = (
  inp: BoxesInputs,
  stock: PadRollStock,
  R: BoxesRates,
  ctx: QuotingContext,
): { readonly sheeter: MachineCost | undefined; readonly cutter: MachineCost | undefined } => {
  const row = (key: string) => {
    const m = R.machines.find((x) => x.key === key);
    return m && machineCalc(m, ctx.settings);
  };
  return {
    sheeter: row("sheeter"),
    cutter: stock.cut === "die" ? row(inp.dcMachine) : undefined,
  };
};

export const calcRollPad = (
  inputs: BoxesInputs,
  stock: PadRollStock,
  R: BoxesRates,
  ctx: QuotingContext,
): CalcResult => {
  const inp = applyStyle(inputs, R);
  const dieCut = stock.cut === "die";
  const byHand = dieCut && strippedByHand(inp.dcMachine);
  const lay = rollPadLayout(inp, R, ctx);
  const blank = blankInUse(inp, R);
  const padSqft = Math.max(0, (blank.w * blank.l) / 144);
  const sqftPc = lay ? (lay.rollW * lay.cutL) / 144 / lay.out : padSqft;
  const perMSF = perTonToPerMsf(stock.costPerTon, stock.weightPerMSF);
  const most = lay === null && dieCut ? mostRollPads(inp, stock, R, ctx) : 0;
  const unpriced = unpricedReason(stock, lay, most);
  const { sheeter, cutter } = rollMachines(inp, stock, R, ctx);
  // The sheeter's run is a pad, or a sheet of `out` pads for the die cutter.
  const upN = dieCut ? (lay?.out ?? 1) : 1;
  const ran = [sheeter, cutter].filter((m): m is MachineCost => m !== undefined);
  const stripDiff = byHand ? clamp(Math.round(num(inp.stripDiff)), 0, 4) : 0;

  const warnings: Array<string> = [];
  const missing = missingBoxSize(inp);
  if (missing !== null) warnings.push(`Enter the ${missing} of the pad: it has no price without.`);
  if (stock.material.trim() === "") {
    warnings.push("Name the roll stock: the item's roll grade is matched by it.");
  }
  if (!(stock.costPerTon > 0) || !(stock.weightPerMSF > 0)) {
    warnings.push("Enter the roll stock's cost per ton and weight per MSF.");
  }
  if (lay === null && missing === null) {
    const P = partitionRates(ctx);
    const widths = stock.rollW === null ? P.rollWidths : [stock.rollW];
    const many = dieCut && stock.numberOut !== null ? `${intText(stock.numberOut)} out of ` : "";
    warnings.push(
      `The pad doesn't fit: ${many}${sizeText(blank.w, blank.l)} on a ${widths.map(inchesText).join(", ")}" roll, up to ${inchesText(num(P.maxSheetL))}" a cut${dieCut ? ` with ${inchesText(rollPadTrim(stock, R))}" trim` : ""}. ${tooManyOut(stock, most) ? `Lower the number out to ${intText(most)} or less, or type another roll width` : dieCut ? "Type another number out or roll width" : "Type another roll width"}.`,
    );
  }
  if (!sheeter || !(sheeter.hourly > 0 && num(sheeter.pcsPerHr) > 0)) {
    warnings.push(
      "The sheeter has no rate, so the price leaves it out: enter its wage and speed on Quoting rates, under Boxes.",
    );
  }
  if (dieCut && !(cutter && cutter.hourly > 0 && num(cutter.pcsPerHr) > 0)) {
    warnings.push(noCutterRate(inp.dcMachine));
  }

  const pallet = boxPallet(inp, blank, R);
  const truck = num(inp.freight.truck);
  const usdSell = num(ctx.settings.usdSell) > 0 ? num(ctx.settings.usdSell) : 1;
  const quoteGp = clamp(num(inp.gpPct), 0, 95);
  const plan = planColumns(inp, sqftPc, R);
  const columns = plan.map((c): CalcColumn => {
    const qty = c.qty;
    const gp = clamp(breakGp(inp.gpByCol, c.key, quoteGp), 0, 95);
    const materialNet = (perMSF * sqftPc) / 1000;
    const material = materialNet * (c.small ? R.wasteSmall : R.wasteNormal);
    // Chipboard is a light board: the lighter of the two handling charges.
    const handling = c.small && qty > 0 ? R.smallRun.light / qty : 0;
    const values: Record<string, number | string | null> = {};
    let machines = 0;
    let hrs = 0;
    for (const m of ran) {
      const v = m.perPc / upN;
      values[`m_${m.key}`] = v;
      machines += v;
      if (m.hourly > 0 && num(m.pcsPerHr) > 0) hrs += num(m.setupHrs) + qty / upN / num(m.pcsPerHr);
    }
    if (stripDiff > 0) {
      values.strip = num(R.stripPerPc) * stripDiff;
      machines += num(R.stripPerPc) * stripDiff;
    }
    const setup =
      qty > 0 ? ran.reduce((a, m) => a + (c.small ? m.setupSmall : m.setup), 0) / qty : 0;
    const production = machines + setup;
    const cost = material + handling + production;
    const band = inp.band ? num(R.bandPerPc) : 0;
    const price = qty > 0 ? cost / (1 - gp / 100) + band : 0;
    const freightPc = freightPerPiece(inp.freight, qty, pallet.perTruck);
    const order = lay && qty > 0 ? rollOrder(inp, stock, lay, qty, ctx) : null;
    const sqft = c.bracket ?? qty * sqftPc;
    Object.assign(values, {
      sqft,
      qty,
      cuts: order?.sheets ?? null,
      linFt: order?.linFt ?? null,
      lbs: order?.lbs ?? null,
      perMSF,
      tier: "roll stock",
      material,
      ...materialParts({
        board: materialNet,
        waste: material - materialNet,
        supplierSetup: 0,
        customSetup: 0,
      }),
      handling,
      setup,
      production,
      costPerPc: cost,
      gp,
      band: band || null,
      pricePerPc: price,
      freightPc,
      priceFreight: price + freightPc,
      usd: price / usdSell,
      usdFreight: (price + freightPc) / usdSell,
      total: price * qty,
      labourHrs: hrs,
      pallets: pallet.perPallet > 0 && qty > 0 ? Math.ceil(qty / pallet.perPallet - 1e-9) : null,
      truckLoads: pallet.perTruck > 0 && qty > 0 ? qty / pallet.perTruck : null,
    });
    return {
      key: c.key,
      label: c.label,
      qty,
      sqft,
      msf: sqft / 1000,
      costPerPc: cost,
      pricePerPc: price,
      total: price * qty,
      marginPct: marginOf(price, cost),
      gpPct: gp,
      labourHrs: hrs,
      values,
      orderSheets: [],
      ...(unpriced === null ? {} : { unpriced }),
    };
  });

  const rows: Array<CalcRow> = [
    { key: "sqft", label: "Total sq ft", fmt: "int", section: "Quantity" },
    { key: "qty", label: "Pads required", fmt: "int" },
    {
      key: "cuts",
      label: dieCut ? "Sheets off the roll, with overs" : "Cuts off the roll, with overs",
      fmt: "int",
    },
    { key: "linFt", label: "Roll footage (ft)", fmt: "int" },
    { key: "lbs", label: "Roll weight (lb)", fmt: "int" },
    { key: "perMSF", label: "Roll stock $/MSF", fmt: "money", section: "Material" },
    { key: "material", label: "Material / pad (trim included)", fmt: "money4" },
    ...materialPartRows(columns),
  ];
  if (plan.some((c) => c.small))
    rows.push({
      key: "handling",
      label: `Small-run handling (${money(R.smallRun.light)} a run)`,
      fmt: "money4",
    });
  ran.forEach((m, i) => {
    rows.push({
      key: `m_${m.key}`,
      label: dieCut
        ? `${m.label} (${intText(num(m.pcsPerHr))} sheets/hr ÷ ${intText(upN)} out)`
        : `${m.label} (a run for each pad, not each cut)`,
      fmt: "money4",
      ...(i === 0 ? { section: "Production" } : {}),
      ...(m.hourly > 0 ? {} : { hint: "no rate" }),
    });
  });
  if (stripDiff > 0)
    rows.push({ key: "strip", label: `Hand stripping (difficulty ${stripDiff})`, fmt: "money4" });
  if (inp.band) rows.push({ key: "band", label: "Count & band (added to price)", fmt: "money4" });
  rows.push(
    { key: "setup", label: setupLabel(ran), fmt: "money4" },
    { key: "production", label: "Production / pad", fmt: "money4" },
    { key: "costPerPc", label: "Total cost / pad", fmt: "money4", strong: true, section: "Price" },
    { key: "gp", label: "Gross profit", fmt: "pct" },
    { key: "pricePerPc", label: "Selling price", fmt: "money4", strong: true },
  );
  if (truck > 0) rows.push({ key: "priceFreight", label: "Including freight", fmt: "money4" });
  rows.push({ key: "usd", label: "US$ selling price", fmt: "money4" });
  if (truck > 0) rows.push({ key: "usdFreight", label: "US$ incl. freight", fmt: "money4" });
  rows.push(
    { key: "total", label: "Total $", fmt: "money", strong: true },
    { key: "labourHrs", label: "Labour hrs", fmt: "num" },
  );
  if (pallet.perPallet > 0) rows.push(...palletRows(pallet));

  const summary: Array<{ label: string; value: string }> = [
    {
      label: "Roll stock",
      value: `${stock.material.trim() || "—"} · ${money(stock.costPerTon)}/ton, ${fixed(stock.weightPerMSF, 2)} lb/MSF`,
    },
    {
      label: "Off the roll",
      value: lay ? `${layoutText(lay, dieCut)} · ${wasteText(lay)}` : "—",
    },
    ...(lay && dieCut
      ? [
          {
            label: "Finished size (die)",
            value: `${sizeText(lay.finishedW, lay.finishedL)} in`,
          },
        ]
      : []),
    { label: "Sq ft / pad", value: `${fixed(sqftPc, 3)} of roll, ${fixed(padSqft, 3)} of pad` },
    { label: "$/MSF", value: perMSF > 0 ? money(perMSF) : "no price" },
    ...(dieCut
      ? []
      : [
          {
            label: "Beside a sheeter quote",
            value:
              "This price has the roll's trim, the sheeter's set-up and small-run handling in it; Sheeter & laminating charges none of them",
          },
        ]),
    ...(perMSF > 0
      ? [
          {
            label: "Material / pad",
            value: unitPriceText(((perMSF * sqftPc) / 1000) * R.wasteNormal),
          },
        ]
      : []),
  ];
  if (padSqft > 0) {
    const ships = palletSummary(pallet, "pad", "pads");
    summary.push(...ships.summary);
    warnings.push(...ships.warnings);
  }
  if (dieCut) {
    summary.push({ label: "Cutting die", value: dieText(inp.die) });
    if (padSqft > 0 && isDieUnsaid(inp.die)) warnings.push(dieNotSaid());
  }

  return {
    columns,
    rows,
    summary,
    warnings,
    nearBreaks: [],
    oneTime: dieCut ? dieCharges(inp.die) : [],
    alternatives: [],
    pallet,
  };
};

const STRIP_SHEETS_PER_HOUR = 1000;

/** The item and job a won quote of pads off a roll becomes, for one priced column. */
export const rollPadToSpec = (
  inputs: BoxesInputs,
  stock: PadRollStock,
  column: CalcColumn,
  R: BoxesRates,
  ctx: QuotingContext,
): SpecDraft => {
  const inp = applyStyle(inputs, R);
  const dieCut = stock.cut === "die";
  const grade = stock.material.trim();
  const lay = rollPadLayout(inp, R, ctx);
  const blank = blankInUse(inp, R);
  const d = describeBoxes(inp, R, ctx);
  const qty = num(column.qty);
  const sqftPc = lay ? (lay.rollW * lay.cutL) / 144 / lay.out : 0;
  const small = column.key === "small" || qty * sqftPc < R.smallSqft;
  const { sheeter, cutter } = rollMachines(inp, stock, R, ctx);
  const step = (m: MachineCost, label: string, basis: SpecRouteDraft["basis"]): SpecRouteDraft => ({
    machineKey: m.key,
    label,
    setupMinutes:
      Math.round(num(m.setupHrs) * 60 * (small ? num(m.smallSetupX) || 1 : 1) * 10) / 10,
    runPerHour: num(m.pcsPerHr),
    basis,
    operators: 1,
    machineCode: m.machineCode ?? null,
  });
  const cut = lay && dieCut ? sizeText(lay.rollW, lay.cutL) : sizeText(blank.w, blank.l);
  const route: Array<SpecRouteDraft> = [
    ...(sheeter
      ? [step(sheeter, `Sheet ${grade || "roll stock"} to ${cut} in`, dieCut ? "sheets" : "pieces")]
      : []),
    ...(cutter ? [step(cutter, `${DIE_CUTTER_LABELS[inp.dcMachine]} die cut`, "sheets")] : []),
    ...(cutter && strippedByHand(inp.dcMachine) && inp.stripDiff > 0
      ? [
          {
            machineKey: "stripping",
            label: `Hand strip waste (difficulty ${inp.stripDiff})`,
            setupMinutes: 0,
            runPerHour: STRIP_SHEETS_PER_HOUR,
            basis: "sheets" as const,
            operators: 1,
            machineCode: R.stripMachineCode ?? null,
          },
        ]
      : []),
  ];
  const order = lay && qty > 0 && grade !== "" ? rollOrder(inp, stock, lay, qty, ctx) : null;
  const pallet = boxPallet(inp, blank, R);
  const perPallet = Math.round(pallet.perPallet);
  const note = inp.scoreNote.trim();
  return {
    style: "Pad",
    description: [d.title, ...d.lines.slice(1)].join(", "),
    lengthIn: num(inp.L),
    widthIn: num(inp.W),
    depthIn: 0,
    blankWidthIn: blank.w,
    blankLengthIn: blank.l,
    // Sheeted, the sheeter's sheet is the pad; die cut, it is the sheet the die runs.
    // A number out the roll can't give is the job's all the same, once it was kept.
    numberUp: dieCut ? (lay?.out ?? stock.numberOut ?? 1) : 1,
    ...(dieCut && lay
      ? {
          layout: { across: lay.across, along: lay.along, turned: lay.turned },
          orderedSheet: { widthIn: lay.rollW, lengthIn: lay.cutL, custom: true },
          dieSize: {
            widthIn: lay.finishedW,
            lengthIn: lay.finishedL,
            trimWidthIn: lay.trimW,
            trimLengthIn: r3(lay.cutL - lay.finishedL),
          },
        }
      : {}),
    dieCut,
    printed: false,
    colours: 0,
    board: null,
    boardLabel: grade || null,
    ...(grade === "" ? {} : { rollGrade: grade }),
    ...(order ? { rolls: [order] } : {}),
    route,
    sheets: [],
    joint: "none",
    closure: "none",
    ...(perPallet > 0 ? { palletQty: perPallet } : {}),
    ...(pallet.bundleQty > 0 ? { bundleQty: pallet.bundleQty } : {}),
    ...(dieCut && inp.die.number ? { dieRef: inp.die.number } : {}),
    jobNotes: [
      `Pads: ${d.lines[0] ?? ""}`,
      `Roll stock: ${grade || "—"}, ${fixed(stock.weightPerMSF, 2)} lb/MSF at ${money(stock.costPerTon)}/ton`,
      lay ? `Cut ${layoutText(lay, dieCut)} · ${wasteText(lay)}` : "",
      order
        ? `Off the roll: ${intText(order.sheets)} ${dieCut ? "sheets" : "cuts"} (${intText(order.linFt)} lin ft, ${order.msf} MSF, about ${intText(order.lbs)} lb)`
        : "",
      note ? `Scores / slots: ${note}` : "",
      dieCut ? dieNote(inp.die) : "",
      perPallet > 0
        ? `Pallet: ${perPalletText(pallet)} · ${shipsText(pallet)} · load ${loadText(pallet)}`
        : "",
    ].filter(Boolean),
    ...(note || inp.band
      ? {
          floorNotes: [
            ...(note ? [`Scores / slots: ${note}`] : []),
            ...(inp.band ? [COUNT_AND_BAND] : []),
          ],
        }
      : {}),
  };
};

// ---------------------------------------------------------------------------------------
// Choosing the roll stock

/** The pads on a reference stock from Setup (the sheeter rates' list): its name, price and weight. */
export const padOnRollStock = (inputs: BoxesInputs, chip: SheeterChip): BoxesInputs => {
  const figures = { costPerTon: num(chip.ton), weightPerMSF: num(chip.weight) };
  const { boardSupplied: _, ...rest } = inputs;
  const was: PadRollStock = inputs.rollStock ?? {
    material: "",
    costPerTon: 0,
    weightPerMSF: 0,
    cut: "sheeted",
    rollW: null,
    numberOut: null,
    trim: null,
  };
  return {
    ...rest,
    rollStock: { ...was, material: chip.label, ...figures },
    setupFigures: figures,
  };
};

/** Setup's roll stock a pad starts on: 40pt chip as a sheeter quote does, else the first listed. */
export const firstRollStock = (ctx: QuotingContext): SheeterChip => {
  const R = sheeterRates(ctx);
  return rollStockNamed("40pt chip", R) ?? R.chips[0] ?? { label: "", weight: 0, ton: 0 };
};

/** The pads cut from board again, as a new pad quote is. */
export const padOffRoll = (inputs: BoxesInputs): BoxesInputs => {
  const { rollStock: _, setupFigures: __, ...rest } = inputs;
  return { ...rest, machines: { guillotine: true } };
};

/** The roll stock at today's Setup price and weight, but for a figure somebody typed. */
export const rollPadAtTodaysRates = (inputs: BoxesInputs, ctx: QuotingContext): BoxesInputs => {
  const stock = inputs.rollStock;
  if (!stock) return inputs;
  const chip = rollStockNamed(stock.material, sheeterRates(ctx));
  const { values, setupFigures } = refreshFigures(
    {
      costPerTon: { onQuote: stock.costPerTon, today: chip && num(chip.ton) },
      weightPerMSF: { onQuote: stock.weightPerMSF, today: chip && num(chip.weight) },
    },
    inputs.setupFigures,
  );
  return { ...inputs, rollStock: { ...stock, ...values }, setupFigures };
};
