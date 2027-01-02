import { clamp, intText, marginOf, num, numOr, priceFromMargin } from "../common.ts";
import { dieNotSaid, isFreeTooling } from "../one-time.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  QuoteEngine,
  QuotingContext,
  SpecRouteDraft,
} from "../types.ts";
import { dieCharges, dieText, isDieUnsaid, isExistingDie, noCutterRate } from "./boxes/calc.ts";
import { type DieSheet, newDieSheet, readDieSheet } from "./boxes/die-sheet.ts";
import { DIE_CUTTER_LABELS, DIE_CUTTERS, strippedByHand } from "./boxes/geometry.ts";
import { type CuttingDie, type DieCutter, readDie } from "./boxes/inputs.ts";
import { machineCalc } from "./boxes/rates.ts";
import { boxesRatesOf } from "./boxes.ts";
import {
  calcOnDieSheet,
  type LaminationSheetType,
  laminationDieLayout,
  specOnDieSheet,
} from "./lamination-die-sheet.ts";
import { isRecord, recordOf } from "./shared.ts";

/**
 * Die cutting a laminated product after it is laminated (docs/quoting.md, "Die cutting a
 * laminated quote"): one laminated piece to a stroke, or as many as the die cuts out, on the Boxes
 * rates' die cutters. With a `sheet` the boards are bought and laminated at the die's sheet size
 * (`lamination-die-sheet.ts`). The laminated board is at least two walls thick, so a cutter runs
 * at its double-wall speed. For Q good pieces (f = made ÷ Q):
 *
 *   die cutting = (set-up ÷ Q + $/hr ÷ strokes/hr ÷ number out × f + stripping (flatbed) × f) ÷ (1 − margin)
 *
 * The die is a one-time charge, as on a die-cut quote.
 */

export interface LaminationDieCut {
  readonly machine: DieCutter;
  /** Flatbed and handfed hand stripping difficulty 0-4. */
  readonly stripDiff: number;
  /**
   * Laminated pieces the die cuts to a stroke when they are laminated one by one; left out for
   * one. Read when the product can't be laid out on a sheet or has no `sheet`.
   */
  readonly numberOut?: number;
  /**
   * The die's number out, finished size and trim, on a product laminated a sheet at a time; left
   * out on quotes saved before there was one, which laminate each piece on its own.
   */
  readonly sheet?: DieSheet;
  /** The die's number, and its one-time cost (or still to be confirmed) when it is a new one. */
  readonly die: CuttingDie;
}

/** The inputs of a type that can be die cut after laminating; left out when it is not. */
export interface LaminationDieCutInputs extends BaseInputs {
  readonly dieCut?: LaminationDieCut;
}

export const LAMINATION_DIE_CUTTERS = DIE_CUTTER_LABELS;

export const newLaminationDieCut = (trim?: number): LaminationDieCut => ({
  machine: "flatbed",
  stripDiff: 1,
  sheet: newDieSheet(trim),
  die: { cost: 0, number: "" },
});

/** Laminated pieces cut to a stroke, laminated one by one. */
export const laminationNumberOut = (dc: Pick<LaminationDieCut, "numberOut">): number =>
  Math.max(1, Math.round(num(dc.numberOut)) || 1);

const readDieCut = (raw: unknown): LaminationDieCut | null => {
  if (!isRecord(raw)) return null;
  const d = newLaminationDieCut();
  const out = laminationNumberOut({ numberOut: numOr(raw.numberOut, 1) });
  const sheet = readDieSheet(raw.sheet);
  return {
    machine: DIE_CUTTERS.find((m) => m === raw.machine) ?? d.machine,
    stripDiff: clamp(Math.round(numOr(raw.stripDiff, d.stripDiff)), 0, 4),
    ...(out > 1 ? { numberOut: out } : {}),
    ...(sheet ? { sheet } : {}),
    die: readDie(raw.die),
  };
};

/** "die ZZ-1", "new die", "new die ZZ-1": the die for the job notes. */
const dieNoteText = (die: CuttingDie): string => {
  const has = isExistingDie(die) || isFreeTooling(die.status);
  return [has ? "die" : "new die", die.number].filter(Boolean).join(" ");
};

/** The die laid out on its sheet when it can be, and the pieces a stroke cuts out either way. */
const cutOf = <I extends LaminationDieCutInputs>(
  type: LaminationSheetType<I>,
  inputs: I,
  ctx: QuotingContext,
) => {
  const dc = inputs.dieCut;
  const lay = laminationDieLayout(type, inputs, dc?.sheet, ctx);
  const out = lay?.out ?? (dc ? laminationNumberOut(dc) : 1);
  return { dc, lay, out, cutter: dc && cutterOf(dc, out, ctx) };
};

/** The cutter as this job runs it: its set-up, its double-wall speed and what they cost. */
const cutterOf = (dc: LaminationDieCut, out: number, ctx: QuotingContext) => {
  const R = boxesRatesOf(ctx);
  const row = R.machines.find((m) => m.key === dc.machine);
  if (!row) return null;
  const speed = num(row.pcsPerHrDW) > 0 ? num(row.pcsPerHrDW) : num(row.pcsPerHr);
  // Its speed is strokes: each cuts the number out.
  return {
    ...machineCalc({ ...row, basis: "sheet", pcsPerHr: speed * out }, ctx.settings),
    stripPerPc: strippedByHand(dc.machine) ? num(R.stripPerPc) * dc.stripDiff : 0,
    stripMachineCode: R.stripMachineCode,
  };
};

/**
 * The columns with a step after the laminator: `costsOf` its costs a piece by row, for the good
 * pieces and the pieces made, and its hours.
 */
export const withLaminatedStep = (
  columns: ReadonlyArray<CalcColumn>,
  step: { readonly setupHrs: number; readonly pcsPerHr: number },
  costsOf: (qty: number, made: number) => Readonly<Record<string, number>>,
): ReadonlyArray<CalcColumn> =>
  columns.map((col) => {
    if (!(col.qty > 0)) return col;
    const made = num(col.values.made) || col.qty;
    const costs = costsOf(col.qty, made);
    const added = Object.values(costs).reduce((a, x) => a + x, 0);
    const cost = col.costPerPc + added;
    const price = col.pricePerPc + priceFromMargin(added, col.gpPct);
    const hours = num(step.setupHrs) + (step.pcsPerHr > 0 ? made / step.pcsPerHr : 0);
    const labourHrs = col.labourHrs + hours;
    const total = price * col.qty;
    return {
      ...col,
      costPerPc: cost,
      pricePerPc: price,
      total,
      marginPct: marginOf(price, cost),
      labourHrs,
      values: {
        ...col.values,
        ...costs,
        costShown: cost,
        sell: price,
        orderTotal: total,
        labourHrs,
      },
    };
  });

/** A step after the laminator, one person on it, on the route of a won quote. */
export const laminatedStepRoute = (
  step: Pick<SpecRouteDraft, "machineKey" | "label" | "runPerHour">,
  setupHrs: number,
  machineCode: string | null | undefined,
): SpecRouteDraft => ({
  ...step,
  setupMinutes: Math.round(num(setupHrs) * 600) / 10,
  basis: "pieces",
  operators: 1,
  machineCode: machineCode ?? null,
});

/** Rows of a step after the laminator, put in above the total cost. */
export const beforeCost = (
  rows: ReadonlyArray<CalcRow>,
  added: ReadonlyArray<CalcRow>,
): ReadonlyArray<CalcRow> => {
  const at = rows.findIndex((r) => r.key === "costShown");
  return [...rows.slice(0, at), ...added, ...rows.slice(at)];
};

/** A laminated type's `engine` with die cutting after the laminator. */
export const withLaminationDieCut = <I extends LaminationDieCutInputs>(
  engine: QuoteEngine<I>,
  type: LaminationSheetType<I>,
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const dieCut = readDieCut(recordOf(raw).dieCut);
    return dieCut === null ? inputs : { ...inputs, dieCut };
  },
  calc: (inputs, ctx): CalcResult => {
    const { dc, lay, out, cutter } = cutOf(type, inputs, ctx);
    const result = lay ? calcOnDieSheet(engine, type, inputs, lay, ctx) : engine.calc(inputs, ctx);
    if (!dc || !cutter) return result;
    const label = LAMINATION_DIE_CUTTERS[dc.machine];
    const cutting: ReadonlyArray<CalcRow> = [
      { key: "dcSetup", label: `${label} set-up`, fmt: "money4", section: "Die cutting" },
      {
        key: "dcRun",
        label: `${label} die cutting`,
        fmt: "money4",
        ...(cutter.hourly > 0 ? {} : { hint: "no rate" }),
      },
      ...(cutter.stripPerPc > 0
        ? [
            {
              key: "dcStrip",
              label: `Hand stripping (difficulty ${dc.stripDiff})`,
              fmt: "money4" as const,
            },
          ]
        : []),
    ];
    const hasRate = cutter.hourly > 0 && cutter.pcsPerHr > 0;
    return {
      ...result,
      columns: withLaminatedStep(result.columns, cutter, (qty, made) => ({
        dcSetup: cutter.setup / qty,
        dcRun: cutter.perPc * (made / qty),
        dcStrip: cutter.stripPerPc * (made / qty),
      })),
      rows: beforeCost(result.rows, cutting),
      warnings: [
        ...result.warnings,
        ...(hasRate ? [] : [noCutterRate(dc.machine)]),
        ...(isDieUnsaid(dc.die) && result.columns.some((c) => c.costPerPc > 0)
          ? [dieNotSaid()]
          : []),
      ],
      summary: [
        ...result.summary,
        {
          label: "Die cutting",
          value: `${label}, after laminating · ${intText(cutter.pcsPerHr)} pcs/hr${
            out > 1 ? ` (${out} out)` : ""
          }`,
        },
        { label: "Cutting die", value: dieText(dc.die) },
      ],
      oneTime: [...result.oneTime, ...dieCharges(dc.die)],
    };
  },
  describe: (inputs, ctx) => {
    const d = engine.describe(inputs, ctx);
    const dc = inputs.dieCut;
    return dc
      ? {
          ...d,
          lines: [
            ...d.lines,
            `${LAMINATION_DIE_CUTTERS[dc.machine]} die cut after laminating`,
            ...(isExistingDie(dc.die) ? ["Uses your existing cutting die"] : []),
          ],
        }
      : d;
  },
  toSpec: (inputs, column, ctx) => {
    const { dc, lay, out, cutter } = cutOf(type, inputs, ctx);
    const draft = lay
      ? specOnDieSheet(engine, type, inputs, lay, column, ctx)
      : engine.toSpec(inputs, column, ctx);
    if (!dc || !cutter) return draft;
    const label = `${LAMINATION_DIE_CUTTERS[dc.machine]} die cut after laminating`;
    const steps: ReadonlyArray<SpecRouteDraft> = [
      laminatedStepRoute(
        { machineKey: dc.machine, label, runPerHour: cutter.pcsPerHr },
        cutter.setupHrs,
        cutter.machineCode,
      ),
      ...(cutter.stripPerPc > 0
        ? [
            laminatedStepRoute(
              {
                machineKey: "stripping",
                label: `Hand strip waste (difficulty ${dc.stripDiff})`,
                runPerHour: 1000,
              },
              0,
              cutter.stripMachineCode,
            ),
          ]
        : []),
    ];
    return {
      ...draft,
      description: `${draft.description}, die cut`,
      dieCut: true,
      ...(dc.die.number ? { dieRef: dc.die.number } : {}),
      route: [...draft.route, ...steps],
      jobNotes: [
        ...draft.jobNotes,
        `${label}: ${dieNoteText(dc.die)}, ${
          out > 1 ? `${out} laminated pieces to a stroke` : "one laminated piece to a stroke"
        }`,
      ],
      ...(draft.kit
        ? { kit: { ...draft.kit, dieCut: true as const, route: [...draft.kit.route, ...steps] } }
        : {}),
    };
  },
});
