import { clamp, num, numOr } from "../common.ts";
import type {
  BaseInputs,
  CalcResult,
  CalcRow,
  QuoteEngine,
  QuotingContext,
  SpecRouteDraft,
} from "../types.ts";
import { machineCalc } from "./boxes/rates.ts";
import { boxesRatesOf } from "./boxes.ts";
import { beforeCost, withLaminatedStep } from "./lamination-die-cut.ts";

/**
 * Gluing the joint of a laminated product (docs/quoting.md, "Gluing a laminated quote"), on the
 * Boxes rates' gluing machine and difficulty. A product joined from two sheets has two joints:
 * each is a pass, on one set-up. For Q good pieces (f = made ÷ Q):
 *
 *   gluing = (set-up ÷ Q + $/hr ÷ pieces/hr × difficulty × joints × f) ÷ (1 − margin)
 */
export interface LaminationGluing {
  /** 1 to 4, times the gluing $ a piece. */
  readonly difficulty: number;
}

export interface LaminationGluingInputs extends BaseInputs {
  /** The joint is glued after laminating; left out when the quote does not price it. */
  readonly gluing?: LaminationGluing;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The gluer as this job runs it: finished pieces an hour, every joint glued. */
const gluerOf = (g: LaminationGluing, joints: number, ctx: QuotingContext) => {
  const row = boxesRatesOf(ctx).machines.find((m) => m.key === "gluing");
  return row
    ? machineCalc({ ...row, pcsPerHr: num(row.pcsPerHr) / (g.difficulty * joints) }, ctx.settings)
    : null;
};

const NOT_GLUED =
  "Gluing the joint is not in this price. Tick Glue the joint unless the box is sold flat or closed another way.";

/**
 * A laminated type's `engine` with gluing its joint; `jointsOf` counts them. A new quote whose
 * product has a glue tab (`hasTab`) starts with it glued, as a slotted box does, and one that has a
 * tab and no gluing says so.
 */
export const withLaminationGluing = <I extends LaminationGluingInputs>(
  engine: QuoteEngine<I>,
  jointsOf: (inputs: I) => number,
  hasTab: (inputs: I) => boolean = () => false,
): QuoteEngine<I> => ({
  ...engine,
  defaults: (ctx) => {
    const inputs = engine.defaults(ctx);
    return hasTab(inputs) ? { ...inputs, gluing: { difficulty: 1 } } : inputs;
  },
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const g = isRecord(raw) ? raw.gluing : undefined;
    return isRecord(g)
      ? {
          ...inputs,
          gluing: { difficulty: clamp(Math.round(numOr(g.difficulty, 1)) || 1, 1, 4) },
        }
      : inputs;
  },
  calc: (inputs, ctx): CalcResult => {
    const result = engine.calc(inputs, ctx);
    const g = inputs.gluing;
    if (!g) {
      return hasTab(inputs) ? { ...result, warnings: [...result.warnings, NOT_GLUED] } : result;
    }
    const joints = jointsOf(inputs);
    const gluer = gluerOf(g, joints, ctx);
    if (!gluer) return result;
    const rows: ReadonlyArray<CalcRow> = [
      { key: "glueSetup", label: "Gluing set-up", fmt: "money4", section: "Gluing the joint" },
      {
        key: "glueRun",
        label: `Gluing ×${g.difficulty}${joints > 1 ? `, ${joints} joints` : ""}`,
        fmt: "money4",
        ...(gluer.hourly > 0 ? {} : { hint: "no rate" }),
      },
    ];
    return {
      ...result,
      columns: result.columns.map((c) => {
        if (!(c.qty > 0)) return c;
        const made = num(c.values.made) || c.qty;
        return withLaminatedStep(
          c,
          { glueSetup: gluer.setup / c.qty, glueRun: (gluer.perPc * made) / c.qty },
          num(gluer.setupHrs) + (gluer.pcsPerHr > 0 ? made / gluer.pcsPerHr : 0),
        );
      }),
      rows: beforeCost(result.rows, rows),
    };
  },
  describe: (inputs, ctx) => {
    const d = engine.describe(inputs, ctx);
    return inputs.gluing ? { ...d, lines: [...d.lines, "Glued"], join: "Glued" } : d;
  },
  toSpec: (inputs, column, ctx) => {
    const draft = engine.toSpec(inputs, column, ctx);
    const g = inputs.gluing;
    const joints = jointsOf(inputs);
    const gluer = g ? gluerOf(g, joints, ctx) : null;
    if (!g || !gluer) return draft;
    const step: SpecRouteDraft = {
      machineKey: "gluing",
      label: `Glue the joint (difficulty ${g.difficulty}${joints > 1 ? `, ${joints} joints` : ""})`,
      setupMinutes: Math.round(num(gluer.setupHrs) * 600) / 10,
      runPerHour: Math.round(gluer.pcsPerHr * 100) / 100,
      basis: "pieces",
      operators: 1,
      machineCode: gluer.machineCode ?? null,
    };
    const { joint, ...rest } = draft;
    return {
      ...rest,
      // A flat laminated sheet has no joint until it is glued into something.
      ...(joint !== undefined && joint !== "none" ? { joint } : {}),
      closure: "glue",
      route: [...draft.route, step],
      jobNotes: [...draft.jobNotes, step.label],
      ...(draft.kit ? { kit: { ...draft.kit, route: [...draft.kit.route, step] } } : {}),
    };
  },
});
