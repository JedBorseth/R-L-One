import { useAtomValue } from "@effect/atom-react";
import { boardMsf, type JobSheet, sheetFt2Of } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Panel } from "@/components/app/page";
import { useAccess } from "@/lib/access";
import { formatInteger, formatNumber } from "@/lib/format";
import { sizeInches } from "@/lib/units";
import { jobSheetQuery } from "@/rpc/production";

/**
 * The board the job needs, as its job sheet prints it: each board (the box's, a second
 * component's, a laminated box's inner sleeve) with its sheet, the sheets the quantity needs
 * and their MSF, so whoever decides between stock sheets and an order sees how much board it
 * is. A job decided onto stock sheets shows those sheets. Nothing for a job with no board, or
 * for staff who can't see the job sheet.
 */
export function JobBoardPanel({ woNo }: { readonly woNo: number }) {
  if (!useAccess().canCall("getJobSheet")) return null;
  return <LoadedJobBoardPanel woNo={woNo} />;
}

interface BoardLine {
  readonly label: string;
  readonly grade: string;
  readonly what: string;
  readonly sheet: ReadonlyArray<number>;
  readonly sheets: number;
  readonly msf: number;
}

/** The job's boards, one line each. */
export const jobBoardLines = (sheet: JobSheet): ReadonlyArray<BoardLine> => {
  const board = sheet.board;
  if (!board) return [];
  const what = (b: NonNullable<JobSheet["board"]>) =>
    [
      b.grade,
      b.source === "stock"
        ? `stock sheet ${b.partNo ?? ""}`.trim()
        : (b.supplierName ?? b.supplierCode ?? "ordered for the job"),
    ].join(" · ");
  const inner = sheet.innerSleeve?.board ?? null;
  const second = sheet.secondComponent;
  // A partition's pieces cut separately (Trello card 121): its long and short pieces.
  const pieces = sheet.partition !== null && second !== null;
  return [
    {
      label: inner ? "Outer" : pieces ? "Long pieces" : second ? "Component 1" : "Board",
      grade: board.grade,
      what: what(board),
      sheet: [board.sheetDeckle16ths, board.sheetChop16ths],
      sheets: board.sheetsRequired,
      msf: board.msf,
    },
    ...(board.rest
      ? [
          {
            label: "The rest, its own board",
            grade: board.rest.grade,
            what: `${board.rest.grade} · the stock sheets make too few`,
            sheet: [board.rest.sheetDeckle16ths, board.rest.sheetChop16ths],
            sheets: board.rest.sheets,
            msf: boardMsf(
              board.rest.sheets,
              sheetFt2Of(board.rest.sheetDeckle16ths, board.rest.sheetChop16ths),
            ),
          },
        ]
      : []),
    ...(second
      ? [
          {
            label: pieces ? "Short pieces" : "Component 2",
            grade: board.grade,
            what: `${board.grade} · its own sheets`,
            sheet: [second.sheetDeckle16ths, second.sheetChop16ths],
            sheets: second.sheetsRequired,
            msf: second.msf,
          },
        ]
      : []),
    ...(inner
      ? [
          {
            label: "Inner sleeve",
            grade: inner.grade,
            what: what(inner),
            sheet: [inner.sheetDeckle16ths, inner.sheetChop16ths],
            sheets: inner.sheetsRequired,
            msf: inner.msf,
          },
        ]
      : []),
  ];
};

function LoadedJobBoardPanel({ woNo }: { readonly woNo: number }) {
  const result = useAtomValue(jobSheetQuery(woNo));
  if (!AsyncResult.isSuccess(result)) return null;
  const lines = jobBoardLines(result.value);
  if (lines.length === 0) return null;
  // A partition with no pieces on file: nothing says how many sheets, unless someone chose them.
  if (result.value.gaps.includes("pieces") && lines.every((l) => l.sheets === 0)) return null;
  const total = lines.reduce((sum, l) => sum + l.msf, 0);
  return (
    <Panel
      title="Board needed"
      description="Sheets the quantity needs, no overs, as the job sheet prints them"
    >
      <dl
        className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 text-sm"
        data-testid="job-board-needed"
      >
        {lines.map((l) => (
          <div key={l.label} className="contents">
            <dt className="min-w-0">
              <div className="font-medium">{l.label}</div>
              <div className="text-muted-foreground truncate text-xs">{l.what}</div>
              {l.sheet.every((s) => s > 0) && (
                <div className="text-muted-foreground text-xs">{sizeInches(l.sheet)} sheet</div>
              )}
            </dt>
            <dd className="text-right tabular">
              <div className="font-medium" data-testid="job-board-msf">
                {formatNumber(l.msf)} MSF
              </div>
              <div className="text-muted-foreground text-xs">
                {formatInteger(l.sheets)} {l.sheets === 1 ? "sheet" : "sheets"}
              </div>
            </dd>
          </div>
        ))}
        {/* A total only adds up one board: a sleeve of another grade is ordered apart. */}
        {lines.length > 1 && lines.every((l) => l.grade === lines[0]!.grade) && (
          <>
            <dt className="border-t pt-2 font-medium">Total</dt>
            <dd
              className="border-t pt-2 text-right font-medium tabular"
              data-testid="job-board-total"
            >
              {formatNumber(total)} MSF
            </dd>
          </>
        )}
      </dl>
    </Panel>
  );
}
