import { useAtomSet } from "@effect/atom-react";
import type { PurchaseOrderLine, PurchaseOrderType } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { isRoll } from "@/components/stock/roll-figures";
import { Checkbox } from "@/components/ui/checkbox";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatNumber } from "@/lib/format";
import { issueMaterialAtom, productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";

/** Sheets of board put into stock: not rolls, nor a charge with no part. */
export const isBoardLine = (
  poType: PurchaseOrderType,
  line: Pick<PurchaseOrderLine, "partId" | "rollWidthIn" | "lbPerMsf">,
) => poType === "board" && line.partId !== null && !isRoll(line);

/** A received line's board, to go to the job it was bought for. */
export interface BoardToIssue {
  readonly poLineId: number;
  readonly woNo: number;
  readonly partId: number;
  readonly quantity: number;
}

/** Whether whoever receives here issues a job's board as it comes in, as they last chose. */
const ISSUE_ON_RECEIPT = "rl-one:issue-on-receipt";
const issuesOnReceipt = () => {
  try {
    return localStorage.getItem(ISSUE_ON_RECEIPT) === "yes";
  } catch {
    return false;
  }
};
const keepIssuesOnReceipt = (on: boolean) => {
  try {
    localStorage.setItem(ISSUE_ON_RECEIPT, on ? "yes" : "no");
  } catch {
    // Storage is off: it is asked again next time.
  }
};

/**
 * Board bought for a job going to it in the same press it is received in, on Receive goods and
 * on Receive by supplier. The choice is kept for the next delivery.
 */
export const useIssueOnReceipt = () => {
  const issueMaterial = useAtomSet(issueMaterialAtom, { mode: "promiseExit" });
  const allowed = useAccess().canCall("issueMaterial");
  const [on, setOn] = useState(issuesOnReceipt);
  /** Issues each line, `key` being the receipt's own: a receipt sent twice issues once. */
  const issue = async (lines: ReadonlyArray<BoardToIssue>, key: string) => {
    const done: Array<BoardToIssue> = [];
    for (const line of lines) {
      const issued = await issueMaterial({
        payload: {
          woNo: line.woNo,
          partId: line.partId,
          quantity: line.quantity,
          idempotencyKey: `${key}:${line.poLineId}`,
        },
        reactivityKeys: [productionKey, stockKey],
      });
      if (Exit.isSuccess(issued)) done.push(line);
      else {
        toast.error(`Received, but not issued to job ${line.woNo}`, {
          description: `${describeCause(issued.cause, {})} Issue it from the job.`,
        });
      }
    }
    if (done.length === 0) return;
    const sheets = formatNumber(done.reduce((sum, l) => sum + l.quantity, 0));
    const jobs = [...new Set(done.map((l) => l.woNo))];
    toast.success(
      `${sheets} sheets issued to ${jobs.length === 1 ? "job" : "jobs"} ${jobs.join(", ")}`,
    );
  };
  return {
    allowed,
    on,
    setOn: (next: boolean) => {
      setOn(next);
      keepIssuesOnReceipt(next);
    },
    issue,
  };
};

export function IssueOnReceiptField({
  id,
  issuing,
}: {
  readonly id: string;
  readonly issuing: ReturnType<typeof useIssueOnReceipt>;
}) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={issuing.on}
        onCheckedChange={(v) => issuing.setOn(v === true)}
      />
      <label htmlFor={id} className="grid gap-0.5">
        <span className="font-medium">Issue the board to its job now</span>
        <span className="text-muted-foreground text-xs">
          It counts as used by the job, not as stock. Damaged board, and board that isn't what was
          ordered, stays to issue.
        </span>
      </label>
    </div>
  );
}
