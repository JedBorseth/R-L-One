import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { leadTimesAtom } from "@/rpc/setup";

/**
 * The sales lead time (Setup › Document numbers, OrderlineBOX PCKs014), in days: what the due date
 * of a new order line and of an order raised from a quote is proposed at, from its order
 * date. Null until it has loaded.
 */
export function useSalesLeadDays(): number | null {
  const leadTimes = useAtomValue(leadTimesAtom);
  return AsyncResult.isSuccess(leadTimes) ? leadTimes.value.salesDays : null;
}
