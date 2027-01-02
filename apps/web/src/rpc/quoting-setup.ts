import type { QuotingRatesImpactInput } from "@rl-one/domain";
import { queriesOf, RlOneClient } from "@/rpc-client";
import { machinesKey } from "./setup";

/**
 * Everything the quoting engine reads, in one call (docs/quoting.md). Read it through
 * `useQuotingContext()` (`components/quotes/use-quoting.ts`), not this atom.
 */
export const quotingSetupKey = "quotingSetup";

export const quotingSetupAtom = queriesOf(quotingSetupKey, machinesKey)(
  "getQuotingSetup",
  undefined,
  { timeToLive: "10 minutes" },
);

/** `{ settings }`: top-level keys replace, omitted keys keep their value. */
export const updateQuotingSettingsMutation = RlOneClient.mutation("updateQuotingSettings");

/** Replaces one rate table. With an `effectiveDate` to come, what changes waits for that day. */
export const setQuotingRatesMutation = RlOneClient.mutation("setQuotingRates");

const query = queriesOf(quotingSetupKey);

/** Rate changes of every table waiting for their day (`ScheduledQuotingRates`). */
export const scheduledQuotingRatesAtom = query("listScheduledQuotingRates", {});
export const cancelScheduledQuotingRatesMutation = RlOneClient.mutation(
  "cancelScheduledQuotingRates",
);

/** The items and open quotes a rate change leaves short on margin. */
export const quotingRatesImpactAtom = (input: QuotingRatesImpactInput) =>
  query("quotingRatesImpact", input);

/**
 * The latest USD/CAD rate saved, which every signed-in user may read: a new US$ PO fills its rate
 * from it.
 */
export const latestFxRateAtom = query("latestFxRate");

/** Today's US$ buying and selling rates; read it through `useCadRates()` (`lib/cad-rates.ts`). */
export const exchangeRatesAtom = query("getExchangeRates", undefined, { timeToLive: "10 minutes" });

/** Fetches the bank's rate now; returns the whole setup (it moves `fxUSDCAD` while `fxAuto`). */
export const refreshFxRateMutation = RlOneClient.mutation("refreshFxRate");
