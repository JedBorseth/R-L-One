import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  BoardOnOrder,
  CancelLineBoardPo,
  CancelLineMadeStock,
  SalesOrder,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { InvoiceLink } from "@/components/links";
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
import { useAccess } from "@/lib/access";
import { describeExit, isAlreadyCancelled } from "@/lib/errors";
import { formatInteger, formatMoneyIn } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { orderDepositsAtom } from "@/rpc/invoices";
import { cancelSalesOrderAtom, orderLineAmendmentPreviewQuery } from "@/rpc/orders";

/**
 * Confirm, then cancel every open line of an order in one go, by the rules a single line is
 * cancelled by (`CancelLineDialog`): one answer about finished stock and board on order covers
 * them all, and a line that can't be cancelled stops the rest.
 */
export function CancelOrderDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: SalesOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && <CancelOrder order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const lineList = (lines: SalesOrder["lines"]) =>
  `${lines.length === 1 ? "Line" : "Lines"} ${lines.map((l) => l.lineNo).join(", ")}`;

/**
 * What the customer billed or paid ahead gets back once the order is cancelled, and what to do
 * about each: cancelling credits nothing by itself.
 */
function useOwedBack(order: SalesOrder): ReadonlyArray<ReactNode> {
  const allowed = useAccess().canCall("orderDeposits");
  const result = useAtomValue(queryIf(allowed, () => orderDepositsAtom(order.orderNo)));
  const deposits = AsyncResult.isSuccess(result) ? (result.value?.deposits ?? []) : [];
  const money = (value: number | null) =>
    value === null ? "" : `, ${formatMoneyIn(value, order)}`;
  const paid = order.prepayment?.paid ?? 0;
  return [
    ...deposits
      .filter((d) => d.orderNo === order.orderNo && d.left !== 0)
      .map((d) => (
        <li key={d.invoiceNo}>
          Deposit <InvoiceLink invoiceNo={d.invoiceNo}>invoice {d.invoiceNo}</InvoiceLink>
          {money(d.left === null ? null : d.left + (d.leftTax ?? 0))}:{" "}
          {d.status === "pending"
            ? "not issued yet, so void it."
            : "it is owed back. Once this is cancelled, press Credit under Billed, not shipped on this page, or move the deposit to another order of theirs."}
        </li>
      )),
    ...(order.lines.some((l) => l.status === "open" && l.billedAheadQty > 0)
      ? [
          <li key="ahead">
            Goods on it were billed ahead: once this is cancelled, credit them under Billed, not
            shipped on this page.
          </li>,
        ]
      : []),
    ...(paid > 0
      ? [
          <li key="paid">
            Payments of {formatMoneyIn(paid, order)} are recorded on it: refund them in QuickBooks,
            or keep them for another order.
          </li>,
        ]
      : []),
  ];
}

function CancelOrder({
  order,
  onDone,
}: {
  readonly order: SalesOrder;
  readonly onDone: () => void;
}) {
  const cancel = useAtomSet(cancelSalesOrderAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [onOrder, setOnOrder] = useState<BoardOnOrder | null>(null);
  const [madeStock, setMadeStock] = useState<CancelLineMadeStock | null>(null);
  // The lines as they were on opening: cancelling them must not empty the dialog under us.
  const [lines] = useState(() => order.lines.filter((l) => l.status === "open"));
  const previews = useMemo(
    () =>
      Atom.make((get) =>
        AsyncResult.all(
          lines.map((l) => get(orderLineAmendmentPreviewQuery(l.id, l.quantity, l.dueOn))),
        ),
      ),
    [lines],
  );
  const result = useAtomValue(previews);
  const loaded = AsyncResult.isSuccess(result) ? result.value : undefined;
  const purchaseLines = useMemo(() => loaded?.flatMap((p) => p.purchaseLines), [loaded]);
  const purchases = useCancelPurchases(purchaseLines, "order");
  const madeQty = (loaded ?? []).reduce((sum, p) => sum + p.jobMadeQty, 0);
  const started = (loaded ?? []).flatMap((p) =>
    p.jobStarted && p.worksOrderNo !== null ? [p.worksOrderNo] : [],
  );
  const shipped = lines.filter((l) => l.despatchedQty > 0);
  const kept = order.lines.filter((l) => l.status === "complete");
  const loading = loaded === undefined && !AsyncResult.isFailure(result);

  const confirm = async (choice?: CancelLineBoardPo) => {
    setPending(true);
    const boardPo = choice ?? purchases.boardPo;
    const { boughtInPo } = purchases;
    const exit = await cancel({
      payload: {
        orderNo: order.orderNo,
        ...(boardPo === undefined ? {} : { boardPo }),
        ...(boughtInPo === undefined ? {} : { boughtInPo }),
        ...(madeStock === null ? {} : { madeStock }),
      },
      reactivityKeys: cancelOrderKeys,
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        kept.length > 0
          ? `What was left of order ${order.orderNo} is cancelled`
          : `Order ${order.orderNo} cancelled`,
        {
          description:
            purchases.cancels.length > 0
              ? `Cancelled with it: ${purchases.cancels.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ")}.`
              : undefined,
        },
      );
      onDone();
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag === "BoardOnOrder") {
      setOnOrder(error);
      return;
    }
    if (isAlreadyCancelled(error)) {
      toast(`Order ${order.orderNo} is already cancelled`);
      onDone();
      return;
    }
    const why = describeExit(exit, {
      Forbidden: () => "Cancelling a PO line with it needs purchasing permission.",
    });
    toast.error(`Order ${order.orderNo} can't be cancelled`, {
      description: why && `${why.charAt(0).toUpperCase()}${why.slice(1)}`,
    });
  };

  const owed = useOwedBack(order);
  const unanswered = madeQty > 0 && madeStock === null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {kept.length > 0
            ? `Cancel what is left of order ${order.orderNo}?`
            : `Cancel order ${order.orderNo}?`}
        </DialogTitle>
        <DialogDescription>
          {lines.length === 1 ? "Its open line" : `All ${lines.length} open lines`} will no longer
          be made or shipped, and {lines.length === 1 ? "its job is" : "their jobs are"} cancelled.
          {kept.length > 0 && <> {lineList(kept)} already shipped, and stay as they are.</>} This
          can't be undone.
        </DialogDescription>
      </DialogHeader>
      <ul className="divide-border/70 max-h-48 divide-y overflow-y-auto rounded-lg border text-sm">
        {lines.map((l) => (
          <li key={l.id} className="flex items-baseline gap-3 px-3 py-2">
            <span className="text-muted-foreground tabular">{l.lineNo}</span>
            <Code>{l.partNo}</Code>
            <span className="text-muted-foreground min-w-0 flex-1 truncate">{l.description}</span>
            <span className="tabular">{formatInteger(l.quantity)}</span>
          </li>
        ))}
      </ul>
      {started.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {started.length === 1 ? `Job ${started[0]} has` : `Jobs ${started.join(", ")} have`}{" "}
          started, so {started.length === 1 ? "it is" : "they are"} completed as{" "}
          {started.length === 1 ? "it stands" : "they stand"} instead.
        </p>
      )}
      {madeQty > 0 && (
        <MadeStockChoice
          title={`The ${formatInteger(madeQty)} already made`}
          madeQty={madeQty}
          value={madeStock}
          onChange={setMadeStock}
        />
      )}
      {purchases.element}
      {owed.length > 0 && (
        <div
          role="note"
          aria-label="Owed back"
          className="bg-warning-soft text-warning-ink grid gap-1.5 rounded-lg px-4 py-3 text-sm"
        >
          <p className="font-medium">The customer was billed or paid ahead on this order.</p>
          <ul className="grid gap-1">{owed}</ul>
        </div>
      )}
      {(shipped.length > 0 || purchases.blocked !== null) && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm">
          {shipped.length > 0
            ? `${lineList(shipped)} ${shipped.length === 1 ? "has" : "have"} part shipped, so the order can't be cancelled whole. Amend ${shipped.length === 1 ? "its quantity" : "their quantities"} to what shipped, then cancel the rest.`
            : purchases.blocked}
        </p>
      )}
      {onOrder && <BoardStaysNote onOrder={onOrder} what="order" />}
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          Keep order
        </Button>
        <Button
          variant="destructive"
          onClick={() => confirm(onOrder ? "keep" : undefined)}
          disabled={
            pending || loading || unanswered || shipped.length > 0 || purchases.blocked !== null
          }
        >
          {pending
            ? "Cancelling…"
            : onOrder
              ? "Cancel order, keep board"
              : purchases.cancels.length > 0
                ? "Cancel order and PO lines"
                : "Cancel order"}
        </Button>
      </DialogFooter>
    </>
  );
}
