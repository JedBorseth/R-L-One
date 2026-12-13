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
