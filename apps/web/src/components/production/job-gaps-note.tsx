import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ItemGapsNote } from "@/components/specs/item-gaps-note";
import { jobSheetQuery } from "@/rpc/production";

/**
 * What a job's item has no record of, above its steps and board: the job sheet prints without it.
 * Steps given to the job itself make up for an item with no route.
 */
export function JobGapsNote({
  woNo,
  hasSteps,
}: {
  readonly woNo: number;
  readonly hasSteps: boolean;
}) {
  const result = useAtomValue(jobSheetQuery(woNo));
  if (!AsyncResult.isSuccess(result)) return null;
  const { gaps, specNo } = result.value;
  return <ItemGapsNote gaps={gaps.filter((g) => g !== "route" || !hasSteps)} specNo={specNo} />;
}
