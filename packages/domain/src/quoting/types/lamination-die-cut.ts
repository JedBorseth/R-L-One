import { clamp, intText, marginOf, num, numOr, priceFromMargin } from "../common.ts";
import { isFreeTooling } from "../one-time.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  QuoteEngine,
  QuotingContext,
  SpecRouteDraft,
} from "../types.ts";
import { dieCharges, dieText, isExistingDie, noCutterRate } from "./boxes/calc.ts";
import { DIE_CUTTER_LABELS, DIE_CUTTERS, strippedByHand } from "./boxes/geometry.ts";
import { type CuttingDie, type DieCutter, readDie } from "./boxes/inputs.ts";
import { machineCalc } from "./boxes/rates.ts";
import { boxesRatesOf } from "./boxes.ts";

/**
 * Die cutting a laminated product after it is laminated (docs/quoting.md, "Die cutting a
 * laminated quote"): one laminated piece to a stroke, or as many as the die cuts out, on the Boxes rates' die cutters. The
 * laminated board is at least two walls thick, so a cutter runs at its double-wall speed. For Q
 * good pieces (f = made ÷ Q):
 *
 *   die cutting = (set-up ÷ Q + $/hr ÷ strokes/hr ÷ number out × f + stripping (flatbed) × f) ÷ (1 − margin)
 *
 * The die is a one-time charge, as on a die-cut quote.
 */

export interface LaminationDieCut {
  readonly machine: DieCutter;
  /** Flatbed and handfed hand stripping difficulty 0-4. */
  readonly stripDiff: number;
  /** Laminated pieces the die cuts to a stroke; left out for one, as on every older quote. */
  readonly numberOut?: number;
  /** The die's number, and its one-time cost (or still to be confirmed) when it is a new one. */
  readonly die: CuttingDie;
}

/** The inputs of a type that can be die cut after laminating; left out when it is not. */
export interface LaminationDieCutInputs extends BaseInputs {
  readonly dieCut?: LaminationDieCut;
}

export const LAMINATION_DIE_CUTTERS = DIE_CUTTER_LABELS;

export const newLaminationDieCut = (): LaminationDieCut => ({
  machine: "flatbed",
  stripDiff: 1,
  die: { cost: 0, number: "" },
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Laminated pieces cut to a stroke. */
export const laminationNumberOut = (dc: Pick<LaminationDieCut, "numberOut">): number =>
  Math.max(1, Math.round(num(dc.numberOut)) || 1);

const readDieCut = (raw: unknown): LaminationDieCut | null => {
  if (!isRecord(raw)) return null;
  const d = newLaminationDieCut();
  const out = laminationNumberOut({ numberOut: numOr(raw.numberOut, 1) });
  return {
    machine: DIE_CUTTERS.find((m) => m === raw.machine) ?? d.machine,
    stripDiff: clamp(Math.round(numOr(raw.stripDiff, d.stripDiff)), 0, 4),
    ...(out > 1 ? { numberOut: out } : {}),
    die: readDie(raw.die),
  };
};

/** "die ZZ-1", "new die", "new die ZZ-1": the die for the job notes. */
const dieNoteText = (die: CuttingDie): string => {
  const has = isExistingDie(die) || isFreeTooling(die.status);
  return [has ? "die" : "new die", die.number].filter(Boolean).join(" ");
};

/** The cutter as this job runs it: its set-up, its double-wall speed and what they cost. */
const cutterOf = (dc: LaminationDieCut, ctx: QuotingContext) => {
  const R = boxesRatesOf(ctx);
  const row = R.machines.find((m) => m.key === dc.machine);
  if (!row) return null;
  const speed = num(row.pcsPerHrDW) > 0 ? num(row.pcsPerHrDW) : num(row.pcsPerHr);
  // Its speed is strokes: each cuts the number out.
  return {
    ...machineCalc(
      { ...row, basis: "sheet", pcsPerHr: speed * laminationNumberOut(dc) },
      ctx.settings,
    ),
    stripPerPc: strippedByHand(dc.machine) ? num(R.stripPerPc) * dc.stripDiff : 0,
    stripMachineCode: R.stripMachineCode ?? null,
  };
};

const cutColumn = (
  col: CalcColumn,
  cutter: NonNullable<ReturnType<typeof cutterOf>>,
): CalcColumn => {
  if (!(col.qty > 0)) return col;
  const made = num(col.values.made) || col.qty;
  const f = made / col.qty;
  return withLaminatedStep(
    col,
    {
      dcSetup: cutter.setup / col.qty,
      dcRun: cutter.perPc * f,
      dcStrip: cutter.stripPerPc * f,
    },
    num(cutter.setupHrs) + (cutter.pcsPerHr > 0 ? made / cutter.pcsPerHr : 0),
  );
};

/** A laminated column with a step after the laminator: its costs a piece, by row, and its hours. */
export const withLaminatedStep = (
  col: CalcColumn,
  costs: Readonly<Record<string, number>>,
  hours: number,
): CalcColumn => {
  const added = Object.values(costs).reduce((a, x) => a + x, 0);
  const cost = col.costPerPc + added;
  const price = col.pricePerPc + priceFromMargin(added, col.gpPct);
  const labourHrs = col.labourHrs + hours;
  return {
    ...col,
    costPerPc: cost,
    pricePerPc: price,
    total: price * col.qty,
    marginPct: marginOf(price, cost),
    labourHrs,
    values: {
      ...col.values,
      ...costs,
      costShown: cost,
      sell: price,
      orderTotal: price * col.qty,
      labourHrs,
    },
  };
};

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
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const dieCut = readDieCut(isRecord(raw) ? raw.dieCut : undefined);
    return dieCut === null ? inputs : { ...inputs, dieCut };
  },
  calc: (inputs, ctx): CalcResult => {
    const result = engine.calc(inputs, ctx);
    const dc = inputs.dieCut;
    const cutter = dc ? cutterOf(dc, ctx) : null;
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
      columns: result.columns.map((c) => cutColumn(c, cutter)),
      rows: beforeCost(result.rows, cutting),
      warnings: hasRate ? result.warnings : [...result.warnings, noCutterRate(dc.machine)],
      summary: [
        ...result.summary,
        {
          label: "Die cutting",
          value: `${label}, after laminating · ${intText(cutter.pcsPerHr)} pcs/hr${
            laminationNumberOut(dc) > 1 ? ` (${laminationNumberOut(dc)} out)` : ""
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
    const draft = engine.toSpec(inputs, column, ctx);
    const dc = inputs.dieCut;
    const cutter = dc ? cutterOf(dc, ctx) : null;
    if (!dc || !cutter) return draft;
    const label = `${LAMINATION_DIE_CUTTERS[dc.machine]} die cut after laminating`;
    const steps: ReadonlyArray<SpecRouteDraft> = [
      {
        machineKey: dc.machine,
        label,
        setupMinutes: Math.round(num(cutter.setupHrs) * 600) / 10,
        runPerHour: cutter.pcsPerHr,
        basis: "pieces",
        operators: 1,
        machineCode: cutter.machineCode ?? null,
      },
      ...(cutter.stripPerPc > 0
        ? [
            {
              machineKey: "stripping",
              label: `Hand strip waste (difficulty ${dc.stripDiff})`,
              setupMinutes: 0,
              runPerHour: 1000,
              basis: "pieces" as const,
              operators: 1,
              machineCode: cutter.stripMachineCode,
            },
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
          laminationNumberOut(dc) > 1
            ? `${laminationNumberOut(dc)} laminated pieces to a stroke`
            : "one laminated piece to a stroke"
        }`,
      ],
      ...(draft.kit
        ? { kit: { ...draft.kit, dieCut: true as const, route: [...draft.kit.route, ...steps] } }
        : {}),
    };
  },
});
