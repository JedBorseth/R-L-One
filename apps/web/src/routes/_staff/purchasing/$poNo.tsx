import { useAtomValue } from "@effect/atom-react";
import {
  type GoodsReceiptSummary,
  HOME_CURRENCY,
  LB_PER_TON,
  linesNeedingItem,
  type PurchaseOrder,
  type PurchaseOrderBookLine,
  type PurchaseOrderLine,
  perTonToPerMsf,
  poLineItemCode,
  supplierPoRef,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  BanIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  FileSearchIcon,
  LockIcon,
  LockOpenIcon,
  MailCheckIcon,
  PackageCheckIcon,
  PackageOpenIcon,
  PencilIcon,
  PlusIcon,
  PrinterIcon,
  SearchCheckIcon,
  SendIcon,
  TriangleAlertIcon,
  Undo2Icon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { RecordTabs } from "@/components/app/record-tabs";
import { CustomerLink, OrderLink, SpecLink } from "@/components/links";
import { SendOutDialog } from "@/components/outwork/send-out-dialog";
import { AddressBlock } from "@/components/print/print-page";
import { FollowUpFlag, FollowUpList } from "@/components/purchasing/follow-ups";
import { MatchInvoiceStep } from "@/components/purchasing/match-invoice";
import { millScoresText } from "@/components/purchasing/mill-scores";
import {
  CancelPoDialog,
  CancelReceiptDialog,
  MarkSentDialog,
  sendMethodLabels,
  UnlockPoDialog,
} from "@/components/purchasing/po-actions";
import { deliveryAddress } from "@/components/purchasing/po-document";
import { deliverToLabel, EditPoHeaderDialog } from "@/components/purchasing/po-header-dialog";
import {
  AddPoLineDialog,
  entersLines,
  PoLineActions,
} from "@/components/purchasing/po-line-dialog";
import {
  DueDate,
  displayStatus,
  errorTag,
  formatAmount,
  PoLineStatusBadge,
  PoStatusBadge,
  poCategoryLabels,
  poTypeLabels,
  ReceiptBar,
} from "@/components/purchasing/po-meta";
import { ReceiveGoodsDialog } from "@/components/purchasing/receive-goods-dialog";
import {
  ToolingCostPanel,
  ToolingFiles,
  ToolingLineDetail,
} from "@/components/purchasing/tooling-po";
import { PartNo } from "@/components/stock/part-no";
import {
  formatTons,
  isRoll,
  rollDetailText,
  rollQuantityText,
} from "@/components/stock/roll-figures";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatInteger, formatNumber, formatPercent } from "@/lib/format";
import { recordTab, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import {
  goodsReceiptAtom,
  goodsReceiptsAtom,
  purchaseOrderAtom,
  purchaseOrderBookLinesAtom,
} from "@/rpc/purchasing";

export const Route = createFileRoute("/_staff/purchasing/$poNo")({
  validateSearch: searchParams(recordTab),
  component: PurchaseOrderPage,
});

function PurchaseOrderPage() {
  const { poNo } = Route.useParams();
  const n = Number(poNo);
  return (
    <ClientOnly fallback={<LoadingState />}>
      {Number.isInteger(n) && n > 0 ? <PurchaseOrderContent poNo={n} /> : <Missing poNo={poNo} />}
    </ClientOnly>
  );
}

function LoadingState() {
  return (
    <Page>
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
        <div className="space-y-2">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-80 rounded-xl lg:col-span-2" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      </div>
    </Page>
  );
}

function Missing({ poNo }: { readonly poNo: string }) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={FileSearchIcon}
          title={`Purchase order ${poNo} not found`}
          description="It may have been typed wrong."
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/purchasing">
                <ArrowLeftIcon />
                All purchase orders
              </Link>
            </Button>
          }
        />
      </Panel>
    </Page>
  );
}

function PurchaseOrderContent({ poNo }: { readonly poNo: number }) {
  const result = useAtomValue(purchaseOrderAtom(poNo));
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure((cause) =>
      errorTag(cause) === "NotFound" ? (
        <Missing poNo={String(poNo)} />
      ) : (
        <Page>
          <Panel>
            <EmptyMessage
              icon={CircleAlertIcon}
              title="Couldn't load this purchase order"
              description="Check your connection and reload the page."
            />
          </Panel>
        </Page>
      ),
    )
    .onSuccess((order) => <PurchaseOrderView order={order} />)
    .render();
}

function PurchaseOrderView({ order }: { readonly order: PurchaseOrder }) {
  const { canCall } = useAccess();
  const canReceive = canCall("receiveGoods");
  const notCancelled = order.status !== "cancelled";
  // Printed (or sent) for the supplier: locked against changes until unlocked (PCKs016).
  const locked = order.printedAt !== null;
  const canAddLine =
    entersLines(order) && notCancelled && !locked && canCall("addPurchaseOrderLine");
  const canEditLines = canCall("updatePurchaseOrderLine");
  const canEdit = notCancelled && !locked && canCall("updatePurchaseOrder");
  const canUnlock = locked && notCancelled && canCall("unlockPurchaseOrder");
  const [unlocking, setUnlocking] = useState(false);
  const canMarkSent = notCancelled && canCall("recordPurchaseOrderSent");
  const canCancelReceipts = canCall("cancelGoodsReceipt");
  const [receiving, setReceiving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [markingSent, setMarkingSent] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const canRecordSend = canCall("recordOutworkSend");
  const [sending, setSending] = useState<PurchaseOrderLine | null>(null);
  const canSend =
    canRecordSend &&
    (order.type === "back_to_back" || order.lines.some((l) => l.jobOperationId !== null));
  const live = order.lines.filter((l) => l.status !== "cancelled");
  const outstanding = live.filter((l) => l.status === "open" || l.status === "part_received");
  // A complete line can still take a delivery, once confirmed (OrderlineBOX asks the same).
  const receivable = outstanding.length > 0 || live.some((l) => l.status === "complete");
  const anyReceived = order.lines.some((l) => l.receivedQty > 0);
  const canCancel = notCancelled && !anyReceived && canCall("cancelPurchaseOrder");
  const openFollowUps = order.followUps.filter((f) => f.clearedAt === null);
  const lastSend = order.sends.at(-1);
  // Board for a customer order with no item to put a code after the PO number (Trello card 120).
  const needingItem = notCancelled ? linesNeedingItem(order) : [];

  const header = (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <span>
              PO <span className="font-mono tracking-normal">{order.poNo}</span>
            </span>
            <PoStatusBadge status={displayStatus(order.status, anyReceived)} />
            {notCancelled && (
              <span
                className={cn(
                  "rounded-md px-2 py-0.5 text-xs font-medium tracking-normal",
                  lastSend
                    ? "bg-success-soft text-success-ink"
                    : "bg-warning-soft text-warning-ink",
                )}
              >
                {lastSend
                  ? `Sent ${formatDate(lastSend.sentAt)}`
                  : order.printedAt
                    ? `Printed ${formatDate(order.printedAt)}`
                    : "Not sent"}
              </span>
            )}
            <FollowUpFlag count={openFollowUps.length} />
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              to="/suppliers/$code"
              params={{ code: order.supplierCode }}
              className="text-foreground font-medium underline-offset-4 hover:underline"
            >
              {order.supplierName}
            </Link>
            <Sep />
            <span>{poTypeLabels[order.type]}</span>
            <Sep />
            <span>Ordered {formatDate(order.orderDate)}</span>
          </span>
        }
        actions={
          <>
            {notCancelled && (
              <Button asChild variant="outline">
                <Link to="/purchasing/$poNo/print" params={{ poNo: String(order.poNo) }}>
                  <PrinterIcon />
                  Print
                </Link>
              </Button>
            )}
            {order.type === "board" && anyReceived && canCall("traceBoardPo") && (
              <Button asChild variant="outline">
                <Link to="/stock/board-trace" search={{ po: String(order.poNo) }}>
                  <SearchCheckIcon />
                  Trace this PO
                </Link>
              </Button>
            )}
            {canMarkSent && (
              <Button variant="outline" onClick={() => setMarkingSent(true)}>
                <MailCheckIcon />
                Mark as sent
              </Button>
            )}
            {canCancel && (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                <BanIcon />
                Cancel PO
              </Button>
            )}
            {canEdit && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit
              </Button>
            )}
            {canAddLine && (
              <Button variant="outline" onClick={() => setAdding(true)}>
                <PlusIcon />
                Add line
              </Button>
            )}
            {canReceive && notCancelled && receivable && (
              <Button
                variant={outstanding.length > 0 ? "default" : "outline"}
                onClick={() => setReceiving(true)}
              >
                <PackageCheckIcon />
                Receive goods
              </Button>
            )}
          </>
        }
      />

      {anyReceived && <MatchInvoiceStep supplierCode={order.supplierCode} poNo={order.poNo} />}

      {needingItem.length > 0 && (
        <div
          role="status"
          aria-label="Item to link"
          className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {needingItem.length === 1
              ? `Line ${needingItem[0]!.lineNo} has no item`
              : `Lines ${needingItem.map((l) => l.lineNo).join(", ")} have no item`}
            , so the supplier gets the plain PO number for{" "}
            {needingItem.length === 1 ? "it" : "them"}. {locked ? "Unlock the PO, edit" : "Edit"}{" "}
            the line and give it the job its board is for: the PO then prints the item code after
            the PO number, for the load tag.
          </span>
        </div>
      )}

      {locked && notCancelled && (
        <div
          role="status"
          aria-label="Locked"
          className="bg-muted flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <LockIcon className="text-muted-foreground size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            Printed {order.printedAt && dateTime(order.printedAt)}
            {order.printedByName ? ` by ${order.printedByName}` : ""}, so it is locked: unlock it to
            change the order or its lines. Goods can still be received.
          </span>
          {canUnlock && (
            <Button variant="outline" size="sm" onClick={() => setUnlocking(true)}>
              <LockOpenIcon />
              Unlock
            </Button>
          )}
        </div>
      )}
    </>
  );

  const details = (
    <>
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          {order.followUps.length > 0 && (
            <Panel
              title="Supplier follow-ups"
              description={
                openFollowUps.length > 0
                  ? `${formatInteger(openFollowUps.length)} to take up with ${order.supplierName}`
                  : "All resolved"
              }
              contentClassName="px-0 pb-1"
            >
              <FollowUpList followUps={order.followUps} />
            </Panel>
          )}
          <Panel
            title="Lines"
            description={`${formatInteger(order.lines.length)} ${
              order.lines.length === 1 ? "line" : "lines"
            } · ${formatInteger(outstanding.length)} still to come`}
            contentClassName="px-0 pb-1"
          >
            <LinesTable
              order={order}
              canEditLines={canEditLines}
              lines={order.lines}
              currency={order.currencyCode}
              showValues={order.totalValue !== null}
              openFollowUps={openFollowUps.map((f) => f.poLineId)}
              onSendOut={canSend ? setSending : null}
            />
          </Panel>
          <ToolingFiles order={order} />
          <Panel
            title="Goods received"
            description="Receipts (GRNs) booked against this order"
            contentClassName="px-0 pb-2"
          >
            <ReceiptsList poNo={order.poNo} lines={order.lines} canCancel={canCancelReceipts} />
          </Panel>
        </div>

        <div className="flex flex-col gap-6">
          {order.totalValue === null ? (
            <LinesSummary order={order} />
          ) : (
            <ValueSummary order={order} totalValue={order.totalValue} />
          )}
          <ToolingCostPanel order={order} />
          <DetailsPanel order={order} />
        </div>
      </div>
    </>
  );

  return (
    <Page>
      {header}
      <RecordTabs
        kind="purchaseOrder"
        recordKey={order.poNo}
        tabs={[{ value: "details", label: "Details", content: details }]}
        notes={{
          count: order.notes.trim() ? 1 : 0,
          content: (
            <Panel title="Notes">
              {order.notes.trim() ? (
                <p className="text-sm whitespace-pre-line">{order.notes}</p>
              ) : (
                <p className="text-muted-foreground text-sm">No notes on this purchase order.</p>
              )}
            </Panel>
          ),
        }}
      />

      <SendOutDialog
        line={
          sending && {
            poLineId: sending.id,
            poNo: order.poNo,
            supplierName: order.supplierName,
            sentQty: sending.sentQty,
            suggestedQty:
              sending.unitCode === "LOT"
                ? undefined
                : Math.max(sending.quantity - sending.sentQty, 0) || undefined,
          }
        }
        onClose={() => setSending(null)}
      />
      {canReceive && (
        <ReceiveGoodsDialog order={order} open={receiving} onOpenChange={setReceiving} />
      )}
      {canAddLine && <AddPoLineDialog order={order} open={adding} onOpenChange={setAdding} />}
      {canEdit && <EditPoHeaderDialog order={order} open={editing} onOpenChange={setEditing} />}
      {canMarkSent && (
        <MarkSentDialog order={order} open={markingSent} onOpenChange={setMarkingSent} />
      )}
      {canCancel && <CancelPoDialog order={order} open={cancelling} onOpenChange={setCancelling} />}
      {canUnlock && <UnlockPoDialog order={order} open={unlocking} onOpenChange={setUnlocking} />}
    </Page>
  );
}

const rollOf = (line: PurchaseOrderLine | undefined) => (line && isRoll(line) ? line : null);

/** A received quantity; a roll line's in tons, pounds, MSF and linear feet. */
const receiptQuantity = (quantity: number, line: PurchaseOrderLine | undefined) => {
  const roll = rollOf(line);
  return roll ? rollQuantityText(quantity, roll) : formatNumber(quantity);
};

/** Order value, received and to come: for staff who can see costs. */
function ValueSummary({
  order,
  totalValue,
}: {
  readonly order: PurchaseOrder;
  readonly totalValue: number;
}) {
  const live = order.lines.filter((l) => l.status !== "cancelled");
  const lineValue = (l: PurchaseOrderLine, qty: number) =>
    l.value !== null && l.quantity > 0 ? (l.value * qty) / l.quantity : 0;
  const receivedValue = live.reduce(
    (s, l) => s + lineValue(l, Math.min(l.receivedQty, l.quantity)),
    0,
  );
  const outstandingValue = live.reduce((s, l) => s + lineValue(l, l.outstandingQty), 0);
  const progress = totalValue > 0 ? receivedValue / totalValue : 0;
  const money = (v: number) => formatAmount(v, order.currencyCode);

  return (
    <Panel title="Summary">
      <div className="space-y-4">
        <div>
          <div className="text-muted-foreground text-xs">Order value</div>
          <div className="mt-1 text-[1.75rem] leading-none font-semibold tracking-[-0.03em] tabular">
            {money(totalValue)}
          </div>
        </div>
        <div className="space-y-2">
          <ReceiptBar
            received={receivedValue}
            ordered={totalValue}
            cancelled={order.status === "cancelled"}
            className="h-2"
          />
          <div className="text-muted-foreground flex justify-between text-xs tabular">
            <span>{formatPercent(progress)} received</span>
            <span>{money(outstandingValue)} to come</span>
          </div>
        </div>
        <dl className="divide-border/70 divide-y text-sm">
          <Row label="Received">{money(receivedValue)}</Row>
          <Row label="Outstanding">{money(outstandingValue)}</Row>
          <Row label="Currency">
            <Code>{order.currencyCode}</Code>
          </Row>
        </dl>
      </div>
    </Panel>
  );
}

/** Lines received and to come: for staff who can't see costs. */
function LinesSummary({ order }: { readonly order: PurchaseOrder }) {
  const live = order.lines.filter((l) => l.status !== "cancelled");
  const done = live.filter((l) => l.status === "complete").length;
  return (
    <Panel title="Summary">
      <div className="space-y-2">
        <ReceiptBar
          received={done}
          ordered={live.length}
          cancelled={order.status === "cancelled"}
          className="h-2"
        />
        <div className="text-muted-foreground flex justify-between text-xs tabular">
          <span>
            {formatInteger(done)} of {formatInteger(live.length)} lines complete
          </span>
        </div>
      </div>
    </Panel>
  );
}

function DetailsPanel({ order }: { readonly order: PurchaseOrder }) {
  return (
    <Panel title="Details">
      <dl className="divide-border/70 divide-y text-sm">
        <Row label="Supplier">
          <Link
            to="/suppliers/$code"
            params={{ code: order.supplierCode }}
            className="hover:underline"
          >
            <Code>{order.supplierCode}</Code>
          </Link>
        </Row>
        <Row label="Type">{poTypeLabels[order.type]}</Row>
        <Row label="Category">{poCategoryLabels[order.category]}</Row>
        {order.customerDeliveryAddress === null ? (
          <Row label="Deliver to">{deliverToLabel[order.deliverTo]}</Row>
        ) : (
          // The address wraps, where a row's value is cut to one line.
          <div className="flex items-start justify-between gap-4 py-2">
            <dt className="text-muted-foreground">Deliver to</dt>
            <dd className="min-w-0 text-right">
              {deliverToLabel[order.deliverTo]}
              <div className="text-muted-foreground" data-testid="po-delivery-address">
                <AddressBlock address={deliveryAddress(order.customerDeliveryAddress)} />
              </div>
            </dd>
          </div>
        )}
        {order.currencyCode !== HOME_CURRENCY && (
          <Row label="Exchange rate">
            {order.exchangeRate === null
              ? "Not entered"
              : `${formatNumber(order.exchangeRate)} ${HOME_CURRENCY} per ${order.currencyCode}`}
          </Row>
        )}
        {order.salesOrderNo !== null && (
          <Row label="Sales order">
            <OrderLink orderNo={order.salesOrderNo} />
          </Row>
        )}
        <Row label="Ordered">{formatDate(order.orderDate)}</Row>
        <Row label="Raised by">{order.createdByName ?? "—"}</Row>
        <Row label="Last changed">{formatDate(order.updatedAt)}</Row>
      </dl>
      <div className="mt-4">
        <div className="text-muted-foreground mb-1 text-xs font-medium">Sent to the supplier</div>
        {order.sends.length === 0 ? (
          <p className="text-muted-foreground text-sm">Not sent yet.</p>
        ) : (
          <ul className="space-y-1.5 text-sm" aria-label="Sends">
            {order.sends.map((send) => (
              <li key={send.id}>
                <div>
                  {sendMethodLabels[send.method]}
                  {send.sentTo && <> to {send.sentTo}</>}
                </div>
                <div className="text-muted-foreground text-xs">
                  {dateTime(send.sentAt)}
                  {send.sentByName && <> by {send.sentByName}</>}
                  {send.note && <> · {send.note}</>}
                </div>
                {send.files.length > 0 && (
                  <div className="text-muted-foreground text-xs" data-testid="po-send-files">
                    With{" "}
                    {send.files
                      .map((f) =>
                        [
                          f.fileName,
                          f.drawing
                            ? `(${f.drawing === "cad" ? "CAD" : "artwork"}${f.revision ? ` rev ${f.revision}` : ""}${f.lineNo !== null ? `, line ${f.lineNo}` : ""})`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" "),
                      )
                      .join(", ")}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

function Sep() {
  return <span className="text-muted-foreground/50">·</span>;
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

/**
 * Who each line is bought for: the sales order line and customer it goes to (its own, its
 * job's, or the PO's sales order), and the item. From the order book's view of the PO's lines.
 */
function useLinesFor(poNo: number): ReadonlyMap<number, PurchaseOrderBookLine> {
  const result = useAtomValue(purchaseOrderBookLinesAtom(poNo));
  return AsyncResult.isSuccess(result)
    ? new Map(result.value.map((l) => [l.id, l]))
    : new Map<number, PurchaseOrderBookLine>();
}

function LineFor({ line }: { readonly line: PurchaseOrderBookLine | undefined }) {
  if (line === undefined) return null;
  return (
    <>
      {line.linkedOrderNo !== null && (
        <span className="whitespace-nowrap">
          For{" "}
          <OrderLink orderNo={line.linkedOrderNo}>
            {line.linkedOrderLineNo === null
              ? `order ${line.linkedOrderNo}`
              : `order ${line.linkedOrderNo}/${line.linkedOrderLineNo}`}
          </OrderLink>
        </span>
      )}
      {line.customerCode !== null && (
        <CustomerLink code={line.customerCode}>
          <span className="font-sans">{line.customerName ?? line.customerCode}</span>
        </CustomerLink>
      )}
      {line.specNo !== null && <SpecLink specNo={line.specNo} versionNo={line.specVersionNo} />}
    </>
  );
}

function LinesTable({
  order,
  canEditLines,
  lines,
  currency,
  showValues,
  openFollowUps,
  onSendOut,
}: {
  readonly order: PurchaseOrder;
  /** Show the edit / complete / cancel menu on each line. */
  readonly canEditLines: boolean;
  /** Record work going out to the supplier; null when the order is not outwork. */
  readonly onSendOut: ((line: PurchaseOrderLine) => void) | null;
  readonly lines: ReadonlyArray<PurchaseOrderLine>;
  readonly currency: string;
  /** False for staff who can't see costs: no prices or values. */
  readonly showValues: boolean;
  /** The line of each open supplier follow-up. */
  readonly openFollowUps: ReadonlyArray<number>;
}) {
  const forWhom = useLinesFor(order.poNo);
  if (lines.length === 0) {
    return (
      <EmptyMessage
        icon={PackageOpenIcon}
        title="No lines"
        description="This order has no lines yet."
      />
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr className="text-muted-foreground text-xs">
            <Th className="w-10 pl-5">#</Th>
            <Th>Item</Th>
            <Th>Due</Th>
            <Th>Received</Th>
            {showValues && <Th className="text-right">Value</Th>}
            <Th className={canEditLines ? "" : "pr-5"}>Status</Th>
            {canEditLines && <Th className="w-10 pr-5" />}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const settled = line.status === "complete" || line.status === "cancelled";
            return (
              <tr
                key={line.id}
                className={cn(
                  "hover:bg-muted/40 transition-colors",
                  line.status === "cancelled" && "opacity-60",
                )}
              >
                <Td className="text-muted-foreground pl-5 font-mono text-xs">{line.lineNo}</Td>
                <Td className="min-w-40 whitespace-normal">
                  <div className="line-clamp-2 max-w-[16rem] font-medium">
                    {line.description || "—"}
                  </div>
                  <div className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
                    {line.partNo && (
                      <PartNo
                        partNo={line.partNo}
                        inline
                        className="text-muted-foreground text-[11.5px]"
                      />
                    )}
                    {line.worksOrderNo !== null && (
                      <Link
                        to="/production/$woNo"
                        params={{ woNo: String(line.worksOrderNo) }}
                        className="hover:text-foreground whitespace-nowrap underline-offset-4 hover:underline"
                      >
                        Job {line.worksOrderNo}
                        {line.jobOperationSeq !== null && `, step ${line.jobOperationSeq}`}
                      </Link>
                    )}
                    <LineFor line={forWhom.get(line.id)} />
                    {poLineItemCode(line) !== null && (
                      <span
                        className="whitespace-nowrap"
                        data-testid={`line-supplier-po-${line.lineNo}`}
                        title="The PO number the supplier puts on the load tag: the item's disguised code after the PO number"
                      >
                        Supplier's PO{" "}
                        <span className="font-mono">
                          {supplierPoRef(order.poNo, poLineItemCode(line))}
                        </span>
                      </span>
                    )}
                    {line.discountPct > 0 && <span>{formatNumber(line.discountPct)}% off</span>}
                    {line.supplierRef && <span>Ref {line.supplierRef}</span>}
                    {line.packSize !== null && <span>Packs of {formatNumber(line.packSize)}</span>}
                    {millScoresText(line) !== null && (
                      <span data-testid={`line-mill-scores-${line.lineNo}`}>
                        {millScoresText(line)}
                      </span>
                    )}
                  </div>
                  <ToolingLineDetail line={line} />
                  {(line.expenseDepartment || line.expenseCostCentre || line.expenseNominal) && (
                    <div className="text-muted-foreground text-xs">
                      Charge to{" "}
                      {[line.expenseDepartment, line.expenseCostCentre, line.expenseNominal]
                        .map((c) => c || "—")
                        .join(" / ")}
                    </div>
                  )}
                </Td>
                <Td>
                  <DueDate dueOn={line.dueOn} settled={settled} stacked />
                </Td>
                <Td>
                  <div className="flex items-center gap-3">
                    <ReceiptBar
                      received={line.receivedQty}
                      ordered={line.quantity}
                      cancelled={line.status === "cancelled"}
                      // The figures beside it say the same: on a laptop it gives way to them.
                      className="hidden w-14 2xl:block"
                    />
                    {isRoll(line) ? (
                      <span className="flex flex-col text-xs whitespace-nowrap tabular">
                        <span>
                          <span className="font-medium">
                            {formatTons(line.receivedQty / LB_PER_TON)}
                          </span>
                          <span className="text-muted-foreground">
                            {" "}
                            / {formatTons(line.quantity / LB_PER_TON)}
                          </span>
                        </span>
                        <span className="text-muted-foreground text-[11px]">
                          {rollDetailText(line.quantity, line)}
                        </span>
                      </span>
                    ) : (
                      <span className="text-xs whitespace-nowrap tabular">
                        <span className="font-medium">{formatNumber(line.receivedQty)}</span>
                        <span className="text-muted-foreground">
                          {" "}
                          / {formatNumber(line.quantity)} {line.unitCode}
                        </span>
                      </span>
                    )}
                  </div>
                  {line.sentQty > 0 && (
                    <div className="text-muted-foreground mt-0.5 text-[11px] tabular">
                      {formatNumber(line.sentQty)} sent out
                    </div>
                  )}
                </Td>
                {showValues && (
                  <Td className="text-right tabular">
                    <div className="font-medium">{formatAmount(line.value, currency)}</div>
                    {line.localValue !== null && (
                      <div className="text-muted-foreground text-[11px]">
                        {formatAmount(line.localValue, HOME_CURRENCY)} {HOME_CURRENCY}
                      </div>
                    )}
                    <div className="text-muted-foreground text-[11px]">
                      {formatAmount(line.price, currency)}{" "}
                      {line.priceBasis === "per_msf"
                        ? "/ MSF"
                        : line.priceBasis === "per_ton"
                          ? `/ t${
                              line.lbPerMsf && line.price !== null
                                ? ` · ${formatAmount(perTonToPerMsf(line.price, line.lbPerMsf), currency)} / MSF`
                                : ""
                            }`
                          : `/ ${line.unitCode || "unit"}`}
                    </div>
                  </Td>
                )}
                <Td className="pr-5">
                  <div className="flex flex-col items-start gap-1">
                    <PoLineStatusBadge status={line.status} />
                    {onSendOut && !settled && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-ml-2 h-6 px-2 text-xs"
                        onClick={() => onSendOut(line)}
                      >
                        <SendIcon className="size-3" />
                        Send out
                      </Button>
                    )}
                    <FollowUpFlag count={openFollowUps.filter((id) => id === line.id).length} />
                  </div>
                </Td>
                {canEditLines && (
                  <Td className="pr-5">
                    <PoLineActions order={order} line={line} />
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Th({
  children,
  className,
}: {
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return (
    <th className={cn("border-b px-2 pb-2 text-left font-medium whitespace-nowrap", className)}>
      {children}
    </th>
  );
}

function Td({
  children,
  className,
}: {
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return (
    <td
      className={cn(
        "border-border/70 border-b px-2 py-2.5 align-middle whitespace-nowrap",
        className,
      )}
    >
      {children}
    </td>
  );
}

type PoLines = ReadonlyArray<PurchaseOrderLine>;

function ReceiptsList({
  poNo,
  lines,
  canCancel,
}: {
  readonly poNo: number;
  readonly lines: PoLines;
  readonly canCancel: boolean;
}) {
  const result = useAtomValue(goodsReceiptsAtom(poNo));
  return AsyncResult.builder(result)
    .onInitial(() => (
      <div className="space-y-2 px-5 py-2">
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    ))
    .onFailure(() => <EmptyMessage icon={CircleAlertIcon} title="Couldn't load the receipts" />)
    .onSuccess((receipts) =>
      receipts.length === 0 ? (
        <EmptyMessage
          icon={PackageOpenIcon}
          title="Nothing received yet"
          description="Book a receipt when the goods arrive."
        />
      ) : (
        <ul className="divide-border/70 divide-y">
          {receipts.map((r) => (
            <ReceiptItem key={r.grnNo} receipt={r} lines={lines} canCancel={canCancel} />
          ))}
        </ul>
      ),
    )
    .render();
}

function ReceiptItem({
  receipt,
  lines,
  canCancel,
}: {
  readonly receipt: GoodsReceiptSummary;
  readonly lines: PoLines;
  readonly canCancel: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelled = receipt.cancelledAt !== null;
  return (
    <li className={cn(cancelled && "opacity-70")}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="hover:bg-muted/40 flex w-full items-center gap-4 px-5 py-3 text-left transition-colors"
      >
        <div className="bg-success-soft text-success-ink flex size-8 shrink-0 items-center justify-center rounded-lg">
          <PackageCheckIcon className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 text-sm">
            <span className="font-medium">GRN</span>
            <Code>{receipt.grnNo}</Code>
            {cancelled && (
              <span className="bg-muted text-muted-foreground rounded px-1.5 text-xs">
                Cancelled
              </span>
            )}
            {receipt.supplierAdviceNo && (
              <span className="text-muted-foreground truncate text-xs">
                Advice {receipt.supplierAdviceNo}
              </span>
            )}
          </div>
          <div className="text-muted-foreground text-xs">
            {formatDate(receipt.receivedOn)} · {formatInteger(receipt.lineCount)}{" "}
            {receipt.lineCount === 1 ? "line" : "lines"}
            {receipt.cancelledAt !== null && (
              <>
                {" "}
                · cancelled {formatDate(receipt.cancelledAt)}
                {receipt.cancelledByName && <> by {receipt.cancelledByName}</>}
                {receipt.cancelReason && <>: {receipt.cancelReason}</>}
              </>
            )}
          </div>
        </div>
        <div className="text-right text-sm font-medium tabular">
          {formatNumber(receipt.totalQuantity)}
          <div className="text-muted-foreground text-xs font-normal">total qty</div>
        </div>
        <ChevronRightIcon
          className={cn("text-muted-foreground size-4 transition-transform", open && "rotate-90")}
        />
      </button>
      {open && (
        <>
          <ReceiptLines grnNo={receipt.grnNo} lines={lines} />
          {canCancel && !cancelled && (
            <div className="bg-muted/30 flex justify-end px-5 pb-3">
              <Button variant="outline" size="sm" onClick={() => setCancelling(true)}>
                <Undo2Icon />
                Cancel receipt
              </Button>
            </div>
          )}
        </>
      )}
      {canCancel && !cancelled && (
        <CancelReceiptDialog
          grnNo={receipt.grnNo}
          poNo={receipt.poNo}
          open={cancelling}
          onOpenChange={setCancelling}
        />
      )}
    </li>
  );
}

function ReceiptLines({ grnNo, lines }: { readonly grnNo: number; readonly lines: PoLines }) {
  const poLines = new Map(lines.map((l) => [l.id, l]));
  const result = useAtomValue(goodsReceiptAtom(grnNo));
  return (
    <div className="bg-muted/30 px-5 py-3 pl-[4.25rem]">
      {AsyncResult.builder(result)
        .onInitial(() => <Skeleton className="h-8" />)
        .onFailure(() => (
          <span className="text-muted-foreground text-sm">Couldn't load the lines.</span>
        ))
        .onSuccess((grn) => (
          <ul className="space-y-1.5 text-sm">
            {grn.lines.map((l) => (
              <li key={l.id} className="flex items-center gap-3">
                <span className="text-muted-foreground w-6 font-mono text-xs">{l.lineNo}</span>
                <span className="min-w-0 flex-1 truncate">{l.description || l.partNo || "—"}</span>
                {l.markComplete && (
                  <span className="text-muted-foreground text-xs">closed short</span>
                )}
                {l.damagedQty > 0 && (
                  <span className="text-warning-ink text-xs">
                    {receiptQuantity(l.damagedQty, poLines.get(l.poLineId))} damaged
                  </span>
                )}
                {l.palletIds.length > 0 && (
                  <span className="text-muted-foreground text-xs">
                    {l.palletIds.length}{" "}
                    {rollOf(poLines.get(l.poLineId))
                      ? l.palletIds.length === 1
                        ? "roll"
                        : "rolls"
                      : l.palletIds.length === 1
                        ? "pallet"
                        : "pallets"}
                  </span>
                )}
                <span className="font-medium tabular">
                  {receiptQuantity(l.quantity, poLines.get(l.poLineId))}
                </span>
              </li>
            ))}
          </ul>
        ))
        .render()}
    </div>
  );
}
