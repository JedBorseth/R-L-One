import type { JobCadReady } from "@rl-one/domain";
import { DraftingCompassIcon } from "lucide-react";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { productionKey, setJobCadReadyAtom } from "@/rpc/production";
import { useToldChange } from "./use-told-change";

type Cad = JobCadReady | null | undefined;

/** "Alex Doe, 12 Dec 2026": who marked a job's CAD ready and when. */
export const cadReadyBy = (cad: JobCadReady) =>
  [cad.readyBy, formatDate(cad.readyOn)].filter((part) => part !== null).join(", ");

/** Marks a job's CAD ready, or takes the mark off, and says so. */
export function useSetCadReady() {
  const save = useToldChange(setJobCadReadyAtom, [productionKey], "Couldn't change the CAD mark");
  return (woNo: number, ready: boolean) =>
    save({ woNo, ready }, `Job ${woNo}: CAD ${ready ? "ready" : "not ready any more"}`);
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
