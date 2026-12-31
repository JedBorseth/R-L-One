import { useAtomValue } from "@effect/atom-react";
import { addLeadDays, type IsoDate } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { proposedDueDateQuery } from "@/rpc/setup";

/**
 * The due date to suggest from `from`: `days` later, or the sales lead time (Setup › Document
 * numbers) when left out, stepping over the days the production calendar has the plant shut.
 * `workingDays`, a lead time given to a customer, counts only days the plant works instead.
 * Null until it has loaded; if it can't be, the plain days count.
 */
export function useProposedDueDate(
  from: string,
  days?: number,
  workingDays?: number,
): string | null {
  const result = useAtomValue(
    proposedDueDateQuery({
      from: from as IsoDate,
      ...(days === undefined ? {} : { days }),
      ...(workingDays === undefined ? {} : { workingDays }),
    }),
  );
  if (AsyncResult.isSuccess(result)) return result.value.dueOn;
  return AsyncResult.isFailure(result) ? addLeadDays(from, workingDays ?? days ?? 0) : null;
}
