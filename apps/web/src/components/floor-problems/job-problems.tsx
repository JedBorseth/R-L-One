import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Panel } from "@/components/app/page";
import { useAccess } from "@/lib/access";
import { jobFloorProblemsQuery } from "@/rpc/floor-problems";
import { FloorProblemsTable } from "./problems-table";

/**
 * The problems the shop floor reported on a job (docs/floor-problems.md), with their photos,
 * on the job's page. Shows nothing for a job without any.
 */
export function JobFloorProblems({ woNo }: { readonly woNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(jobFloorProblemsQuery(woNo));
  const rows = AsyncResult.getOrElse(result, () => []);
  if (!canCall("listFloorProblems") || rows.length === 0) return null;
  const open = rows.filter((p) => p.status !== "fixed").length;
  return (
    <Panel
      title="Problems from the shop floor"
      description={
        open > 0
          ? `${open} not fixed yet. Photos are also in the job's Documents.`
          : "All fixed. Photos are also in the job's Documents."
      }
    >
      <FloorProblemsTable rows={rows} empty="No problems reported." />
    </Panel>
  );
}
