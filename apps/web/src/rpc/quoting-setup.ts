import type { QuotingRatesImpactInput } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";
import { machinesKey } from "./setup";

/**
 * Quoting settings, rate tables and price books: everything the quoting engine reads, in one
 * call (docs/quoting.md). Read it through `useQuotingContext()` in
 * `components/quotes/use-quoting.ts` rather than this atom directly.
 *
 * Every mutation that changes what `getQuotingSetup` returns (settings, rates, price books)
 * passes `quotingSetupKey` so the editor's context refreshes.
 */
export const quotingSetupKey = "quotingSetup";

export const quotingSetupAtom = RlOneClient.query("getQuotingSetup", undefined, {
  // Rate rows read the machines they name.
  reactivityKeys: [quotingSetupKey, machinesKey],
  timeToLive: "10 minutes",
});

/** `{ settings }`: top-level keys replace, omitted keys keep their value. */
export const updateQuotingSettingsMutation = RlOneClient.mutation("updateQuotingSettings");

/**
 * `{ ratesKey, value }`: replaces one rate table (stored raw, merged over the defaults). With an
 * `effectiveDate` to come, what changes waits for that day.
 */
export const setQuotingRatesMutation = RlOneClient.mutation("setQuotingRates");

/** Rate changes of every table waiting for their day (`ScheduledQuotingRates`). */
export const scheduledQuotingRatesAtom = RlOneClient.query(
  "listScheduledQuotingRates",
  {},
  { reactivityKeys: [quotingSetupKey] },
);
export const cancelScheduledQuotingRatesMutation = RlOneClient.mutation(
  "cancelScheduledQuotingRates",
);

/** The items and open quotes a rate change leaves short on margin. */
export const quotingRatesImpactAtom = (input: QuotingRatesImpactInput) =>
  RlOneClient.query("quotingRatesImpact", input, { reactivityKeys: [quotingSetupKey] });

/**
 * The latest Bank of Canada USD/CAD rate RL One has saved (null before the first fetch). The
 * quoting settings read it from `getQuotingSetup`; a new US$ purchase order fills its
 * exchange rate from this, which every signed-in user may read.
 */
export const latestFxRateAtom = RlOneClient.query("latestFxRate", undefined, {
  reactivityKeys: [quotingSetupKey],
});

/** Today's US$ buying and selling rates; read it through `useCadRates()` (`lib/cad-rates.ts`). */
export const exchangeRatesAtom = RlOneClient.query("getExchangeRates", undefined, {
  reactivityKeys: [quotingSetupKey],
  timeToLive: "10 minutes",
});

/** Fetches the bank's rate now; returns the whole setup (it moves `fxUSDCAD` while `fxAuto`). */
export const refreshFxRateMutation = RlOneClient.mutation("refreshFxRate");
