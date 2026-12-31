import { useAtomValue } from "@effect/atom-react";
import { canSendForBoardDecision, type WorksOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { SplitIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Code } from "@/components/app/page";
import { SendForBoardDecisionDialog } from "@/components/purchasing/board-decisions";
import {
  type StockBoardJob,
  StockBoardPicker,
  type StockSheetUse,
} from "@/components/purchasing/stock-board-picker";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger, qty } from "@/lib/format";
import { sheetSizeText } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { jobBoardDecisionsAtom } from "@/rpc/board-decisions";
import { jobSheetQuery } from "@/rpc/production";

/**
 * Choosing the stock sheet a sample is cut from, laid out as Board decisions' Decide dialog
 * lays out a job going onto stock: the sheet the sample needs on top (its board, the item's
 * sheet and number up, the sheets it takes), and under it the same stock board picker, on the
 * same list (`listStockBoardSheets`), with its filters, number up, % used and free stock.
 *
 * A sample is nearly always cut from a sheet already in the building, not from board ordered
 * for it, so the picker is the way in. Null when the job's blank isn't known: the picker can't
 * lay it out, and the issue dialog's own board list is used instead.
 */
export function SampleBoardChooser({
  job,
  value,
  onChoose,
  requirement,
  footer,
}: {
  readonly job: WorksOrder;
  /** The chosen stock sheet's part id. */
  readonly value: number | null;
  readonly onChoose: (use: StockSheetUse) => void;
  /** Sheets needed, issued and to issue (the issue dialog's own line). */
  readonly requirement: ReactNode;
  /** Under the picker: the way to board that isn't in stock. */
  readonly footer?: ReactNode;
}) {
  const layout = job.boardLayout;
  const sheetResult = useAtomValue(jobSheetQuery(job.woNo));
  const board = AsyncResult.isSuccess(sheetResult) ? sheetResult.value.board : null;
  const pickerJob = useMemo<StockBoardJob | null>(
    () =>
      layout?.blankWidth16ths && layout.blankLength16ths
        ? {
            woNo: job.woNo,
            blankW: layout.blankWidth16ths / 16,
            blankL: layout.blankLength16ths / 16,
            rotate: layout.rotate,
            partition: layout.partition ?? null,
            blanks: layout.blanks,
            board: { grade: board?.grade ?? "", fluteCode: board?.fluteCode ?? null },
          }
        : null,
    [job.woNo, layout, board],
  );
  if (pickerJob === null) return null;
  if (AsyncResult.isInitial(sheetResult)) return <Skeleton className="h-64 rounded-lg" />;

  const sheetW = board?.sheetDeckle16ths || job.sheetWidth16ths;
  const sheetL = board?.sheetChop16ths || job.sheetLength16ths;
  const numberUp = board?.numberUp ?? layout?.numberUp ?? job.numberUp;
  return (
    <section className="grid gap-3" aria-label="Stock sheet for the sample">
      <div
        className="bg-muted/40 grid gap-1 rounded-lg px-4 py-3 text-sm"
        data-testid="sample-sheet-needed"
      >
        <div className="font-medium">Sheet the sample needs</div>
        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-0.5 tabular">
          <span>{qty(job.quantity)} off</span>
          {board && (
            <span>
              <Code>{board.grade}</Code>
              {board.fluteCode && ` · ${board.fluteCode} flute`}
            </span>
          )}
          {sheetW && sheetL ? (
            <span>
              Item's sheet {sheetSizeText(sheetW, sheetL)}
              {numberUp ? ` (${numberUp} up)` : ""}
            </span>
          ) : null}
          {layout?.blankWidth16ths && layout.blankLength16ths && (
            <span>
              Blank {sheetSizeText(layout.blankWidth16ths, layout.blankLength16ths)}
              {layout.rotate ? ", may turn" : ""}
            </span>
          )}
          <span>{formatInteger(layout?.blanks ?? 0)} blanks</span>
        </div>
        {requirement}
        {board?.source === "mill" && (
          <div className="text-muted-foreground">
            The item's board is ordered for its jobs; a sample is usually cut from a stock sheet
            below.
          </div>
        )}
      </div>
      <StockBoardPicker
        job={pickerJob}
        value={value}
        onChange={onChoose}
        label="Stock sheets for the sample"
      />
      {footer}
    </section>
  );
}

/**
 * Under a sample's stock sheet picker: the way to board that isn't in stock. The office sends
 * the job for a board decision, where purchasing orders it; anyone else is told to ask them.
 */
export function SampleBoardNotInStock({ woNo }: { readonly woNo: number }) {
  const { user, canCall } = useAccess();
  const [open, setOpen] = useState(false);
  const decisions = useAtomValue(
    queryIf(canCall("listBoardDecisions"), () => jobBoardDecisionsAtom(woNo)),
  );
  const office = canSendForBoardDecision(user.permissions) && canCall("listBoardDecisions");
  const waiting = (AsyncResult.getOrElse(decisions, () => null) ?? []).some(
    (d) => d.status === "awaiting_decision" || d.status === "decided" || d.status === "returned",
  );
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <span className="flex-1">
        {waiting
          ? "This job has a board decision open: purchasing is choosing its board on Board decisions."
          : office
            ? "Not in stock? Send the job for a board decision, and purchasing orders its board."
            : "Not in stock? Ask the office to send the job for a board decision, to order its board."}
      </span>
      {office && !waiting && AsyncResult.isSuccess(decisions) && (
        <>
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
            <SplitIcon />
            Send for board decision
          </Button>
          <SendForBoardDecisionDialog woNo={woNo} open={open} onOpenChange={setOpen} />
        </>
      )}
    </div>
  );
}
