import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { BoardOnOrder, CancelLineBoardPo, SalesOrderLine } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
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
import { formatInteger } from "@/lib/format";
import { kitsKey } from "@/rpc/kits";
import { cancelOrderLineAtom, orderLineAmendmentPreviewQuery, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";

/**
 * Confirm, then cancel one order line (and its unstarted works order). What is on order for it
 * goes in the same call: a back-to-back PO line its item is bought on is cancelled with it
 * (`boughtInPo`), and board on order for its job is cancelled or kept (`boardPo`), as staff
 * who may change POs tick. A PO line received on or locked stays, and is explained.
 */
export function CancelLineDialog({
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
        {open && <CancelLine line={line} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CancelLine({
  line,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly onDone: () => void;
}) {
  const cancel = useAtomSet(cancelOrderLineAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [onOrder, setOnOrder] = useState<BoardOnOrder | null>(null);
  const preview = useAtomValue(orderLineAmendmentPreviewQuery(line.id, line.quantity, line.dueOn));
  const lines = AsyncResult.isSuccess(preview) ? preview.value.purchaseLines : undefined;
  const purchases = useCancelPurchases(lines);

  const confirm = async (choice?: CancelLineBoardPo) => {
    setPending(true);
    const boardPo = choice ?? purchases.boardPo;
    const { boughtInPo } = purchases;
    const exit = await cancel({
      payload: {
        lineId: line.id,
        ...(boardPo === undefined ? {} : { boardPo }),
        ...(boughtInPo === undefined ? {} : { boughtInPo }),
      },
      reactivityKeys: [salesOrdersKey, specsKey, kitsKey, purchasingKey, productionKey, stockKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Line ${line.lineNo} cancelled`, {
        description:
          purchases.cancels.length > 0
            ? `Cancelled with it: ${purchases.cancels.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ")}.`
            : undefined,
      });
      setOnOrder(null);
      onDone();
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag === "BoardOnOrder") {
      setOnOrder(error);
    } else if (error?._tag === "InvalidState") {
      toast.error(`Line ${line.lineNo} can't be cancelled`, {
        description: `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.`,
      });
    } else if (error?._tag === "Forbidden") {
      toast.error(`Line ${line.lineNo} can't be cancelled`, {
        description: "Cancelling a PO line with it needs purchasing permission.",
      });
    } else if (error?._tag === "NotFound") {
      toast.error("That line no longer exists", { description: "Reload the order and try again." });
    } else {
      toast.error("Couldn't cancel the line", { description: "The server did not answer." });
    }
  };

  // What is on order for the line is shown before anything is cancelled; if it can't be
  // loaded, the server still refuses what needs a decision.
  const loading = lines === undefined && !AsyncResult.isFailure(preview);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Cancel line {line.lineNo}?</DialogTitle>
        <DialogDescription>
          {formatInteger(line.quantity)} × <Code>{line.partNo}</Code>{" "}
          {line.description && <>({line.description}) </>}
          will no longer be made or shipped.
          {line.worksOrderNo !== null && (
            <> Job {line.worksOrderNo} is cancelled with it and its board freed.</>
          )}{" "}
          This can't be undone.
        </DialogDescription>
      </DialogHeader>
      {purchases.element}
      {purchases.blocked && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm">
          {purchases.blocked}
        </p>
      )}
      {onOrder && (
        <p role="alert" className="bg-muted/40 rounded-lg border px-4 py-3 text-sm">
          Board for job {onOrder.worksOrderNo} is on order:{" "}
          {onOrder.lines.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ")}. Purchasing can
          cancel it; or cancel the line and let the board come in as free stock.
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          Keep line
        </Button>
        {onOrder ? (
          <Button variant="destructive" onClick={() => confirm("keep")} disabled={pending}>
            {pending ? "Cancelling…" : "Cancel line, keep board"}
          </Button>
        ) : (
          <Button
            variant="destructive"
            onClick={() => confirm()}
            disabled={pending || loading || purchases.blocked !== null}
          >
            {pending
              ? "Cancelling…"
              : purchases.cancels.length > 0
                ? "Cancel line and PO lines"
                : "Cancel line"}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
