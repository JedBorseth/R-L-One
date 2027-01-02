import { useAtomValue } from "@effect/atom-react";
import type { BoardDecision } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MessageSquareReplyIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { headed } from "@/components/dashboard/panel";
import { DataTable, DataTableSkeleton, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { CustomerLink, JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { date, dateTime } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { boardDecisionsAtom } from "@/rpc/board-decisions";

const AnswerBoardDecisionDialog = openedLater(() =>
  import("@/components/purchasing/board-decisions").then((m) => m.AnswerBoardDecisionDialog),
);

/**
 * "Board decisions sent back" (Trello card 113): the jobs the decider sent back to the office
 * with a question, each with the question, who sent it back and when, and the customer's due
 * date. Nothing is ordered for a job while it waits here, so it stays until the office answers
 * and sends it again (or cancels the decision). Hidden while there are none.
 */
export function BoardDecisionsSentBackPanel() {
  const result = useAtomValue(boardDecisionsAtom("returned"));
  if (AsyncResult.isFailure(result)) return null;
  if (AsyncResult.isSuccess(result) && result.value.length === 0) return null;
  return (
    <Panel
      title="Board decisions sent back"
      description="The decider has a question. Nothing is ordered until you answer and send the job again."
      action={
        <Button variant="ghost" size="sm" className="h-7 text-xs" asChild>
          <Link to="/board-decisions" search={{ view: "returned" }}>
            Open Board decisions
          </Link>
        </Button>
      }
    >
      {AsyncResult.isSuccess(result) ? (
        <SentBack decisions={result.value} />
      ) : (
        <DataTableSkeleton rows={3} columns={6} />
      )}
    </Panel>
  );
}

const helper = createDataTableColumns<BoardDecision>();
const columns = helper.columns([
  helper.accessor("woNo", {
    ...headed("Job"),
    cell: ({ row }) => <JobLink woNo={row.original.woNo} />,
  }),
  helper.accessor("customerName", {
    ...headed("Customer", { priority: 2 }),
    cell: ({ row }) =>
      row.original.customerCode ? (
        <OneLine text={row.original.customerName ?? row.original.customerCode}>
          <CustomerLink code={row.original.customerCode}>
            {row.original.customerName ?? row.original.customerCode}
          </CustomerLink>
        </OneLine>
      ) : (
        <span className="text-muted-foreground">Stock job</span>
      ),
  }),
  helper.accessor("customerDueOn", {
    ...headed("Customer due"),
    cell: (info) => <span className="tabular">{date(info.getValue())}</span>,
  }),
  helper.accessor("returnNote", {
    ...headed("Question"),
    cell: (info) => <span className="whitespace-pre-wrap">“{info.getValue()}”</span>,
  }),
  helper.accessor("returnedAt", {
    ...headed("Sent back", { priority: 1 }),
    cell: ({ row }) => (
      <OneLine className="text-muted-foreground max-w-64">
        {`${row.original.returnedByName ?? "—"} · ${dateTime(row.original.returnedAt)}`}
      </OneLine>
    ),
  }),
  helper.accessor("boardRequiredOn", {
    ...headed("Board needed by", { priority: "phone" }),
    cell: ({ row }) => (
      <span className="tabular">
        {date(row.original.boardRequiredOn)}
        {row.original.boardRequiredEstimated && (
          <span className="text-muted-foreground"> (estimate)</span>
        )}
      </span>
    ),
  }),
  helper.display({
    id: "actions",
    header: () => <span className="sr-only">Answer</span>,
    cell: ({ row }) => <AnswerButton decision={row.original} />,
    meta: { align: "right" },
  }),
]);

function SentBack({ decisions }: { readonly decisions: ReadonlyArray<BoardDecision> }) {
  const table = useDataTable({
    data: decisions,
    columns,
    pageSize: 10,
    getRowId: (d) => String(d.id),
  });
  return <DataTable table={table} dense />;
}

/** The reply box: answer the question and send the job back to the decider. */
function AnswerButton({ decision }: { readonly decision: BoardDecision }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Answer job ${decision.woNo}`}
        onClick={() => setOpen(true)}
      >
        <MessageSquareReplyIcon />
        Answer
      </Button>
      <AnswerBoardDecisionDialog decision={decision} open={open} onOpenChange={setOpen} />
    </>
  );
}
