import { boardToIssue, type WorksOrder } from "@rl-one/domain";
import { formatInteger, formatNumber } from "@/lib/format";

/**
 * The board a job needs against what is issued: sheets needed (quantity over the number up,
 * no overs), the stock board overage on top when it applies (not on the job's own board ordered
 * for what the stock sheets leave), the sheets to issue in all,
 * issued, and still to issue. `overagePct` defaults to the job's own
 * (`WorksOrder.boardOveragePct`); the issue dialog passes the percent chosen in it. Null when
 * the job needs no board. Once a booking has said all its board is used ("Material issue
 * complete"), nothing is still to issue.
 */
export function boardRequirement(job: WorksOrder, overagePct: number = job.boardOveragePct) {
  if (job.boardRequiredQty === null) return null;
  const rest = job.boardRestQty;
  const required = boardToIssue(job.boardRequiredQty, rest, overagePct);
  const left = required - job.boardIssuedQty;
  const complete = job.boardIssueCompletedAt !== null;
  return {
    /** Sheets the job needs, without the overage. */
    needed: job.boardRequiredQty,
    /** Of those, its own board ordered beside the stock sheets chosen: no overage on them. */
    rest,
    /** The sheets that come from stock, without the overage and with it. */
    stock: job.boardRequiredQty - rest,
    stockRequired: required - rest,
    /** Percent; 0 when no overage applies. */
    overagePct,
    /** Sheets to issue in all: needed plus the overage. */
    required,
    issued: job.boardIssuedQty,
    /** A booking said all the board is used: none is still to issue. */
    complete,
    toIssue: complete ? 0 : Math.max(0, left),
    /** Issued beyond what the job is to be issued (its overage included). */
    over: Math.max(0, -left),
  };
}

/**
 * "500 sheets needed · 300 issued · 200 to issue"; with stock board's overage, "400 needed +
 * 5% = 420 sheets · ..."; with its own board ordered beside them, "100 from stock + 5% = 105, and 50
 * of its own board = 155 sheets · ...". "· all issued" once it is, "· 20 over" when more went out than that.
 * Null when the job needs no board.
 */
export function BoardRequirement({
  job,
  overagePct,
  className,
  inline = false,
}: {
  readonly job: WorksOrder;
  /** The overage, percent; defaults to the job's. */
  readonly overagePct?: number;
  readonly className?: string;
  /** Inside a line of other text (a span, not a paragraph). */
  readonly inline?: boolean;
}) {
  const need = boardRequirement(job, overagePct);
  if (need === null) return null;
  const Tag = inline ? "span" : "p";
  return (
    <Tag className={className}>
      {need.overagePct > 0 && need.rest > 0 ? (
        <>
          <span className="text-foreground font-medium tabular">{formatInteger(need.stock)}</span>{" "}
          from stock + {formatNumber(need.overagePct)}% = {formatInteger(need.stockRequired)}, and{" "}
          {formatInteger(need.rest)} of its own board ={" "}
          <span className="text-foreground font-medium tabular">
            {formatInteger(need.required)}
          </span>{" "}
          sheets ·{" "}
        </>
      ) : need.overagePct > 0 ? (
        <>
          <span className="text-foreground font-medium tabular">{formatInteger(need.needed)}</span>{" "}
          needed + {formatNumber(need.overagePct)}% ={" "}
          <span className="text-foreground font-medium tabular">
            {formatInteger(need.required)}
          </span>{" "}
          sheets ·{" "}
        </>
      ) : (
        <>
          <span className="text-foreground font-medium tabular">
            {formatInteger(need.required)}
          </span>{" "}
          sheets needed ·{" "}
        </>
      )}
      <span className="text-foreground font-medium tabular">{formatInteger(need.issued)}</span>{" "}
      issued ·{" "}
      {need.over > 0 ? (
        <span className="text-warning-ink font-medium tabular">
          {formatInteger(need.over)} over
        </span>
      ) : need.complete && need.issued < need.required ? (
        "issue complete"
      ) : need.toIssue > 0 ? (
        <>
          <span className="text-foreground font-medium tabular">{formatInteger(need.toIssue)}</span>{" "}
          to issue
        </>
      ) : (
        "all issued"
      )}
    </Tag>
  );
}
