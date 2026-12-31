import { useAtomValue } from "@effect/atom-react";
import { waitsForBoard } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { jobBoardStatusQuery } from "@/rpc/queues";

/**
 * The day job `woNo` runs, while it still waits for board: what `afterRunText` checks a board
 * line's day against, as the PO page and Board to order do. Null for no job, one with no day, one
 * with all its sheets, and for staff who may not see jobs.
 */
export function useBoardRunsOn(woNo: number | null): string | null {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(woNo !== null && canCall("jobBoardStatus"), () =>
      jobBoardStatusQuery(todayIso(), woNo ?? 0),
    ),
  );
  const job = AsyncResult.isSuccess(result)
    ? result.value?.find((status) => status.woNo === woNo)
    : undefined;
  return job !== undefined && waitsForBoard(job) ? job.runsOn : null;
}
