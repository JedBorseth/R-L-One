import { useAtomValue } from "@effect/atom-react";
import { addLeadDays, type IsoDate } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { proposedDueDateQuery } from "@/rpc/setup";

/**
 * The due date to suggest from `from`: `days` later, or the sales lead time (Setup › Document
 * numbers) when left out, stepping over the days the production calendar has the plant shut.
 * Null until it has loaded; if it can't be, the plain days count.
 */
export function useProposedDueDate(from: string, days?: number): string | null {
  const result = useAtomValue(
    proposedDueDateQuery({ from: from as IsoDate, ...(days === undefined ? {} : { days }) }),
  );
  if (AsyncResult.isSuccess(result)) return result.value.dueOn;
  return AsyncResult.isFailure(result) ? addLeadDays(from, days ?? 0) : null;
}
