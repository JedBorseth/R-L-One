import { countryOfRegion, regionCountryMismatch, regionProblem } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { invalid } from "../shared/refusals.ts";

/**
 * The `country` column of an address in `region`, whose country was given or not. With `fill`, one
 * left out is the province's or state's: a US state is in the US, not the CA every address starts
 * as, so it is taxed and its BOL printed as such. Refuses a state given with the other country,
 * and two letters that are no province or state ("BR", from a name cut short).
 */
export const placeCountry = (region = "", country: string | undefined, fill = true) => {
  const problem =
    regionProblem(region, country ?? "") ??
    (country === undefined ? null : regionCountryMismatch(region, country));
  if (problem !== null) return Effect.fail(invalid(problem));
  const within = fill && country === undefined ? countryOfRegion(region) : null;
  return Effect.succeed(within === null ? {} : { country: within });
};
