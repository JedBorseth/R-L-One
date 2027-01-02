import { useAtomValue } from "@effect/atom-react";
import type { SalesOrderLine } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { DialogButtons, DialogHead, dialogWhen } from "@/components/dialog-parts";
import { poLinesText, useEndLines } from "@/components/orders/cancel-line-dialog";
import { capital } from "@/components/orders/parts";
import { useCancelPurchases } from "@/components/orders/purchase-lines";
import { formatInteger, formatNumber } from "@/lib/format";
import { closeOrderLineShortAtom, orderLineCancelPreviewQuery } from "@/rpc/orders";

function CloseLineShort({
  line,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly onDone: () => void;
}) {
  const result = useAtomValue(orderLineCancelPreviewQuery(line.id));
  const preview = AsyncResult.isSuccess(result) ? result.value : null;
  const purchaseLines = preview?.purchaseLines;
  // Board for its job is cancelled or kept; a PO for the goods themselves is purchasing's.
  const board = useMemo(() => purchaseLines?.filter((l) => l.kind === "board"), [purchaseLines]);
  const bought = purchaseLines?.filter((l) => l.kind === "bought_in") ?? [];
  const purchases = useCancelPurchases(board);
  const madeQty = preview?.jobMadeQty ?? 0;
  const jobOpen = preview?.jobStatus === "open" || preview?.jobStatus === "in_progress";
  const short = formatNumber(line.outstandingQty);

  const ending = useEndLines(closeOrderLineShortAtom, {
    madeQty,
    boardPo: purchases.boardPo,
    refused: (error) =>
      toast.error(`Line ${line.lineNo} can't be closed short`, {
        description:
          error?._tag === "InvalidState" || error?._tag === "ValidationFailed"
            ? `${capital(error.message)}.`
            : error?._tag === "Forbidden"
              ? "Cancelling its board on order needs purchasing permission."
              : error?._tag === "NotFound"
                ? "That line no longer exists: reload the order."
                : "The server did not answer.",
      }),
  });

  const confirm = async () => {
    if (!(await ending.end({ lineId: line.id }))) return;
    toast.success(`Line ${line.lineNo} closed ${short} short`);
    onDone();
  };

  return (
    <>
      <DialogHead
        title={
          <>
            Close line {line.lineNo} {short} short?
          </>
        }
      >
        {formatNumber(line.despatchedQty)} of {formatNumber(line.quantity)} ×{" "}
        <Code>{line.partNo}</Code> have shipped. The other {short} will not be made or shipped, and
        the customer's page stops showing them as still to come.
        {jobOpen &&
          (preview.jobStarted
            ? ` Job ${line.worksOrderNo} is completed as it stands, and board not yet used is freed.`
            : ` Job ${line.worksOrderNo} is cancelled and its board freed.`)}
      </DialogHead>
      {ending.made(
        `The ${formatInteger(madeQty)} job ${line.worksOrderNo} made and has not shipped`,
      )}
      {bought.length > 0 && (
        <p role="note" className="bg-muted/40 rounded-lg border px-4 py-3 text-sm">
          {poLinesText(bought)} for these stays open. Close it on the PO if the supplier sends no
          more.
        </p>
      )}
      {purchases.element}
      {ending.board("line")}
      <DialogButtons
        onCancel={onDone}
        locked={ending.busy}
        cancel="Leave it open"
        save={
          ending.busy
            ? "Closing…"
            : ending.onOrder
              ? "Close line, keep board"
              : `Close ${short} short`
        }
        disabled={
          ending.busy || (preview === null && !AsyncResult.isFailure(result)) || ending.unanswered
        }
        onSave={confirm}
      />
    </>
  );
}

/**
 * Closes a part shipped line with the rest never to ship: what the shipper does on the BOL, for a
 * line left open then. Its job goes with it as a cancelled line's does (`CancelLineDialog`).
 */
export const CloseLineShortDialog = dialogWhen("sm:max-w-md", CloseLineShort);
