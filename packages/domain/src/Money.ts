/**
 * Rounds to `dp` decimals, a half away from zero, as Postgres rounds a `numeric`: what a screen
 * shows before a save and what the server saves are worked out on either side and must match to
 * the cent. The 15 digits take out the noise of binary arithmetic first (343.70 × 5 / 100 is
 * 17.184999999999999, not 17.185).
 */
export const roundTo = (value: number, dp: number): number => {
  const f = 10 ** dp;
  const n = Math.round(Number((Math.abs(value) * f).toPrecision(15))) / f;
  return value < 0 ? 0 - n : n;
};

/** An amount of money to the cent. */
export const roundMoney = (value: number): number => roundTo(value, 2);

/** An amount of money (or a quantity, kept to 2 decimals too) in whole hundredths. */
export const toCents = (value: number): number => roundTo(value * 100, 0);

/** A share of an amount already in cents (a tax, a percentage), to the whole cent. */
export const roundCents = (cents: number): number => roundTo(cents, 0);
