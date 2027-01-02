import { useAtomSet } from "@effect/atom-react";
import type { PurchaseOrderLine, PurchaseOrderType } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { isRoll } from "@/components/stock/roll-figures";
import { Checkbox } from "@/components/ui/checkbox";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { issueMaterialAtom, productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";

/** Sheets of board put into stock: not rolls, nor a charge with no part. */
export const isBoardLine = (
  poType: PurchaseOrderType,
  line: Pick<PurchaseOrderLine, "partId" | "rollWidthIn" | "lbPerMsf">,
) => poType === "board" && line.partId !== null && !isRoll(line);

export interface BoardToIssue {
  readonly poLineId: number;
  readonly woNo: number;
  readonly partId: number;
  readonly quantity: number;
}

/** Whether whoever receives here issues a job's board at once, as they last chose. */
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
  } catch {}
};

/** Board bought for a job going to it in the press that receives it, and the choice whether to. */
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

export function ReceiptTick({
  id,
  label,
  note,
  checked,
  disabled,
  className,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly note: ReactNode;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onChange: (ticked: boolean) => void;
}) {
  return (
    <div className={cn("flex items-start gap-2 text-sm", className)}>
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <label htmlFor={id} className="grid gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground text-xs">{note}</span>
      </label>
    </div>
  );
}

export function IssueOnReceiptField({
  id,
  issuing,
}: {
  readonly id: string;
  readonly issuing: ReturnType<typeof useIssueOnReceipt>;
}) {
  return (
    <ReceiptTick
      id={id}
      label="Issue the board to its job now"
      note="It counts as used by the job, not as stock. Damaged board, and board that isn't what was ordered, stays to issue."
      checked={issuing.on}
      onChange={issuing.setOn}
    />
  );
}
