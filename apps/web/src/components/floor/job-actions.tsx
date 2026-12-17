import { useAtomValue } from "@effect/atom-react";
import type { WorksOrder } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageCheckIcon, PackageOpenIcon, TagIcon } from "lucide-react";
import { useState } from "react";
import { BookToStockDialog } from "@/components/production/book-to-stock-dialog";
import {
  BoardRequirement,
  IssueMaterialDialog,
} from "@/components/production/issue-material-dialog";
import { isOutstanding } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { worksOrderQuery } from "@/rpc/production";
import { bigButton, card } from "./touch";

/**
 * Board in and stock out at the machine: issue the job's board, book what came off to stock
 * and print its pallet labels, with the office's own dialogs, so the floor can finish a job.
 */
export function FloorJobActions({
  woNo,
  kitJob = false,
}: {
  readonly woNo: number;
  /** A kit's assembly goes to stock by assembling it, in the office. */
  readonly kitJob?: boolean;
}) {
  const result = useAtomValue(worksOrderQuery(woNo));
  return AsyncResult.builder(result)
    .onInitial(() => <Skeleton className="h-32 rounded-2xl" />)
    .onFailure(() => null)
    .onSuccess((job) => <Actions job={job} kitJob={kitJob} />)
    .render();
}

function Actions({ job, kitJob }: { readonly job: WorksOrder; readonly kitJob: boolean }) {
  const { canCall } = useAccess();
  const [issueOpen, setIssueOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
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
  if (!canIssue && !canStock && !labels) return null;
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
        {canIssue && (
          <Button
            variant={boardMissing ? "default" : "outline"}
            className={bigButton}
            onClick={() => setIssueOpen(true)}
          >
            <PackageOpenIcon />
            Issue board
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
            <Link to="/production/$woNo/labels" params={{ woNo: String(job.woNo) }}>
              <TagIcon />
              Print labels
            </Link>
          </Button>
        )}
      </div>
      <IssueMaterialDialog job={job} open={issueOpen} onOpenChange={setIssueOpen} />
      <BookToStockDialog job={job} open={stockOpen} onOpenChange={setStockOpen} />
    </section>
  );
}
