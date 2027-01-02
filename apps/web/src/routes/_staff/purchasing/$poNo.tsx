import { useAtomValue } from "@effect/atom-react";
import {
  arrivesAfterRun,
  type GoodsReceiptSummary,
  HOME_CURRENCY,
  LB_PER_TON,
  linesNeedingItem,
  type PriceCurrency,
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
  Undo2Icon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { RecordTabs } from "@/components/app/record-tabs";
import { AskStaff } from "@/components/asks/ask-staff";
import { type Column, DataTable } from "@/components/data-table";
import { submits } from "@/components/dialog-parts";
import { EmailLog, useDocumentEmails } from "@/components/email/email-log";
import { KeepOpen } from "@/components/keep-open";
import { CustomerLink, JobLink, OrderLink, SpecLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import { AddressBlock } from "@/components/print/print-page";
import { columnIf } from "@/components/purchasing/column-if";
import { EmailPosButton } from "@/components/purchasing/email-po";
import { FollowUpFlag, FollowUpList } from "@/components/purchasing/follow-ups";
import { inToast } from "@/components/purchasing/in-toast";
import { MatchInvoiceStep } from "@/components/purchasing/match-invoice";
import { millScoresText } from "@/components/purchasing/mill-scores";
import { NoPriceNotice, UnpricedLines } from "@/components/purchasing/no-price-notice";
import { PoChargesPanel } from "@/components/purchasing/po-charges";
import { PoLineActions } from "@/components/purchasing/po-line-actions";
import {
  deliverToLabel,
  displayStatus,
  dueClass,
  dueState,
  entersLines,
  errorTag,
  hasNoPrice,
  NO_PRICE,
  PoLineStatusBadge,
  poCategoryLabels,
  poTypeLabels,
  ReceiptBar,
  receivedShare,
  sendMethodLabels,
  useCanCancelReceipt,
} from "@/components/purchasing/po-meta";
import { deliveryAddress } from "@/components/purchasing/po-wording";
import {
  needsDrawing,
  ToolCell,
  ToolCheck,
  ToolDrawing,
  ToolItems,
  ToolingCostPanel,
  ToolingFiles,
  toolSpecText,
} from "@/components/purchasing/tooling-po";
import { PageWarning } from "@/components/purchasing/warnings";
import { boardSize } from "@/components/stock/part-no";
import {
  formatTons,
  isRoll,
  rollDetailText,
  rollQuantityText,
} from "@/components/stock/roll-figures";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeCause } from "@/lib/errors";
import {
  dateTime,
  formatDate,
  formatDue,
  formatInteger,
  formatMoneyIn,
  formatNumber,
  formatPercent,
  price,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { perWord, purchaseLineGrade, purchaseLineText, purchaseUnit } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";
import {
  goodsReceiptAtom,
  goodsReceiptsAtom,
  purchaseOrderAtom,
  purchaseOrderBookLinesAtom,
  purchasingKey,
  setPurchaseOrderSupplierNoAtom,
} from "@/rpc/purchasing";

const SendOutDialog = openedLater(() =>
  import("@/components/outwork/send-out-dialog").then((m) => m.SendOutDialog),
);
const poActions = () => import("@/components/purchasing/po-actions");
const UnlockPoDialog = openedLater(() => poActions().then((m) => m.UnlockPoDialog));
const MarkSentDialog = openedLater(() => poActions().then((m) => m.MarkSentDialog));
const CancelReceiptDialog = openedLater(() => poActions().then((m) => m.CancelReceiptDialog));
const CancelPoDialog = openedLater(() => poActions().then((m) => m.CancelPoDialog));
const EditPoHeaderDialog = openedLater(() =>
  import("@/components/purchasing/po-header-dialog").then((m) => m.EditPoHeaderDialog),
);
const AddPoLineDialog = openedLater(() =>
  import("@/components/purchasing/po-line-dialog").then((m) => m.AddPoLineDialog),
);
const ReceiveGoodsDialog = openedLater(() =>
  import("@/components/purchasing/receive-goods-dialog").then((m) => m.ReceiveGoodsDialog),
);

export const Route = createFileRoute("/_staff/purchasing/$poNo")({
  validateSearch: searchParams(recordTab),
  component: PurchaseOrderPage,
});

function PurchaseOrderPage() {
  const { poNo } = Route.useParams();
  const n = recordNo(poNo);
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
        <Skeleton className="h-40 rounded-xl" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-60 rounded-xl lg:col-span-2" />
          <Skeleton className="h-60 rounded-xl" />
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
              description={describeCause(cause)}
            />
          </Panel>
        </Page>
      ),
    )
    .onSuccess((order) => <PurchaseOrderView order={order} />)
    .render();
}

/** What the PO's buttons open. */
type PoDialog = "unlock" | "sent" | "cancel" | "edit" | "add" | "receive";

function PurchaseOrderView({ order }: { readonly order: PurchaseOrder }) {
  const { can, canCall } = useAccess();
  const { buying } = useCadRates();
  // Without `goods.receive`, only goods the supplier took straight to the customer.
  const canReceive =
    can("goods.receive") || (order.deliverTo === "customer" && canCall("receiveGoods"));
  const notCancelled = order.status !== "cancelled";
  // Printed (or sent) for the supplier: locked against changes until unlocked (PCKs016).
  const locked = order.printedAt !== null;
  const canAddLine =
    entersLines(order) && notCancelled && !locked && canCall("addPurchaseOrderLine");
  const canEdit = notCancelled && !locked && canCall("updatePurchaseOrder");
  const canUnlock = locked && notCancelled && canCall("unlockPurchaseOrder");
  const canMarkSent = notCancelled && canCall("recordPurchaseOrderSent");
  const [dialog, setDialog] = useState<PoDialog | null>(null);
  const [sending, setSending] = useState<PurchaseOrderLine | null>(null);
  const canSend =
    canCall("recordOutworkSend") &&
    (order.type === "back_to_back" || order.lines.some((l) => l.jobOperationId !== null));
  const live = order.lines.filter((l) => l.status !== "cancelled");
  const outstanding = live.filter((l) => l.status === "open" || l.status === "part_received");
  // A complete line can still take a delivery, once confirmed (OrderlineBOX asks the same).
  const receivable = outstanding.length > 0 || live.some((l) => l.status === "complete");
  const anyReceived = order.lines.some((l) => l.receivedQty > 0);
  const mayUndoReceipt = useCanCancelReceipt();
  // With everything in, only cancelling the receipts would cancel anything.
  const canCancel =
    notCancelled &&
    canCall("cancelPurchaseOrder") &&
    (outstanding.length > 0 ||
      !anyReceived ||
      order.receipts.every((r) => r.cancelledAt !== null || mayUndoReceipt(r)));
  const openFollowUps = order.followUps.filter((f) => f.clearedAt === null);
  const lastSend = order.sends.at(-1);
  const changedSinceSent = order.sendState === "changed";
  // Board for a customer order with no item to put a code after the PO number (Trello card 120).
  const needingItem = notCancelled ? linesNeedingItem(order) : [];

  const opens = (
    name: PoDialog,
    icon: ReactNode,
    label: string,
    button: ComponentProps<typeof Button> = { variant: "outline" },
  ) => (
    <Button {...button} onClick={() => setDialog(name)}>
      {icon}
      {label}
    </Button>
  );

  const header = (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              PO <span className="font-mono tracking-normal">{order.poNo}</span>
            </span>
            <PoLineStatusBadge status={displayStatus(order.status, anyReceived)} />
            {notCancelled && (
              <span
                className={cn(
                  "rounded-md px-2 py-0.5 text-xs font-medium tracking-normal",
                  lastSend && !changedSinceSent
                    ? "bg-success-soft text-success-ink"
                    : "bg-warning-soft text-warning-ink",
                )}
              >
                {lastSend
                  ? `${changedSinceSent ? "Changed since sent" : "Sent"} ${formatDate(lastSend.sentAt)}`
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
            <EmailPosButton orders={[order]} />
            {canMarkSent && opens("sent", <MailCheckIcon />, "Mark as sent")}
            {canCancel && opens("cancel", <BanIcon />, "Cancel PO")}
            {canEdit && opens("edit", <PencilIcon />, "Edit")}
            {canAddLine && opens("add", <PlusIcon />, "Add line")}
            {canReceive &&
              notCancelled &&
              receivable &&
              opens("receive", <PackageCheckIcon />, "Receive goods", {
                variant: outstanding.length > 0 ? "default" : "outline",
              })}
          </>
        }
      />

      {notCancelled && !anyReceived && <UnpricedLines orders={[order]} exceptBoard />}
      {anyReceived && <MatchInvoiceStep supplierCode={order.supplierCode} poNo={order.poNo} />}

      {order.totalValue !== null && <NoPriceNotice order={order} />}

      {needingItem.length > 0 && (
        <PageWarning label="Item to link">
          {needingItem.length === 1
            ? `Line ${needingItem[0]!.lineNo} has no item`
            : `Lines ${needingItem.map((l) => l.lineNo).join(", ")} have no item`}
          , so the supplier gets the plain PO number for {needingItem.length === 1 ? "it" : "them"}.{" "}
          {!locked
            ? "Edit"
            : canUnlock
              ? "Unlock the PO, edit"
              : `${whoCan("purchasing.edit")} can unlock the PO: then edit`}{" "}
          the line and give it the job its board is for: the PO then prints the item code after the
          PO number, for the load tag.
        </PageWarning>
      )}

      {!canReceive && notCancelled && outstanding.length > 0 && (
        <AskStaff kind="receiveGoods" recordKey={String(order.poNo)} says="Receiving goods" />
      )}

      {changedSinceSent && lastSend && (
        <PageWarning label="Changed since sent">
          This PO was changed after it was sent on {formatDate(lastSend.sentAt)}, so{" "}
          {order.supplierName} still has the old one. Send it again and mark it as sent.
        </PageWarning>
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
            {order.printedByName ? ` by ${order.printedByName}` : ""}, so it is locked:{" "}
            {canUnlock
              ? "unlock it to change the order or its lines."
              : `${whoCan("purchasing.edit")} can unlock it to change the order or its lines.`}{" "}
            Goods can still be received.
          </span>
          {canUnlock &&
            opens("unlock", <LockOpenIcon />, "Unlock", { variant: "outline", size: "sm" })}
        </div>
      )}
    </>
  );

  // Follow-ups and lines take the page's whole width, so a line's facts fit on one row.
  const details = (
    <div className="flex min-w-0 flex-col gap-6 compact:gap-3">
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
      >
        <LinesTable
          order={order}
          canEditLines={canCall("updatePurchaseOrderLine")}
          currency={buying(order)}
          showValues={order.totalValue !== null}
          openFollowUps={openFollowUps.map((f) => f.poLineId)}
          onSendOut={canSend ? setSending : null}
        />
      </Panel>
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <PoChargesPanel order={order} />
          <ToolingFiles order={order} />
          <Panel
            title="Goods received"
            description="Receipts (GRNs) booked against this order"
            contentClassName="px-0 pb-2"
          >
            <ReceiptsList poNo={order.poNo} lines={order.lines} />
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
    </div>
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
      {(
        [
          ["receive", canReceive, ReceiveGoodsDialog],
          ["add", canAddLine, AddPoLineDialog],
          ["edit", canEdit, EditPoHeaderDialog],
          ["sent", canMarkSent, MarkSentDialog],
          ["cancel", canCancel, CancelPoDialog],
          ["unlock", canUnlock, UnlockPoDialog],
        ] as const
      ).map(([name, allowed, Dialog]) => (
        <KeepOpen key={name} when={allowed} open={dialog === name}>
          <Dialog
            order={order}
            open={dialog === name}
            onOpenChange={(open) => setDialog((now) => (open ? name : now === name ? null : now))}
          />
        </KeepOpen>
      ))}
    </Page>
  );
}

/** A received quantity; a roll line's in tons, pounds, MSF and linear feet. */
const receiptQuantity = (quantity: number, line: PurchaseOrderLine | undefined) =>
  line && isRoll(line) ? rollQuantityText(quantity, line) : formatNumber(quantity);

/** Order value, received and to come: for staff who can see costs. */
function ValueSummary({
  order,
  totalValue,
}: {
  readonly order: PurchaseOrder;
  readonly totalValue: number;
}) {
  const live = order.lines.filter((l) => l.status !== "cancelled");
  const worth = (qtyOf: (l: PurchaseOrderLine) => number) =>
    live.reduce(
      (sum, l) => sum + (l.quantity > 0 ? ((l.value ?? 0) * qtyOf(l)) / l.quantity : 0),
      0,
    );
  // What came, even past what was ordered: the supplier bills it all.
  const receivedValue = worth((l) => l.receivedQty);
  const outstandingValue = worth((l) => l.outstandingQty);
  const charges = order.charges.reduce((s, c) => s + (c.value ?? 0), 0);
  // Charges beside the lines are not goods, so nothing receives them.
  const progress = receivedShare(live);
  const currency = useCadRates().buying(order);
  const noPrice = live.filter(hasNoPrice);
  /** With a quantity nobody has priced in it, a sum of nothing is not known and is no $0.00. */
  const money = (v: number, qtyOf?: (l: PurchaseOrderLine) => number) =>
    v === 0 && qtyOf && noPrice.some((l) => qtyOf(l) > 0) ? NO_PRICE : formatMoneyIn(v, currency);
  const toCome = money(outstandingValue, (l) => l.outstandingQty);

  return (
    <Panel title="Summary">
      <div className="space-y-4">
        <div>
          <div className="text-muted-foreground text-xs">Order value</div>
          <div className="mt-1 text-[1.75rem] leading-none font-semibold tracking-[-0.03em] tabular">
            {money(totalValue, (l) => l.quantity)}
          </div>
          {noPrice.length > 0 && totalValue > 0 && (
            <div className="text-muted-foreground mt-1 text-xs">
              {noPrice.length} {noPrice.length === 1 ? "line" : "lines"} with no price left out
            </div>
          )}
        </div>
        <div className="space-y-2">
          <ReceiptBar
            received={progress}
            ordered={1}
            cancelled={order.status === "cancelled"}
            className="h-2"
          />
          <div className="text-muted-foreground flex justify-between text-xs tabular">
            <span>{formatPercent(progress)} received</span>
            <span>{toCome === NO_PRICE ? "No price for what is" : toCome} to come</span>
          </div>
        </div>
        <dl className="divide-border/70 divide-y text-sm">
          <Row label="Received">{money(receivedValue, (l) => l.receivedQty)}</Row>
          <Row label="Outstanding">{toCome}</Row>
          {order.charges.length > 0 && <Row label="Charges">{money(charges)}</Row>}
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
        <SupplierOrderNoRow order={order} />
        {order.supplierRequestNo !== null && (
          <Row label="Price request">
            <Link
              to="/purchasing/supplier-requests/$requestNo"
              params={{ requestNo: String(order.supplierRequestNo) }}
              className="hover:underline"
            >
              <Code>{order.supplierRequestNo}</Code>
            </Link>
          </Row>
        )}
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
        <UnsentEmails poNo={order.poNo} />
      </div>
    </Panel>
  );
}

/**
 * The supplier's own number for the order, off their confirmation, to look the PO up by. It is on
 * nothing we print or send, so it can be typed in while the PO is locked.
 */
function SupplierOrderNoRow({ order }: { readonly order: PurchaseOrder }) {
  const { canCall } = useAccess();
  const save = useSave(setPurchaseOrderSupplierNoAtom, [purchasingKey], inToast());
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  if (!canCall("setPurchaseOrderSupplierNo")) {
    return order.supplierOrderNo === "" ? null : (
      <Row label="Supplier's order no.">{order.supplierOrderNo}</Row>
    );
  }
  const typed = draft?.trim();
  const changed = typed !== undefined && typed !== order.supplierOrderNo;
  const run = async () => {
    if (!changed) return setDraft(null);
    if (!(await save.run({ poNo: order.poNo, supplierOrderNo: typed }))) return;
    setDraft(null);
    toast.success(
      typed === "" ? "Supplier's order number cleared" : "Supplier's order number saved",
    );
  };
  return (
    <form className="flex items-center justify-between gap-4 py-2" onSubmit={submits(run)}>
      <dt className="text-muted-foreground shrink-0">
        <label htmlFor={id}>Supplier's order no.</label>
      </dt>
      <dd className="flex min-w-0 items-center gap-1">
        <Input
          reads="text"
          id={id}
          className="h-7 w-36 text-right"
          maxLength={60}
          autoComplete="off"
          placeholder="From their confirmation"
          value={draft ?? order.supplierOrderNo}
          disabled={save.busy}
          onChange={(e) => setDraft(e.target.value)}
        />
        {changed && (
          <Button type="submit" size="sm" className="h-7" disabled={save.busy}>
            Save
          </Button>
        )}
      </dd>
    </form>
  );
}

/** Emails of the PO that didn't go out, and why; one that did is among the sends. */
function UnsentEmails({ poNo }: { readonly poNo: number }) {
  const unsent = useDocumentEmails("purchase_order", poNo).filter((e) => e.outcome !== "sent");
  return unsent.length === 0 ? null : (
    <div className="mt-2">
      <EmailLog emails={unsent} />
    </div>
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

/** A line's part: a sheet by its size in inches (its part number on hover), else the number. */
function LinePart({ partNo }: { readonly partNo: string }) {
  const size = boardSize(partNo);
  return (
    <span data-whole="" title={partNo} className="block max-w-36 truncate min-[1400px]:max-w-56">
      {size === null ? <Code>{partNo}</Code> : <span className="font-medium tabular">{size}</span>}
    </span>
  );
}

const isSettled = (line: PurchaseOrderLine) =>
  line.status === "complete" || line.status === "cancelled";

/** What a line's price is for. */
const perText = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_msf"
    ? "/ MSF"
    : line.priceBasis === "per_ton"
      ? "/ t"
      : `/ ${perWord(line.unitCode) || "unit"}`;

/** A roll line's price per ton as a price per MSF; null for any other line. */
const rollPricePerMsf = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_ton" && line.lbPerMsf && line.price !== null
    ? perTonToPerMsf(line.price, line.lbPerMsf)
    : null;

/** The accounting codes a sundry line is charged to: "PROD / — / 5100"; "" with none. */
const chargeToText = (line: PurchaseOrderLine) => {
  const codes = [line.expenseDepartment, line.expenseCostCentre, line.expenseNominal];
  return codes.some((c) => c) ? codes.map((c) => c || "—").join(" / ") : "";
};

const isThere = <V,>(value: V | null | undefined | false | ""): value is V =>
  value !== null && value !== undefined && value !== false && value !== "";

/**
 * The PO's lines, one to a row. What only some POs have (a job, mill scores, a die's CAD, an
 * expense code) has a column only when a line on this one does.
 */
function LinesTable({
  order,
  canEditLines,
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
  readonly currency: PriceCurrency;
  /** False for staff who can't see costs: no prices or values. */
  readonly showValues: boolean;
  /** The line of each open supplier follow-up. */
  readonly openFollowUps: ReadonlyArray<number>;
}) {
  const { lines } = order;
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
  const buyerOf = (line: PurchaseOrderLine) => forWhom.get(line.id);
  const followUpsOf = (line: PurchaseOrderLine) =>
    openFollowUps.filter((id) => id === line.id).length;
  const boardTooLate = (l: PurchaseOrderLine) => arrivesAfterRun(l.expectedOn, l.runsOn);
  /** `column`, when any line `has` something in it. */
  const when = (has: (line: PurchaseOrderLine) => boolean, column: Column<PurchaseOrderLine>) =>
    columnIf(lines.some(has), column);
  /** A column of what some lines have (`of`), when one does; the others say `absent`. */
  const some = <V,>(
    of: (line: PurchaseOrderLine) => V | null | undefined | false | "",
    {
      cell,
      ...column
    }: Omit<Column<PurchaseOrderLine>, "cell"> & {
      readonly cell: (value: V, line: PurchaseOrderLine) => ReactNode;
    },
    absent = "—",
  ) =>
    when((l) => isThere(of(l)), {
      ...column,
      cell: (l) => {
        const value = of(l);
        return isThere(value) ? cell(value, l) : absent;
      },
    });

  const columns: ReadonlyArray<Column<PurchaseOrderLine>> = [
    {
      header: "#",
      cell: (l) => <span className="text-muted-foreground font-mono text-xs">{l.lineNo}</span>,
      sort: (l) => l.lineNo,
    },
    ...when((l) => l.partNo !== null, {
      header: "Part",
      cell: (l) => (l.partNo ? <LinePart partNo={l.partNo} /> : "—"),
      sort: (l) => l.partNo,
    }),
    {
      header: "Description",
      priority: 1,
      className: fillColumn,
      cell: (l) => <OneLine fill text={purchaseLineGrade(l)} className="font-medium" />,
      sort: purchaseLineGrade,
    },
    ...some((l) => l.tooling, { header: "Tool", cell: (tool) => <ToolCell tool={tool} /> }),
    ...when((l) => (l.tooling?.specNos.length ?? 0) > 0, {
      header: "For items",
      priority: 1,
      cell: (l) => <ToolItems tool={l.tooling} />,
    }),
    ...when((l) => toolSpecText(l) !== "", {
      header: "Specification",
      priority: 2,
      cell: (l) => <OneLine text={toolSpecText(l)} className="max-w-72" />,
    }),
    ...some((l) => (l.tooling?.drawing || needsDrawing(l)) && l.tooling, {
      header: "Drawing",
      cell: (tool) => <ToolDrawing tool={tool} />,
    }),
    ...some((l) => l.tooling !== null && l.tooling.matches !== null && l.tooling, {
      header: "Checked",
      priority: 1,
      cell: (tool) => <ToolCheck tool={tool} />,
    }),
    ...some((l) => l.worksOrderNo, {
      header: "Job",
      priority: 1,
      cell: (woNo, l) => (
        <span data-whole="">
          <JobLink woNo={woNo}>
            {woNo}
            {l.jobOperationSeq !== null && `, step ${l.jobOperationSeq}`}
          </JobLink>
        </span>
      ),
      sort: (l) => l.worksOrderNo,
    }),
    ...some((l) => buyerOf(l)?.linkedOrderNo, {
      header: "For order",
      priority: 2,
      cell: (orderNo, l) => {
        const lineNo = buyerOf(l)?.linkedOrderLineNo ?? null;
        return (
          <OrderLink orderNo={orderNo}>
            {orderNo}
            {lineNo === null ? "" : `/${lineNo}`}
          </OrderLink>
        );
      },
      sort: (l) => buyerOf(l)?.linkedOrderNo,
    }),
    ...when((l) => (buyerOf(l)?.customerCode ?? null) !== null, {
      header: "Customer",
      priority: 3,
      cell: (l) => {
        const line = buyerOf(l);
        const name = line?.customerName ?? line?.customerCode;
        return (
          <OneLine text={name} className="max-w-40">
            {line?.customerCode && (
              <CustomerLink code={line.customerCode}>
                <span className="font-sans">{name}</span>
              </CustomerLink>
            )}
          </OneLine>
        );
      },
      sort: (l) => buyerOf(l)?.customerName,
    }),
    ...some((l) => buyerOf(l)?.specNo, {
      header: "Item",
      priority: 3,
      cell: (specNo, l) => (
        <SpecLink specNo={specNo} versionNo={buyerOf(l)?.specVersionNo ?? null} />
      ),
      sort: (l) => buyerOf(l)?.specNo,
    }),
    ...some(poLineItemCode, {
      header: "Supplier's PO",
      priority: 1,
      cell: (code, l) => (
        <span
          className="font-mono text-[0.93em]"
          data-whole=""
          data-testid={`line-supplier-po-${l.lineNo}`}
          title="The PO number the supplier puts on the load tag: the item's disguised code after the PO number"
        >
          {supplierPoRef(order.poNo, code)}
        </span>
      ),
    }),
    ...some(millScoresText, {
      header: "Mill scores",
      priority: 1,
      cell: (scores, l) => (
        <span data-whole="" data-testid={`line-mill-scores-${l.lineNo}`}>
          {scores}
        </span>
      ),
    }),
    ...when((l) => l.supplierRef !== "", {
      header: "Supplier ref",
      priority: 2,
      cell: (l) => <OneLine text={l.supplierRef} className="max-w-36" />,
      sort: (l) => l.supplierRef,
    }),
    ...some((l) => l.packSize, {
      header: "Pack",
      priority: 3,
      cell: (size) => `Packs of ${formatNumber(size)}`,
    }),
    ...when((l) => chargeToText(l) !== "", {
      header: "Charge to",
      priority: 2,
      cell: (l) => <OneLine text={chargeToText(l)} className="max-w-56" />,
      sort: chargeToText,
    }),
    { header: "Due", cell: (l) => formatDate(l.dueOn), sort: (l) => l.dueOn },
    // The date the supplier last gave (Expected deliveries), when it is not the one ordered for.
    ...when((l) => !isSettled(l) && l.expectedOn !== l.dueOn, {
      header: "Expected",
      cell: (l) =>
        isSettled(l) || l.expectedOn === null ? (
          ""
        ) : (
          <span
            className={cn(
              l.dueOn !== null && l.expectedOn > l.dueOn && "text-warning-ink font-medium",
            )}
          >
            {formatDate(l.expectedOn)}
          </span>
        ),
      sort: (l) => l.expectedOn,
    }),
    // Board that comes after the day its job is planned to run: move the job or chase the supplier.
    ...when(boardTooLate, {
      header: "Job runs",
      cell: (l) =>
        boardTooLate(l) ? (
          <span className="text-critical-ink font-medium">
            {formatDate(l.runsOn)}, before it is in
          </span>
        ) : (
          ""
        ),
      sort: (l) => l.runsOn ?? null,
    }),
    ...some(
      (l) => !isSettled(l) && l.expectedOn,
      {
        header: "When",
        priority: 1,
        cell: (expectedOn) => (
          <span className={dueClass[dueState(expectedOn)]}>{formatDue(expectedOn)}</span>
        ),
      },
      "",
    ),
    {
      header: "Received",
      numeric: true,
      cell: (l) => (
        <span className="inline-flex items-center gap-3">
          <ReceiptBar
            received={l.receivedQty}
            ordered={l.quantity}
            cancelled={l.status === "cancelled"}
            // The figures beside it say the same: on a laptop it gives way to them.
            className="hidden w-14 2xl:block"
          />
          <span>
            <span className="font-medium">
              {isRoll(l) ? formatTons(l.receivedQty / LB_PER_TON) : formatNumber(l.receivedQty)}
            </span>
            <span className="text-muted-foreground">
              {" "}
              /{" "}
              {isRoll(l)
                ? formatTons(l.quantity / LB_PER_TON)
                : `${formatNumber(l.quantity)} ${purchaseUnit(l)}`}
            </span>
          </span>
        </span>
      ),
      sort: (l) => l.receivedQty,
    },
    ...some((l) => isRoll(l) && rollDetailText(l.quantity, l), {
      header: "Weight and length",
      priority: 2,
      numeric: true,
      cell: (detail) => detail,
    }),
    ...some((l) => l.sentQty > 0 && l.sentQty, {
      header: "Sent out",
      priority: 1,
      numeric: true,
      cell: (sent) => formatNumber(sent),
      sort: (l) => l.sentQty,
    }),
    ...columnIf<PurchaseOrderLine>(showValues, {
      header: "Price",
      numeric: true,
      cell: (l) =>
        hasNoPrice(l) ? (
          NO_PRICE
        ) : (
          <>
            {moneyIn(l.price, currency, price)}{" "}
            <span className="text-muted-foreground">{perText(l)}</span>
          </>
        ),
      sort: (l) => l.price,
    }),
    ...when((l) => showValues && rollPricePerMsf(l) !== null, {
      header: "Per MSF",
      priority: 3,
      numeric: true,
      cell: (l) => (hasNoPrice(l) ? NO_PRICE : moneyIn(rollPricePerMsf(l), currency)),
    }),
    ...some((l) => l.discountPct > 0 && l.discountPct, {
      header: "Discount",
      priority: 2,
      numeric: true,
      cell: (pct) => `${formatNumber(pct)}% off`,
    }),
    ...columnIf<PurchaseOrderLine>(showValues, {
      header: "Value",
      numeric: true,
      cell: (l) => (
        <span className="font-medium">{hasNoPrice(l) ? NO_PRICE : moneyIn(l.value, currency)}</span>
      ),
      sort: (l) => l.value,
    }),
    {
      header: "Status",
      cell: (l) => <PoLineStatusBadge status={l.status} />,
      sort: (l) => l.status,
    },
    ...when((l) => followUpsOf(l) > 0, {
      header: "Follow-ups",
      priority: 1,
      cell: (l) => <FollowUpFlag count={followUpsOf(l)} />,
      sort: followUpsOf,
    }),
    ...columnIf<PurchaseOrderLine>(canEditLines || onSendOut !== null, {
      header: "",
      className: "text-right",
      cell: (l) => (
        <span className="inline-flex items-center justify-end gap-1">
          {onSendOut && !isSettled(l) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => onSendOut(l)}
            >
              <SendIcon className="size-3" />
              Send out
            </Button>
          )}
          {canEditLines && <PoLineActions order={order} line={l} />}
        </span>
      ),
    }),
  ];

  return (
    <DataTable
      rows={lines}
      columns={columns}
      rowKey={(l) => l.id}
      rowProps={(l) => (l.status === "cancelled" ? { className: "opacity-60" } : {})}
    />
  );
}

type PoLines = ReadonlyArray<PurchaseOrderLine>;

function ReceiptsList({ poNo, lines }: { readonly poNo: number; readonly lines: PoLines }) {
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
        <ReceiptTable receipts={receipts} lines={lines} />
      ),
    )
    .render();
}

/** A PO's receipts, one row each; a row opens to the lines it booked. */
function ReceiptTable({
  receipts,
  lines,
}: {
  readonly receipts: ReadonlyArray<GoodsReceiptSummary>;
  readonly lines: PoLines;
}) {
  const canCancel = useCanCancelReceipt();
  const [cancelling, setCancelling] = useState<GoodsReceiptSummary | null>(null);
  const columns: ReadonlyArray<Column<GoodsReceiptSummary>> = [
    {
      header: "GRN",
      cell: (r) => (
        <Link
          to="/goods-in/$grnNo"
          params={{ grnNo: String(r.grnNo) }}
          className="underline-offset-4 hover:underline"
        >
          <Code>{r.grnNo}</Code>
        </Link>
      ),
      sort: (r) => r.grnNo,
    },
    {
      header: "Received",
      cell: (r) => formatDate(r.receivedOn),
      sort: (r) => r.receivedOn,
    },
    {
      header: "Advice",
      priority: 2,
      cell: (r) => <OneLine text={r.supplierAdviceNo} />,
      sort: (r) => r.supplierAdviceNo,
    },
    {
      header: "Lines",
      priority: 1,
      numeric: true,
      cell: (r) => formatInteger(r.lineCount),
      sort: (r) => r.lineCount,
    },
    {
      header: "Total qty",
      numeric: true,
      cell: (r) => <span className="font-medium">{formatNumber(r.totalQuantity)}</span>,
      sort: (r) => r.totalQuantity,
    },
    ...columnIf<GoodsReceiptSummary>(
      receipts.some((r) => r.cancelledAt !== null),
      {
        header: "Cancelled",
        cell: (r) =>
          r.cancelledAt === null
            ? "—"
            : `Cancelled ${formatDate(r.cancelledAt)}${
                r.cancelledByName ? ` by ${r.cancelledByName}` : ""
              }${r.cancelReason ? `: ${r.cancelReason}` : ""}`,
        sort: (r) => r.cancelledAt?.getTime(),
      },
    ),
    ...columnIf<GoodsReceiptSummary>(receipts.some(canCancel), {
      header: "",
      cell: (r) =>
        canCancel(r) && (
          <Button variant="outline" size="sm" onClick={() => setCancelling(r)}>
            <Undo2Icon />
            Cancel receipt
          </Button>
        ),
    }),
  ];
  return (
    <div className="px-5 pb-4">
      <DataTable
        rows={receipts}
        columns={columns}
        rowKey={(r) => r.grnNo}
        label="Receipts"
        rowProps={(r) => (r.cancelledAt === null ? {} : { className: "opacity-70" })}
        expand={{
          label: (r) => `Lines of GRN ${r.grnNo}`,
          testId: (r) => `receipt-${r.grnNo}-lines`,
          detail: (r) => <ReceiptLines grnNo={r.grnNo} lines={lines} />,
        }}
      />
      {cancelling && (
        <CancelReceiptDialog receipt={cancelling} open onOpenChange={() => setCancelling(null)} />
      )}
    </div>
  );
}

function ReceiptLines({ grnNo, lines }: { readonly grnNo: number; readonly lines: PoLines }) {
  const poLines = new Map(lines.map((l) => [l.id, l]));
  const rolls = new Set(lines.filter((l) => isRoll(l)).map((l) => l.id));
  const result = useAtomValue(goodsReceiptAtom(grnNo));
  return (
    <>
      {AsyncResult.builder(result)
        .onInitial(() => <Skeleton className="h-8" />)
        .onFailure(() => (
          <span className="text-muted-foreground text-sm">Couldn't load the lines.</span>
        ))
        .onSuccess((grn) => (
          <DataTable
            rows={grn.lines}
            rowKey={(l) => l.id}
            label={`Lines of GRN ${grnNo}`}
            columns={[
              { header: "Line", numeric: true, cell: (l) => l.lineNo },
              {
                header: "Item received",
                className: fillColumn,
                cell: (l) => <OneLine fill text={purchaseLineText(l)} />,
              },
              { header: "Closed", cell: (l) => (l.markComplete ? "Closed short" : "—") },
              {
                header: "Damaged",
                numeric: true,
                cell: (l) =>
                  l.damagedQty > 0 ? (
                    <span className="text-warning-ink">
                      {receiptQuantity(l.damagedQty, poLines.get(l.poLineId))}
                    </span>
                  ) : (
                    "—"
                  ),
              },
              {
                header: grn.lines.some((l) => rolls.has(l.poLineId)) ? "Rolls" : "Pallets",
                numeric: true,
                cell: (l) => (l.palletIds.length > 0 ? formatInteger(l.palletIds.length) : "—"),
              },
              {
                header: "Quantity",
                numeric: true,
                cell: (l) => (
                  <span className="font-medium">
                    {receiptQuantity(l.quantity, poLines.get(l.poLineId))}
                  </span>
                ),
              },
            ]}
          />
        ))
        .render()}
    </>
  );
}
