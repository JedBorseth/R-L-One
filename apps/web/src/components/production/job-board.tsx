import type { JobBoard } from "@rl-one/domain";
import { CheckIcon, XIcon } from "lucide-react";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * A job's board as the planning screens show it (`JobBoard` from the server): the grade, the
 * stock and where it is, and OrderlineBOX's material flag, a tick when the board the job still
 * needs is here and a cross when it is short.
 */

/** "ECT 32 C" or the stock sheet's part number. */
export const boardGradeText = (board: JobBoard): string =>
  [board.grade, board.fluteCode].filter(Boolean).join(" ") || board.partNo || "Board";

/**
 * "In: WHSE, BAY2" / "550 in stock: WHSE" / "550 in stock, promised to other jobs" /
 * "PO 4211 due 12/18/26" / "To order".
 */
export const boardWhereText = (board: JobBoard): string => {
  const where = board.locations.length > 0 ? `: ${board.locations.join(", ")}` : "";
  if (board.state === "issued") return "Issued";
  if (board.heldQty > 0) return `${formatInteger(board.heldQty)} held${where}`;
  if (board.source === "stock" && board.stockQty > 0) {
    const promised =
      !board.inStock && board.promisedQty > 0
        ? `, ${formatInteger(board.promisedQty)} more promised to other jobs`
        : "";
    return `${formatInteger(board.stockQty)} in stock${where}${promised}`;
  }
  if (board.onOrderQty > 0) {
    const po = board.poNo === null ? "On order" : `PO ${board.poNo}`;
    return board.dueOn ? `${po} due ${formatDate(board.dueOn)}` : po;
  }
  if (board.source === "stock") {
    return board.promisedQty > 0
      ? `${formatInteger(board.promisedQty)} in stock, promised to other jobs`
      : "None in stock";
  }
  return "To order";
};

/** One line: grade, then where it is. */
export const boardSummaryText = (board: JobBoard): string =>
  `${boardGradeText(board)} · ${boardWhereText(board)}`;

/** The tick or cross, with words for screen readers and tooltips. */
export function BoardStockFlag({
  board,
  className,
}: {
  readonly board: JobBoard;
  readonly className?: string;
}) {
  const label = board.inStock ? "Board in stock" : "Board short";
  const Icon = board.inStock ? CheckIcon : XIcon;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-board={board.inStock ? "in-stock" : "short"}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-full",
        board.inStock ? "bg-success-soft text-success-ink" : "bg-critical-soft text-critical-ink",
        className,
      )}
    >
      <Icon className="size-3" strokeWidth={3} />
    </span>
  );
}
