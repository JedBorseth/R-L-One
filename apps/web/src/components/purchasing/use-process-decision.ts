import { useAtomSet } from "@effect/atom-react";
import type { BoardDecision, IssueDecidedBoardInput } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeFailure } from "@/components/production/status";
import { useAccess } from "@/lib/access";
import { qty } from "@/lib/format";
import { whoCan } from "@/lib/who-can";
import { boardDecisionKeys, processBoardDecisionAtom } from "@/rpc/board-decisions";
import { stockKey } from "@/rpc/stock";

/**
 * Processes a board decision: raises its board PO, or marks its stock sheets processed (issuing
 * them too, with `issue`) and opens the job's docket to print. Answers what went wrong, with
 * nothing saved and the docket not opened, or null.
 */
export function useProcessDecision() {
  const { canCall } = useAccess();
  const process = useAtomSet(processBoardDecisionAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  return async (
    d: BoardDecision,
    {
      issue,
      addToPoNo,
    }: { readonly issue?: IssueDecidedBoardInput; readonly addToPoNo?: number } = {},
  ): Promise<string | null> => {
    const exit = await process({
      payload: {
        id: d.id,
        ...(issue ? { issue } : {}),
        ...(addToPoNo !== undefined ? { addToPoNo } : {}),
      },
      reactivityKeys: issue ? [...boardDecisionKeys, stockKey] : boardDecisionKeys,
    });
    if (Exit.isFailure(exit)) return describeFailure(exit);
    const { purchaseOrder: po, otherOrders, issuedSheets } = exit.value;
    const others = otherOrders.map((o) => o.poNo).join(", ");
    const rest = others
      ? { description: `Board PO ${others} raised for the job's other components` }
      : undefined;
    if (po) {
      toast.success(
        po.poNo === addToPoNo
          ? `Job ${d.woNo}'s board added to PO ${po.poNo}`
          : `Board PO ${po.poNo} raised for job ${d.woNo}`,
        rest,
      );
      return null;
    }
    const toIssue =
      issuedSheets > 0 || d.boardIssued > 0
        ? null
        : canCall("issueMaterial")
          ? "Its sheets are still to issue: use Issue material on the job's page."
          : `Its sheets are still to issue. ${whoIssuesBoard()} issues them.`;
    toast.success(
      issuedSheets > 0
        ? `${qty(issuedSheets)} sheets issued to job ${d.woNo}: print its docket`
        : `Job ${d.woNo} is on stock sheets: print its job sheet`,
      toIssue === null
        ? rest
        : { description: [toIssue, rest?.description].filter(Boolean).join(" "), duration: 10_000 },
    );
    void navigate({ to: "/production/$woNo/print", params: { woNo: String(d.woNo) } });
    return null;
  };
}

/**
 * Whether processing `d` asks something first: stock sheets are on hand and the user may issue
 * them, or the supplier has a board PO not sent yet that the order can go on.
 */
export const useAsksFirst = () => {
  const { canCall } = useAccess();
  return (d: BoardDecision) =>
    d.choice === "order" ? d.openPoNo !== null : d.stockPartId !== null && canCall("issueMaterial");
};

/** The roles that may issue board to a job (`issueMaterial`). */
export const whoIssuesBoard = () => whoCan("production.book", "stock.edit");
