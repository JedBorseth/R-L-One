import { useAtomSet } from "@effect/atom-react";
import type { JobCadReady } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { DraftingCompassIcon } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { productionKey, setJobCadReadyAtom } from "@/rpc/production";
import { describeFailure } from "./status";

type Cad = JobCadReady | null | undefined;

/** "Alex Doe, 12 Dec 2026": who marked a job's CAD ready and when. */
export const cadReadyBy = (cad: JobCadReady) =>
  [cad.readyBy, formatDate(cad.readyOn)].filter((part) => part !== null).join(", ");

/** Marks a job's CAD ready, or takes the mark off, and says so. */
export function useSetCadReady() {
  const save = useAtomSet(setJobCadReadyAtom, { mode: "promiseExit" });
  return async (woNo: number, ready: boolean) => {
    const exit = await save({ payload: { woNo, ready }, reactivityKeys: [productionKey] });
    if (Exit.isSuccess(exit)) {
      toast.success(ready ? `Job ${woNo}: CAD ready` : `Job ${woNo}: CAD not ready any more`);
    } else {
      toast.error("Couldn't change the CAD mark", { description: describeFailure(exit) });
    }
  };
}

/** "CAD ready" on a planning card; nothing until the job's CAD is marked. */
export function CadReadyLine({
  cad,
  className,
}: {
  readonly cad: Cad;
  readonly className?: string;
}) {
  if (!cad) return null;
  return (
    <span
      title={`CAD ready: ${cadReadyBy(cad)}`}
      className={cn("text-success-ink block truncate", className)}
    >
      <DraftingCompassIcon className="mr-1 inline size-3 align-[-2px]" aria-hidden />
      CAD ready
    </span>
  );
}
