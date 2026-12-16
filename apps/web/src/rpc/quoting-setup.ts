import { RlOneClient } from "@/rpc-client";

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
  reactivityKeys: [quotingSetupKey],
  timeToLive: "10 minutes",
});

/** `{ settings }`: top-level keys replace, omitted keys keep their value. */
export const updateQuotingSettingsMutation = RlOneClient.mutation("updateQuotingSettings");

/** `{ ratesKey, value }`: replaces one rate table (stored raw, merged over the defaults). */
export const setQuotingRatesMutation = RlOneClient.mutation("setQuotingRates");

/**
 * The latest Bank of Canada USD/CAD rate RL One has saved (null before the first fetch). The
 * quoting settings read it from `getQuotingSetup`; a new US$ purchase order fills its
 * exchange rate from this, which every signed-in user may read.
 */
export const latestFxRateAtom = RlOneClient.query("latestFxRate", undefined, {
  reactivityKeys: [quotingSetupKey],
});

/** Fetches the bank's rate now; returns the whole setup (it moves `fxUSDCAD` while `fxAuto`). */
export const refreshFxRateMutation = RlOneClient.mutation("refreshFxRate");
