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
import { useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { OtherLines, repricedText } from "@/components/orders/other-lines";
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
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { describeCause } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { kitsKey } from "@/rpc/kits";
import { cancelOrderLineAtom, orderLineCancelPreviewQuery, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";

/** What cancelling lines changes besides the order: their jobs, stock and POs. */
export const cancelOrderKeys = [
  salesOrdersKey,
  specsKey,
  kitsKey,
  purchasingKey,
  productionKey,
  stockKey,
];

/**
 * Confirm, then cancel one order line. Its job is cancelled with it, or completed as it stands
 * when production has already booked, issued board or made stock on it; finished stock it made
 * goes to waste or to stock as staff choose (`madeStock`). What is on order for it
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

/** Where the finished stock a cancelled line's job made goes. */
export function MadeStockChoice({
  title,
  madeQty,
  value,
  onChange,
}: {
  readonly title: string;
  readonly madeQty: number;
  readonly value: CancelLineMadeStock | null;
  readonly onChange: (value: CancelLineMadeStock) => void;
}) {
  const madeId = useId();
  return (
    <fieldset className="grid gap-3 rounded-lg border px-4 py-3 text-sm">
      <legend className="px-1 font-medium">{title}</legend>
      <RadioGroup
        aria-label={`Where the ${formatInteger(madeQty)} made go`}
        value={value ?? ""}
        onValueChange={(next) => onChange(next as CancelLineMadeStock)}
      >
        <div className="flex items-center gap-2">
          <RadioGroupItem id={`${madeId}-waste`} value="waste" />
          <Label htmlFor={`${madeId}-waste`}>Write them off to waste</Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem id={`${madeId}-stock`} value="stock" />
          <Label htmlFor={`${madeId}-stock`}>Keep them as free stock</Label>
        </div>
      </RadioGroup>
    </fieldset>
  );
}

/** The server found board on order nobody answered for: purchasing cancels it, or it stays. */
export function BoardStaysNote({
  onOrder,
  what,
}: {
  readonly onOrder: BoardOnOrder;
  readonly what: "line" | "order";
}) {
  return (
    <p role="alert" className="bg-muted/40 rounded-lg border px-4 py-3 text-sm">
      Board for job {onOrder.worksOrderNo} is on order:{" "}
      {onOrder.lines.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ")}. Purchasing can cancel
      it; or cancel the {what} and let the board come in as free stock.
    </p>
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
  const preview = useAtomValue(orderLineCancelPreviewQuery(line.id));
  const lines = AsyncResult.isSuccess(preview) ? preview.value.purchaseLines : undefined;
  const started = AsyncResult.isSuccess(preview) && preview.value.jobStarted;
  const madeQty = AsyncResult.isSuccess(preview) ? preview.value.jobMadeQty : 0;
  const [madeStock, setMadeStock] = useState<CancelLineMadeStock | null>(null);
  const purchases = useCancelPurchases(lines);
  const otherLines = AsyncResult.isSuccess(preview) ? preview.value.otherLines : [];
  const [repriceOthers, setRepriceOthers] = useState(true);

  const confirm = async (choice?: CancelLineBoardPo) => {
    setPending(true);
    const boardPo = choice ?? purchases.boardPo;
    const { boughtInPo } = purchases;
    const exit = await cancel({
      payload: {
        lineId: line.id,
        ...(boardPo === undefined ? {} : { boardPo }),
        ...(boughtInPo === undefined ? {} : { boughtInPo }),
        ...(madeStock === null ? {} : { madeStock }),
        // Only lines that were shown: none is re-priced unseen.
        ...(otherLines.length > 0 ? { repriceOtherLines: repriceOthers } : {}),
      },
      reactivityKeys: cancelOrderKeys,
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Line ${line.lineNo} cancelled`, {
        description:
          [
            purchases.cancels.length > 0
              ? `Cancelled with it: ${purchases.cancels.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ")}.`
              : "",
            otherLines.length > 0 && repriceOthers ? repricedText(otherLines) : "",
          ]
            .filter(Boolean)
            .join(" ") || undefined,
      });
      setOnOrder(null);
      onDone();
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag === "BoardOnOrder") {
      setOnOrder(error);
    } else if (error?._tag === "InvalidState" || error?._tag === "ValidationFailed") {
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
      toast.error("Couldn't cancel the line", { description: describeCause(exit.cause) });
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
          {line.worksOrderNo !== null &&
            (started ? (
              <>
                {" "}
                Job {line.worksOrderNo} has started, so it is completed as it stands: what was
                booked and issued stays on it, and board not yet used is freed.
              </>
            ) : (
              <> Job {line.worksOrderNo} is cancelled with it and its board freed.</>
            ))}{" "}
          This can't be undone.
        </DialogDescription>
      </DialogHeader>
      {madeQty > 0 && (
        <MadeStockChoice
          title={`The ${formatInteger(madeQty)} job ${line.worksOrderNo} made`}
          madeQty={madeQty}
          value={madeStock}
          onChange={setMadeStock}
        />
      )}
      <OtherLines
        currency={line}
        lines={otherLines}
        reprice={repriceOthers}
        onReprice={setRepriceOthers}
      />
      {purchases.element}
      {purchases.blocked && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm">
          {purchases.blocked}
        </p>
      )}
      {onOrder && <BoardStaysNote onOrder={onOrder} what="line" />}
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          Keep line
        </Button>
        {onOrder ? (
          <Button
            variant="destructive"
            onClick={() => confirm("keep")}
            disabled={pending || (madeQty > 0 && !madeStock)}
          >
            {pending ? "Cancelling…" : "Cancel line, keep board"}
          </Button>
        ) : (
          <Button
            variant="destructive"
            onClick={() => confirm()}
            disabled={
              pending || loading || purchases.blocked !== null || (madeQty > 0 && !madeStock)
            }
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
