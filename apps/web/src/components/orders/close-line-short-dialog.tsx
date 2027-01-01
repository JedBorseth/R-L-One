import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  BoardOnOrder,
  CancelLineBoardPo,
  CancelLineMadeStock,
  SalesOrderLine,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import {
  BoardStaysNote,
  cancelOrderKeys,
  MadeStockChoice,
} from "@/components/orders/cancel-line-dialog";
import { useCancelPurchases } from "@/components/orders/purchase-lines";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatInteger, formatNumber } from "@/lib/format";
import { closeOrderLineShortAtom, orderLineCancelPreviewQuery } from "@/rpc/orders";

/**
 * Closes a part shipped line with the rest never to ship: what the shipper does on the BOL, for a
 * line left open then. Its job goes with it as a cancelled line's does (`CancelLineDialog`).
 */
export function CloseLineShortDialog({
  line,
  open,
  onOpenChange,
}: {
  readonly line: SalesOrderLine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <CloseLineShort line={line} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CloseLineShort({
  line,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly onDone: () => void;
}) {
  const close = useAtomSet(closeOrderLineShortAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [onOrder, setOnOrder] = useState<BoardOnOrder | null>(null);
  const [madeStock, setMadeStock] = useState<CancelLineMadeStock | null>(null);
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

  const confirm = async (choice?: CancelLineBoardPo) => {
    setPending(true);
    const boardPo = choice ?? purchases.boardPo;
    const exit = await close({
      payload: {
        lineId: line.id,
        ...(boardPo === undefined ? {} : { boardPo }),
        ...(madeStock === null ? {} : { madeStock }),
      },
      reactivityKeys: cancelOrderKeys,
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Line ${line.lineNo} closed ${short} short`);
      onDone();
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag === "BoardOnOrder") {
      setOnOrder(error);
      return;
    }
    toast.error(`Line ${line.lineNo} can't be closed short`, {
      description:
        error?._tag === "InvalidState" || error?._tag === "ValidationFailed"
          ? `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.`
          : error?._tag === "Forbidden"
            ? "Cancelling its board on order needs purchasing permission."
            : error?._tag === "NotFound"
              ? "That line no longer exists: reload the order."
              : "The server did not answer.",
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          Close line {line.lineNo} {short} short?
        </DialogTitle>
        <DialogDescription>
          {formatNumber(line.despatchedQty)} of {formatNumber(line.quantity)} ×{" "}
          <Code>{line.partNo}</Code> have shipped. The other {short} will not be made or shipped,
          and the customer's page stops showing them as still to come.
          {jobOpen &&
            (preview.jobStarted
              ? ` Job ${line.worksOrderNo} is completed as it stands, and board not yet used is freed.`
              : ` Job ${line.worksOrderNo} is cancelled and its board freed.`)}
        </DialogDescription>
      </DialogHeader>
      {madeQty > 0 && (
        <MadeStockChoice
          title={`The ${formatInteger(madeQty)} job ${line.worksOrderNo} made and has not shipped`}
          madeQty={madeQty}
          value={madeStock}
          onChange={setMadeStock}
        />
      )}
      {bought.length > 0 && (
        <p role="note" className="bg-muted/40 rounded-lg border px-4 py-3 text-sm">
          {bought.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ")} for these stays open.
          Close it on the PO if the supplier sends no more.
        </p>
      )}
      {purchases.element}
      {onOrder && <BoardStaysNote onOrder={onOrder} what="line" />}
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          Leave it open
        </Button>
        <Button
          onClick={() => confirm(onOrder ? "keep" : undefined)}
          disabled={
            pending ||
            (preview === null && !AsyncResult.isFailure(result)) ||
            (madeQty > 0 && madeStock === null)
          }
        >
          {pending ? "Closing…" : onOrder ? "Close line, keep board" : `Close ${short} short`}
        </Button>
      </DialogFooter>
    </>
  );
}
