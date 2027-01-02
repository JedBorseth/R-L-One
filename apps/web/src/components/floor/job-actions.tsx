import { useAtomValue } from "@effect/atom-react";
import type { MaterialIssue, WorksOrder } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageCheckIcon, PackageOpenIcon, TagIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import { DialogHead } from "@/components/dialog-parts";
import { BoardRequirement } from "@/components/production/board-requirement";

import { formatDateTime } from "@/components/production/job-detail-tables";

import { isOutstanding } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { worksOrderQuery } from "@/rpc/production";
import { bigButton, card, touchDialog } from "./touch";

const BookToStockDialog = openedLater(() =>
  import("@/components/production/book-to-stock-dialog").then((m) => m.BookToStockDialog),
);
const IssueMaterialDialog = openedLater(() =>
  import("@/components/production/issue-material-dialog").then((m) => m.IssueMaterialDialog),
);
const ReturnIssueDialog = openedLater(() =>
  import("@/components/production/job-lifecycle-dialogs").then((m) => m.ReturnIssueDialog),
);

/**
 * Issue board when the machine's controls may open it too. The window stays here: it is still up when
 * the first of its boards is issued, and the controls no longer say that there is none.
 */
export interface IssueFromControls {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The controls have the button, so it is not shown twice. */
  readonly buttonThere: boolean;
}

/**
 * Board in and stock out at the machine: issue the job's board, return what is left, book what came off to stock
 * and print its pallet labels, with the office's own dialogs at the tablet's sizes, so the floor
 * can finish a job.
 */
export function FloorJobActions({
  woNo,
  kitJob = false,
  issue,
}: {
  readonly woNo: number;
  /** A kit's assembly goes to stock by assembling it, in the office. */
  readonly kitJob?: boolean;
  readonly issue?: IssueFromControls | undefined;
}) {
  const result = useAtomValue(worksOrderQuery(woNo));
  return AsyncResult.builder(result)
    .onInitial(() => <Skeleton className="h-32 rounded-2xl" />)
    .onFailure(() => null)
    .onSuccess((job) => <Actions job={job} kitJob={kitJob} issue={issue} />)
    .render();
}

function Actions({
  job,
  kitJob,
  issue,
}: {
  readonly job: WorksOrder;
  readonly kitJob: boolean;
  readonly issue: IssueFromControls | undefined;
}) {
  const { canCall } = useAccess();
  const [openHere, setOpenHere] = useState(false);
  const issueOpen = issue?.open ?? openHere;
  const setIssueOpen = issue?.onOpenChange ?? setOpenHere;
  const [stockOpen, setStockOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  // Board out to the job that can still go back; undone issues are not listed.
  const returnable = job.materialIssues.filter(
    (i) => i.isBoard && i.reversalOf === null && i.returnableQty > 0,
  );
  const canReturn =
    canCall("reverseMaterialIssue") && isOutstanding(job.status) && returnable.length > 0;
  const boardMissing = job.needsBoard && job.boardIssuedQty <= 0;
  const canIssue = canCall("issueMaterial") && isOutstanding(job.status);
  const canStock =
    canCall("bookToStock") &&
    !kitJob &&
    job.sample === null &&
    job.status !== "cancelled" &&
    !boardMissing;
  const labels = job.pallets.some((p) => p.quantity > 0);
  const waiting = job.madeQty - job.bookedToStockQty;
  if (!canIssue && !canReturn && !canStock && !labels) return null;
  return (
    <section aria-label="Board and stock" className={cn(card, "space-y-3 p-5")}>
      <p className="text-muted-foreground text-lg tabular">
        {job.needsBoard &&
          (job.boardRequiredQty === null ? (
            <>{formatInteger(job.boardIssuedQty)} sheets issued · </>
          ) : (
            <>
              <BoardRequirement job={job} inline /> ·{" "}
            </>
          ))}
        {job.sample === null ? (
          <>
            {formatInteger(job.bookedToStockQty)} of {formatInteger(job.quantity)} in stock
          </>
        ) : (
          <>
            {formatInteger(job.madeQty)} of {formatInteger(job.quantity)} made · a sample, not for
            stock
          </>
        )}
        {waiting > 0 && job.sample === null && (
          <span className="text-warning-ink font-medium">
            {" "}
            · {formatInteger(waiting)} to book to stock
          </span>
        )}
      </p>
      <div className="flex flex-wrap gap-3 *:flex-1">
        {canIssue && !issue?.buttonThere && (
          <Button
            variant={boardMissing ? "default" : "outline"}
            className={bigButton}
            onClick={() => setIssueOpen(true)}
          >
            <PackageOpenIcon />
            Issue board
          </Button>
        )}
        {canReturn && (
          <Button variant="outline" className={bigButton} onClick={() => setReturnOpen(true)}>
            <Undo2Icon />
            Return board
          </Button>
        )}
        {canStock && (
          <Button
            variant={waiting > 0 ? "default" : "outline"}
            className={cn(bigButton, waiting > 0 && "bg-success hover:bg-success/90 text-black")}
            onClick={() => setStockOpen(true)}
          >
            <PackageCheckIcon />
            Book to stock
          </Button>
        )}
        {labels && (
          <Button variant="outline" className={bigButton} asChild>
            <Link
              to="/production/$woNo/labels"
              params={{ woNo: String(job.woNo) }}
              search={{ from: "floor" }}
            >
              <TagIcon />
              Print labels
            </Link>
          </Button>
        )}
      </div>
      <IssueMaterialDialog
        job={job}
        open={issueOpen}
        onOpenChange={setIssueOpen}
        className={touchDialog}
      />
      <ReturnBoard job={job} issues={returnable} open={returnOpen} onOpenChange={setReturnOpen} />
      <BookToStockDialog
        job={job}
        open={stockOpen}
        onOpenChange={setStockOpen}
        className={touchDialog}
        floor
      />
    </section>
  );
}

/**
 * Board left over goes back to stock, onto the pallet it came off, with the office's own dialog.
 * A job issued board more than once asks which issue first.
 */
function ReturnBoard({
  job,
  issues,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly issues: ReadonlyArray<MaterialIssue>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [picked, setPicked] = useState<MaterialIssue | null>(null);
  const issue = picked ?? (issues.length === 1 ? (issues[0] ?? null) : null);
  const close = () => {
    setPicked(null);
    onOpenChange(false);
  };
  if (!open) return null;
  if (issue !== null) {
    return <ReturnIssueDialog job={job} issue={issue} onOpenChange={(o) => !o && close()} />;
  }
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHead title="Return board">Which board is going back?</DialogHead>
        <div className="grid gap-3">
          {issues.map((i) => (
            <Button
              key={i.id}
              variant="outline"
              className={cn(bigButton, "h-auto flex-col items-start gap-0 py-3")}
              onClick={() => setPicked(i)}
            >
              <span>
                {i.partNo} · {formatInteger(i.returnableQty)} sheets
              </span>
              <span className="text-muted-foreground text-base font-normal">
                Issued {formatDateTime(i.issuedAt)}
              </span>
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
