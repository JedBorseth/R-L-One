import { LB_PER_TON, perTonToPerMsf } from "../../../Roll.ts";
import { clamp, inchesText, intText, num, sheetOrder, unitPriceText } from "../../common.ts";
import { refreshFigures } from "../../copied-rates.ts";
import { dieNotSaid } from "../../one-time.ts";
import { COUNT_AND_BAND } from "../../route-notes.ts";
import type {
  CalcColumn,
  CalcResult,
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
  hasRate,
  isDieUnsaid,
  money,
  noCutterRate,
  type PricedJob,
  palletSummary,
  planColumns,
  pricedColumn,
  priceRows,
  sizeText,
  tableRow,
} from "./calc.ts";
import {
  BOX_STYLES,
  blankInUse,
  DIE_CUTTER_LABELS,
  missingBoxSize,
  strippedByHand,
} from "./geometry.ts";
import { applyStyle, type BoxesInputs } from "./inputs.ts";
import { materialPartRows } from "./material-parts.ts";
import { type BoxesRates, type MachineCost, machineCalc } from "./rates.ts";
import { type PadRollLayout, type PadRollStock, padRollLayout } from "./roll-stock.ts";
import { boxPallet, palletText } from "./shipping.ts";
import { describeBoxes, dieNote, routeStep, stripStep } from "./spec.ts";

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

/** The roll widths a pad may come off: the one typed, else the partition rates'. */
export const padRollWidths = (stock: PadRollStock, ctx: QuotingContext): ReadonlyArray<number> =>
  stock.rollW === null ? partitionRates(ctx).rollWidths : [stock.rollW];

/** The layout of the quote's pads on its roll, and what it is cut within. */
export const rollPadLayout = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
): PadRollLayout | null => {
  const stock = inputs.rollStock;
  if (!stock) return null;
  return padRollLayout(
    { w: num(inputs.W), l: num(inputs.L) },
    {
      widths: padRollWidths(stock, ctx),
      maxL: num(partitionRates(ctx).maxSheetL),
      dieCut: stock.cut === "die",
      numberOut: stock.numberOut,
      trim: rollPadTrim(stock, R),
      gutter: num(R.dcGutter),
    },
  );
};

/** Trim round the die, inches, both sides together: the quote's, else the boxes rates'. */
export const rollPadTrim = (stock: PadRollStock, R: BoxesRates): number =>
  stock.trim ?? num(R.dcTrim);

/** Why the pad has no price: its roll stock's figures, or no roll it fits. */
const unpricedReason = (stock: PadRollStock, lay: PadRollLayout | null): string | undefined => {
  if (!(stock.costPerTon > 0)) return "no cost per ton for the roll stock";
  if (!(stock.weightPerMSF > 0)) return "no weight per MSF for the roll stock";
  return lay === null ? "the pad doesn't fit the roll" : undefined;
};

/** What the roll gives, in words: `4 across a 48" roll, 11" a cut`. */
const layoutText = (lay: PadRollLayout, dieCut: boolean): string =>
  dieCut
    ? `${intText(lay.out)} out (${lay.across} × ${lay.along}) on ${sizeText(lay.rollW, lay.cutL)} sheets off a ${inchesText(lay.rollW)}" roll`
    : `${intText(lay.across)} across a ${inchesText(lay.rollW)}" roll, cut every ${inchesText(lay.cutL)}"`;

const wasteText = (lay: PadRollLayout): string =>
  `${inchesText(lay.trimW)}" trim across the roll, ${fixed(lay.wastePct, 1)}% waste`;

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The roll behind a quantity of pads: feet, MSF and weight, overs included. */
const rollOrder = (
  inp: BoxesInputs,
  stock: PadRollStock,
  lay: PadRollLayout,
  qty: number,
  ctx: QuotingContext,
): RollOrder => {
  const cuts = sheetOrder(
    {
      key: "pad",
      label: "Pads",
      sheetW: lay.rollW,
      sheetL: lay.cutL,
      up: lay.out,
      piecesPerUnit: 1,
      oversPct: Math.max(0, inp.orderSheets[0]?.oversPct ?? num(ctx.settings.oversPct)),
      boardLabel: stock.material,
    },
    qty,
  );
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
  const lay = rollPadLayout(inp, R, ctx);
  const blank = blankInUse(inp, R);
  const padSqft = Math.max(0, (blank.w * blank.l) / 144);
  const sqftPc = lay ? (lay.rollW * lay.cutL) / 144 / lay.out : padSqft;
  const perMSF = perTonToPerMsf(stock.costPerTon, stock.weightPerMSF);
  const { sheeter, cutter } = rollMachines(inp, stock, R, ctx);
  // The sheeter's run is a pad, or a sheet of `out` pads for the die cutter.
  const upN = dieCut ? (lay?.out ?? 1) : 1;
  const pallet = boxPallet(inp, blank, R);
  const job: PricedJob = {
    inp,
    R,
    settings: ctx.settings,
    pallet,
    machines: [sheeter, cutter].filter((m) => m !== undefined),
    passes: () => 1,
    up: () => upN,
    stripDiff:
      dieCut && strippedByHand(inp.dcMachine) ? clamp(Math.round(num(inp.stripDiff)), 0, 4) : 0,
    // Chipboard is a light board: the lighter of the two handling charges.
    handling: R.smallRun.light,
  };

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
    const widths = padRollWidths(stock, ctx).map(inchesText).join(", ");
    const maxL = inchesText(num(partitionRates(ctx).maxSheetL));
    const many = dieCut && stock.numberOut !== null ? `${intText(stock.numberOut)} out of ` : "";
    warnings.push(
      `The pad doesn't fit: ${many}${sizeText(blank.w, blank.l)} on a ${widths}" roll, up to ${maxL}" a cut${dieCut ? ` with ${inchesText(rollPadTrim(stock, R))}" trim` : ""}. ${dieCut ? "Type another number out or roll width" : "Type another roll width"}.`,
    );
  }
  if (!sheeter || !hasRate(sheeter)) {
    warnings.push(
      "The sheeter has no rate, so the price leaves it out: enter its wage and speed on Quoting rates, under Boxes.",
    );
  }
  if (dieCut && !(cutter && hasRate(cutter))) warnings.push(noCutterRate(inp.dcMachine));

  const plan = planColumns(inp, sqftPc, R);
  const columns = plan.map((c) => {
    const order = lay && c.qty > 0 ? rollOrder(inp, stock, lay, c.qty, ctx) : null;
    return pricedColumn(job, c, {
      sqftPc,
      perMSF,
      values: {
        cuts: order?.sheets ?? null,
        linFt: order?.linFt ?? null,
        lbs: order?.lbs ?? null,
        tier: "roll stock",
      },
      orderSheets: [],
      unpriced: unpricedReason(stock, lay),
    });
  });
  const rows = [
    tableRow("sqft", "Total sq ft", "int", { section: "Quantity" }),
    tableRow("qty", "Pads required", "int"),
    tableRow("cuts", `${dieCut ? "Sheets" : "Cuts"} off the roll, with overs`, "int"),
    tableRow("linFt", "Roll footage (ft)", "int"),
    tableRow("lbs", "Roll weight (lb)", "int"),
    tableRow("perMSF", "Roll stock $/MSF", "money", { section: "Material" }),
    tableRow("material", "Material / pad (trim included)"),
    ...materialPartRows(columns),
    ...priceRows(job, {
      anySmall: plan.some((c) => c.small),
      machineLabel: (m) =>
        dieCut
          ? `${m.label} (${intText(num(m.pcsPerHr))} sheets/hr ÷ ${intText(upN)} out)`
          : `${m.label} (a run for each pad, not each cut)`,
    }),
  ];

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
      ? [{ label: "Finished size (die)", value: `${sizeText(lay.finishedW, lay.finishedL)} in` }]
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
    const ships = palletSummary(pallet, BOX_STYLES.pad);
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
  const cut = lay && dieCut ? sizeText(lay.rollW, lay.cutL) : sizeText(blank.w, blank.l);
  const route: Array<SpecRouteDraft> = [
    ...(sheeter
      ? [
          routeStep(
            sheeter,
            `Sheet ${grade || "roll stock"} to ${cut} in`,
            dieCut ? "sheets" : "pieces",
            small,
          ),
        ]
      : []),
    ...(cutter
      ? [routeStep(cutter, `${DIE_CUTTER_LABELS[inp.dcMachine]} die cut`, "sheets", small)]
      : []),
    ...(cutter && strippedByHand(inp.dcMachine) && inp.stripDiff > 0 ? [stripStep(inp, R)] : []),
  ];
  const order = lay && qty > 0 && grade !== "" ? rollOrder(inp, stock, lay, qty, ctx) : null;
  const pallet = boxPallet(inp, blank, R);
  const perPallet = Math.round(pallet.perPallet);
  const scoreNote = inp.scoreNote.trim() ? [`Scores / slots: ${inp.scoreNote.trim()}`] : [];
  const floorNotes = [...scoreNote, ...(inp.band ? [COUNT_AND_BAND] : [])];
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
      ...scoreNote,
      dieCut ? dieNote(inp.die) : "",
      perPallet > 0 ? `Pallet: ${palletText(pallet)}` : "",
    ].filter(Boolean),
    ...(floorNotes.length > 0 ? { floorNotes } : {}),
  };
};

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
