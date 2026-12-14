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
