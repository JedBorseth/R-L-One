import { useAtomValue } from "@effect/atom-react";
import type { JobSheet } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { ARRIVES_CUT_TEXT, arrivesCut } from "@/components/production/docket-facts";
import { sheetChecks } from "@/components/production/sheet-gaps";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { jobSheetQuery } from "@/rpc/production";

/**
 * What the item and its job sheet say two ways, with the way to where it is put right. Beside
 * the sheet to be printed it also says that the job has no steps. Nothing when all is well.
 */
export function SheetGapsNotice({
  sheet,
  onPrintPage = false,
}: {
  readonly sheet: JobSheet;
  /** Beside the sheet, so it links back to the job. */
  readonly onPrintPage?: boolean;
}) {
  const { canCall } = useAccess();
  const checks = sheetChecks(sheet);
  const cut = onPrintPage && sheet.operations.length === 0 && arrivesCut(sheet);
  const noSteps =
    onPrintPage && !cut && sheet.gaps.includes("route") && sheet.operations.length === 0;
  if (checks.length === 0 && !noSteps) {
    return cut ? (
      <p role="note" className="text-muted-foreground text-sm print:hidden">
        {ARRIVES_CUT_TEXT}
      </p>
    ) : null;
  }
  return (
    <div
      role="note"
      aria-label={`Check job ${sheet.woNo}`}
      className="bg-warning-soft text-warning-ink flex flex-wrap items-start gap-3 rounded-xl px-4 py-3 text-sm print:hidden"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-60 flex-1 space-y-1">
        {noSteps && <p>Job {sheet.woNo} has no steps, so its sheet has no route.</p>}
        {checks.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {noSteps && (
          <Button size="sm" variant="outline" asChild>
            <Link to="/production/$woNo" params={{ woNo: String(sheet.woNo) }}>
              Set its steps
            </Link>
          </Button>
        )}
        {sheet.specNo !== null && canCall("getSpec") && (
          <Button size="sm" variant="outline" asChild>
            <Link
              to="/specs/$specNo"
              params={{ specNo: sheet.specNo }}
              search={sheet.versionNo === null ? {} : { v: sheet.versionNo }}
            >
              Open item {itemNumber(sheet.specNo, sheet.versionNo)}
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}

/** The same on the job's page. */
export function JobSheetGaps({ woNo }: { readonly woNo: number }) {
  const result = useAtomValue(jobSheetQuery(woNo));
  return AsyncResult.isSuccess(result) ? <SheetGapsNotice sheet={result.value} /> : null;
}
