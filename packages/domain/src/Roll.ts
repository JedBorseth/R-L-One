/**
 * Chipboard rolls are bought and received by weight and stocked in pounds. A roll part's
 * width and basis weight (lb per MSF) turn a weight into the area it holds (MSF, what
 * costing uses) and the length off the roll (linear feet, what the floor sees):
 *
 *   tons    = lb ÷ 2,000
 *   MSF     = lb ÷ basis weight
 *   lin ft  = MSF × 1,000 ÷ (width in ÷ 12) = MSF × 12,000 ÷ width in
 *
 * Pure functions, shared by the server and the web app.
 */

/** Pounds in the ton rolls are priced by (a short ton, as rl-erp's `chipRoll.tonLbs`). */
export const LB_PER_TON = 2000;

/** A weight of roll stock in every unit RL One shows it in. */
export interface RollFigures {
  readonly lbs: number;
  readonly tons: number;
  readonly msf: number;
  readonly linFt: number;
}

const finite = (v: number) => (Number.isFinite(v) ? v : 0);

/** Tons, MSF and linear feet of `lbs` of a roll `widthIn` wide weighing `lbPerMsf`. */
export const rollFigures = (lbs: number, widthIn: number, lbPerMsf: number): RollFigures => {
  const msf = lbPerMsf > 0 ? lbs / lbPerMsf : 0;
  return {
    lbs: finite(lbs),
    tons: finite(lbs / LB_PER_TON),
    msf: finite(msf),
    linFt: widthIn > 0 ? finite((msf * 12000) / widthIn) : 0,
  };
};

/** The weight, lb, of `msf` of board at `lbPerMsf`. */
export const msfToLbs = (msf: number, lbPerMsf: number) => finite(msf * lbPerMsf);

/** The weight, lb, of `linFt` off a roll `widthIn` wide at `lbPerMsf`. */
export const linFtToLbs = (linFt: number, widthIn: number, lbPerMsf: number) =>
  finite(((linFt * widthIn) / 12000) * lbPerMsf);

/** A price per ton as a price per MSF of board at `lbPerMsf`. */
export const perTonToPerMsf = (perTon: number, lbPerMsf: number) =>
  finite((perTon * lbPerMsf) / LB_PER_TON);

/** Square feet in 1,000 sq ft (one MSF): basis weights are pounds per MSF. */
export const SQ_FT_PER_MSF = 1000;

/**
 * The roll width a job's sheets come off best, and the linear feet they take (Trello card 72).
 * Sheets are laid side by side across the roll, as many as fit, and cut off in rows down it; the
 * trim at the edge and a part row at the end are the waste. Each width is tried with the sheet's
 * width across the roll and, unless the grade is directional (sheets must follow the grain),
 * turned with its length across. The fit that uses least board wins; on a tie the one with less
 * edge trim, then the narrower roll, then the sheet not turned.
 */
export interface RollFit {
  readonly widthIn: number;
  /** Sheets side by side across the roll. */
  readonly across: number;
  /** The sheet's length runs across the roll instead of its width. */
  readonly turned: boolean;
  /** Rows cut down the roll. */
  readonly rows: number;
  /** Linear feet off the roll, waste included. */
  readonly linFt: number;
  /** Square feet off the roll (linear feet x the roll width), waste included. */
  readonly sqFt: number;
  /** Square feet of the sheets themselves. */
  readonly usedSqFt: number;
  /** Edge trim across the roll, inches. */
  readonly trimIn: number;
  /** Share of the board taken that is waste, 0 to 1. */
  readonly wastePct: number;
}

const EPS = 1e-9;

/** Feet used come back from rounded pounds and feet: this much short must not lose a cut. */
const USED_ROUNDING_FT = 0.1;

export const bestRollFit = (input: {
  readonly sheetWidthIn: number;
  readonly sheetLengthIn: number;
  readonly sheets: number;
  readonly widthsIn: ReadonlyArray<number>;
  readonly directional: boolean;
}): RollFit | null => {
  const { sheetWidthIn: w, sheetLengthIn: l, sheets } = input;
  if (!(w > 0) || !(l > 0) || !(sheets > 0)) return null;
  const usedSqFt = (sheets * w * l) / 144;
  let best: RollFit | null = null;
  for (const widthIn of input.widthsIn) {
    if (!(widthIn > 0)) continue;
    const ways = input.directional
      ? [{ across: w, down: l, turned: false }]
      : [
          { across: w, down: l, turned: false },
          { across: l, down: w, turned: true },
        ];
    for (const way of ways) {
      const across = Math.floor(widthIn / way.across + EPS);
      if (across < 1) continue;
      const rows = Math.max(0, Math.ceil(sheets / across - EPS));
      const linFt = (rows * way.down) / 12;
      const sqFt = (linFt * widthIn) / 12;
      const fit: RollFit = {
        widthIn,
        across,
        turned: way.turned,
        rows,
        linFt,
        sqFt,
        usedSqFt,
        trimIn: widthIn - across * way.across,
        wastePct: sqFt > 0 ? Math.max(0, 1 - usedSqFt / sqFt) : 0,
      };
      if (best === null || better(fit, best)) best = fit;
    }
  }
  return best;
};

const better = (a: RollFit, b: RollFit) => {
  if (Math.abs(a.sqFt - b.sqFt) > 1e-6) return a.sqFt < b.sqFt;
  if (Math.abs(a.trimIn - b.trimIn) > 1e-6) return a.trimIn < b.trimIn;
  if (a.widthIn !== b.widthIn) return a.widthIn < b.widthIn;
  return !a.turned && b.turned;
};

/** The fit of a job's sheets on one roll width: `bestRollFit` with that width alone. */
export const rollFitAt = (input: {
  readonly sheetWidthIn: number;
  readonly sheetLengthIn: number;
  readonly sheets: number;
  readonly widthIn: number;
  readonly directional: boolean;
}): RollFit | null => bestRollFit({ ...input, widthsIn: [input.widthIn] });

/** Feet a job has already taken off a roll. */
export interface JobRollUsed {
  readonly widthIn: number;
  readonly linFt: number;
}

/** One roll planned for a job, as `planJobRolls` reads it. */
export interface JobRollInput {
  readonly widthIn: number;
  /** Linear feet on the roll free to this job (what it holds less other jobs' holds). */
  readonly availableLinFt: number;
  /** Linear feet the planner typed; null = work them out. */
  readonly linFt: number | null;
}

/** What one planned roll gives the job. */
export interface JobRollFigures {
  /** Null when the sheet does not fit across the roll either way. */
  readonly across: number | null;
  readonly turned: boolean;
  /** Length of each cut down the roll, inches (the sheet's size that runs down it). */
  readonly cutIn: number | null;
  /** Cuts the roll's feet give (whole cuts after any set-up waste). */
  readonly cuts: number;
  /** Edge trim across the roll, inches. */
  readonly trimIn: number | null;
  /** Sheets the roll covers. */
  readonly sheets: number;
  /** The planned linear feet: the planner's, else the worked-out feet. */
  readonly linFt: number;
  /** The feet as worked out, set-up waste included on the first roll. */
  readonly calculatedLinFt: number;
  /** Set-up waste on this roll's feet, linear feet (the first roll carries it). */
  readonly wasteLinFt: number;
  /** More feet planned than the roll has free. */
  readonly short: boolean;
}

/**
 * The linear feet a job takes off each roll planned for it (Trello card 99):
 *
 *   sheets across = roll width ÷ the sheet's size across the roll, rounded down
 *   cuts          = sheets needed ÷ sheets across, rounded up
 *   linear feet   = cuts × the sheet's size down the roll, in inches, ÷ 12
 *
 * each way round (the sheet turned too unless the grade is directional), the way that takes
 * least board winning. The first roll carries the set-up waste. With more than one roll, each
 * but the last gives what it has free, and the last takes the rest; feet the planner typed are
 * kept. Rolls already used come first, the set-up waste with them, and the rolls planned cover
 * what those left. `shortSheets` are sheets no roll's feet cover.
 */
export const planJobRolls = (input: {
  readonly sheetWidthIn: number;
  readonly sheetLengthIn: number;
  readonly sheets: number;
  readonly directional: boolean;
  readonly wasteLinFt: number;
  /** What the job has taken off rolls already, first first. */
  readonly used?: ReadonlyArray<JobRollUsed>;
  readonly rolls: ReadonlyArray<JobRollInput>;
}): { readonly rolls: ReadonlyArray<JobRollFigures>; readonly shortSheets: number } => {
  let remaining = Math.max(0, Math.ceil(input.sheets - EPS));
  const out: Array<JobRollFigures> = [];
  const used = input.used ?? [];
  const rolls = [
    ...used.map((u): JobRollInput => {
      const linFt = u.linFt + USED_ROUNDING_FT;
      return { widthIn: u.widthIn, availableLinFt: linFt, linFt };
    }),
    ...input.rolls,
  ];
  for (const [i, roll] of rolls.entries()) {
    const waste = i === 0 ? Math.max(0, input.wasteLinFt) : 0;
    const last = i === rolls.length - 1;
    const fit = rollFitAt({
      sheetWidthIn: input.sheetWidthIn,
      sheetLengthIn: input.sheetLengthIn,
      sheets: remaining > 0 ? remaining : Math.max(1, input.sheets),
      widthIn: roll.widthIn,
      directional: input.directional,
    });
    if (fit === null) {
      const linFt = roll.linFt ?? 0;
      out.push({
        across: null,
        turned: false,
        cutIn: null,
        cuts: 0,
        trimIn: null,
        sheets: 0,
        linFt,
        calculatedLinFt: 0,
        wasteLinFt: 0,
        short: linFt > roll.availableLinFt + 0.05,
      });
      continue;
    }
    const cutIn = fit.turned ? input.sheetWidthIn : input.sheetLengthIn;
    const cutFt = cutIn / 12;
    const needFt = remaining > 0 ? Math.ceil(remaining / fit.across - EPS) * cutFt + waste : 0;
    const calculatedLinFt = last ? needFt : Math.min(needFt, Math.max(0, roll.availableLinFt));
    const linFt = roll.linFt ?? calculatedLinFt;
    const cuts = Math.max(0, Math.floor((linFt - waste) / cutFt + EPS));
    const sheets = Math.min(remaining, cuts * fit.across);
    remaining -= sheets;
    out.push({
      across: fit.across,
      turned: fit.turned,
      cutIn,
      cuts,
      trimIn: fit.trimIn,
      sheets,
      linFt,
      calculatedLinFt,
      wasteLinFt: Math.min(waste, linFt),
      short: linFt > roll.availableLinFt + 0.05,
    });
  }
  return { rolls: out.slice(used.length), shortSheets: remaining };
};

/** One stocked width of a supplier's rolls, as the truck proposal reads it. Pounds throughout. */
export interface TruckWidth {
  readonly key: string;
  /** What a full roll of the width usually weighs. */
  readonly rollLbs: number;
  readonly onHandLbs: number;
  readonly onOrderLbs: number;
  /** Open job demand still to come off this width. */
  readonly demandLbs: number;
  /** The least to keep on hand, in rolls. */
  readonly minRolls: number;
  /** How much the width gets used (recent usage plus demand); ranks the top-up. */
  readonly usageLbs: number;
}

/** How a supplier's trucks are ordered. */
export interface TruckRule {
  /** Rolls that make a full truck: the proposal tops up to this. */
  readonly minRolls: number;
  readonly maxRolls: number | null;
  readonly maxLbs: number | null;
}

export interface TruckLine {
  readonly key: string;
  /** Pounds short: demand plus the minimum less what is on hand and on order. */
  readonly shortLbs: number;
  /** Whole rolls that cover the shortage. */
  readonly shortRolls: number;
  /** Rolls added to fill the truck. */
  readonly topUpRolls: number;
  readonly rolls: number;
  readonly lbs: number;
}

export type TruckWarningKind = "below_full_truck" | "over_max_rolls" | "over_max_lbs";

export interface TruckProposal {
  readonly lines: ReadonlyArray<TruckLine>;
  readonly rolls: number;
  readonly lbs: number;
  readonly warnings: ReadonlyArray<TruckWarningKind>;
}

/**
 * A full truck of rolls for one supplier (Trello card 72): first the rolls each width is short
 * (open job demand plus its minimum, less what is on hand and on order), then rolls of the
 * most-used widths until the truck holds its minimum count. The top-up shares rolls out in
 * proportion to use (each next roll goes to the width with most use per roll already given it),
 * never past the truck's maximum count or weight. Shortages are never cut: a truck that has to
 * go over its maximum says so.
 */
export const proposeTruck = (widths: ReadonlyArray<TruckWidth>, rule: TruckRule): TruckProposal => {
  const lines = widths.map((w) => {
    const shortLbs = Math.max(0, w.demandLbs + w.minRolls * w.rollLbs - w.onHandLbs - w.onOrderLbs);
    const shortRolls = w.rollLbs > 0 ? Math.max(0, Math.ceil(shortLbs / w.rollLbs - EPS)) : 0;
    return { key: w.key, shortLbs, shortRolls, topUpRolls: 0, width: w };
  });
  const count = () => lines.reduce((s, l) => s + l.shortRolls + l.topUpRolls, 0);
  const weight = () =>
    lines.reduce((s, l) => s + (l.shortRolls + l.topUpRolls) * l.width.rollLbs, 0);
  const target = Math.min(rule.minRolls, rule.maxRolls ?? Number.POSITIVE_INFINITY);
  const anyUse = lines.some((l) => l.width.usageLbs > 0);
  const candidates = lines.filter((l) => l.width.rollLbs > 0);
  while (count() < target && candidates.length > 0) {
    const room = rule.maxLbs === null ? Number.POSITIVE_INFINITY : rule.maxLbs - weight();
    let pick: (typeof lines)[number] | null = null;
    let pickScore = Number.NEGATIVE_INFINITY;
    for (const l of candidates) {
      if (l.width.rollLbs > room + EPS) continue;
      const use = anyUse ? l.width.usageLbs : 1;
      const score = use / (l.shortRolls + l.topUpRolls + 1);
      if (score > pickScore + EPS) {
        pick = l;
        pickScore = score;
      }
    }
    if (pick === null) break;
    pick.topUpRolls += 1;
  }
  const rolls = count();
  const lbs = weight();
  const warnings: Array<TruckWarningKind> = [];
  if (rolls > 0 && rolls < rule.minRolls) warnings.push("below_full_truck");
  if (rule.maxRolls !== null && rolls > rule.maxRolls) warnings.push("over_max_rolls");
  if (rule.maxLbs !== null && lbs > rule.maxLbs + EPS) warnings.push("over_max_lbs");
  return {
    lines: lines.map((l) => ({
      key: l.key,
      shortLbs: l.shortLbs,
      shortRolls: l.shortRolls,
      topUpRolls: l.topUpRolls,
      rolls: l.shortRolls + l.topUpRolls,
      lbs: (l.shortRolls + l.topUpRolls) * l.width.rollLbs,
    })),
    rolls,
    lbs,
    warnings,
  };
};
