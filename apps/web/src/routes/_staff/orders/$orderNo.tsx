import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  CUSTOMER_RETURN_DISPOSITION_LABELS,
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturn,
  type CustomerReturnLine,
  DELIVERY_OUTCOME_LABELS,
  type DeliveryOutcome,
  type DespatchSummary,
  HOME_PRICE_CURRENCY,
  type InvoiceStatus,
  type InvoiceSummary,
  isCrossBorder,
  type OrderLineTrip,
  type PurchaseOrderBookLine,
  type SalesOrder,
  type SalesOrderLine,
  type SalesOrderLineAmendment,
  tripLabel,
  undeliveredQty,
} from "@rl-one/domain";
import { lineInstructions } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  ClipboardListIcon,
  FactoryIcon,
  FileCheckIcon,
  FileTextIcon,
  HistoryIcon,
  MoreHorizontalIcon,
  PackageCheckIcon,
  PencilIcon,
  PlusIcon,
  PrinterIcon,
  ReceiptTextIcon,
  ReplaceIcon,
  SearchXIcon,
  TriangleAlertIcon,
  TruckIcon,
  Undo2Icon,
  XCircleIcon,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { LinePrice } from "@/components/app/line-price";
import {
  Code,
  EmptyMessage,
  Page,
  PageHeader,
  Panel,
  StatusBadge,
  type Tone,
} from "@/components/app/page";
import { RecordNav } from "@/components/app/record-nav";
import { RecordTabs } from "@/components/app/record-tabs";
import { ComplaintsSection } from "@/components/complaints/complaints";
import { CashAccountBadge } from "@/components/customers/customer-meta";
import {
  CustomerStandingInstructions,
  useStandingInstructions,
} from "@/components/customers/standing-instructions";
import { TaxProblemNote } from "@/components/customers/tax-warning";
import { type Column, DataTable as PlainTable } from "@/components/data-table";
import { cellWithNote } from "@/components/data-table/condensed";
import { DataTable, DataTableColumnHeader, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ReturnCredit } from "@/components/despatch/customer-returns";
import { BilledNotShippedPanel } from "@/components/invoices/billed-not-shipped";
import { ItemFlags } from "@/components/item-flags";
import { KeepOpen } from "@/components/keep-open";
import { KitProgressPanel } from "@/components/kits/kit-progress";
import {
  CustomerReturnLink,
  DespatchLink,
  InvoiceLink,
  JobLink,
  PurchaseOrderLink,
  QuoteLink,
  SpecLink,
  TripLink,
} from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { AmendLineDialog, kitChangeText } from "@/components/orders/amend-line-dialog";
import { BoardOrderedNotice } from "@/components/orders/board-ordered-notice";
import { CallOffsPanel } from "@/components/orders/call-offs-panel";
import { CancelLineDialog } from "@/components/orders/cancel-line-dialog";
import { ChangeItemDialog } from "@/components/orders/change-item-dialog";
import { CloseLineShortDialog } from "@/components/orders/close-line-short-dialog";
import { CrossBorderBadge } from "@/components/orders/cross-border";
import {
  addressLabel,
  shipToLabel,
  useDeliveryAddresses,
} from "@/components/orders/delivery-address-select";
import { DepositsPanel } from "@/components/orders/deposits-panel";
import { chargesBillable, EditChargesDialog } from "@/components/orders/edit-charges-dialog";
import { EditOrderDialog } from "@/components/orders/edit-order-dialog";
import { EditPoDialog } from "@/components/orders/edit-po-dialog";
import { AddLines } from "@/components/orders/entry/add-lines";
import {
  OutdatedVersionNotices,
  PriceChangeNotices,
  UnbilledToolingNotice,
} from "@/components/orders/item-version-notices";
import { LineDetailsDialog } from "@/components/orders/line-details-dialog";
import {
  BoardAfterDueNotice,
  componentJobRows,
  jobLabel,
  LatePlanNotice,
  LineJobCell,
  OrderJobSheetPanel,
  OrderLineJobsProvider,
  showsBoard,
  showsToStock,
  useLineJobs,
  useOrderLineJobs,
} from "@/components/orders/line-jobs";
import { CustomerTold, PromisedDate } from "@/components/orders/new-date";
import { OrderActions, OrderPriceHoldNotice } from "@/components/orders/order-actions";
import { OrderNextStep } from "@/components/orders/order-next-step";
import { OrderPaymentsPanel, OrderPrepaymentNotice } from "@/components/orders/order-prepayment";
import {
  isClosedShort,
  OrderStatusBadge,
  orderTypeLabel,
  ShippedBar,
  shippedOf,
} from "@/components/orders/order-status";
import {
  OrderPalletPricesDialog,
  palletPriceLines,
} from "@/components/orders/pallet-prices-dialog";
import { LinePriceNotes } from "@/components/orders/price-notes";
import { PrintAllJobSheets } from "@/components/orders/print-job-sheets";
import { RepeatOrderButton } from "@/components/orders/repeat-order";
import { RollBackDialog } from "@/components/orders/roll-back-dialog";
import { OutworkPanel } from "@/components/outwork/outwork-panel";
import { RaiseOutworkDialog } from "@/components/outwork/raise-outwork-dialog";
import { JobsLeftOpen } from "@/components/production/job-left-open";
import { PoLineStatusBadge } from "@/components/purchasing/po-meta";
import { StatusLinksPanel } from "@/components/status-links/status-links-panel";
import { ToolingRepairNotices } from "@/components/tooling/tooling-repair";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { type PriceUnits, usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  dateTime,
  daysBetween,
  formatDate,
  formatDue,
  each as formatEach,
  formatExchangeRate,
  formatInteger,
  formatMoneyIn,
  formatNumber,
  todayIso,
} from "@/lib/format";
import { palletLines, palletPriceText, palletSumText } from "@/lib/pallet-charge";
import { recordNo } from "@/lib/record-no";
import { boolean, recordTab, searchParams } from "@/lib/search-params";
import { purchaseLineText } from "@/lib/units";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import { orderKitsQuery } from "@/rpc/kits";
import { orderDespatchesQuery, orderInvoicesQuery, salesOrderQuery } from "@/rpc/orders";
import { orderPurchaseLinesAtom } from "@/rpc/purchasing";

export const Route = createFileRoute("/_staff/orders/$orderNo")({
  // `add`: opens with a line to add, from the old address of the page that added them.
  validateSearch: searchParams({ ...recordTab, add: boolean }),
  component: OrderPage,
});

function OrderPage() {
  const { orderNo } = Route.useParams();
  const parsed = recordNo(orderNo);
  if (!Number.isInteger(parsed) || parsed <= 0) return <OrderNotFound orderNo={orderNo} />;
  return (
    <ClientOnly fallback={<OrderSkeleton />}>
      <OrderView orderNo={parsed} />
    </ClientOnly>
  );
}

function OrderView({ orderNo }: { readonly orderNo: number }) {
  const result = useAtomValue(salesOrderQuery(orderNo));
  // The side panels need only the number: start their queries with the order's, not after it.
  const { canCall } = useAccess();
  useAtomMount(orderKitsQuery(orderNo));
  const related = canCall("listDespatches");
  useAtomMount(queryIf(related, () => orderDespatchesQuery(orderNo)));
  useAtomMount(queryIf(related && canCall("listInvoices"), () => orderInvoicesQuery(orderNo)));
  return AsyncResult.builder(result)
    .onInitial(() => <OrderSkeleton />)
    .onErrorTag("NotFound", () => <OrderNotFound orderNo={String(orderNo)} />)
    .onFailure((cause) => (
      <Page>
        <Panel>
          <EmptyMessage
            icon={FileTextIcon}
            title="Couldn't load this order"
            description={describeCause(cause)}
          />
        </Panel>
      </Page>
    ))
    .onSuccess((order) => <OrderDetail order={order} />)
    .render();
}

function OrderNotFound({ orderNo }: { readonly orderNo: string }) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={SearchXIcon}
          title={`Order ${orderNo} doesn't exist`}
          description="It may have been typed wrong. Find it in the order book instead."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/orders">
                <ArrowLeftIcon />
                Order book
              </Link>
            </Button>
          }
        />
      </Panel>
    </Page>
  );
}

/* ------------------------------------------------------------------------------------------ */

const isLineLate = (line: SalesOrderLine) =>
  line.status === "open" && line.outstandingQty > 0 && daysBetween(todayIso(), line.nextDueOn) < 0;

/**
 * The value still to ship on a line: its share by quantity, except that a lot price is billed
 * whole on the line's first despatch, so a lot line owes nothing once anything has shipped.
 */
const valueToShip = (l: SalesOrderLine, units: PriceUnits) => {
  if (l.quantity <= 0) return 0;
  if (units.isLot(l.priceUnitCode)) return l.despatchedQty > 0 ? 0 : (l.lineValue ?? 0);
  return ((l.lineValue ?? 0) * l.outstandingQty) / l.quantity;
};

/**
 * How much of the order is still to ship, by value, or by quantity for staff who can't see
 * prices (the server sends them no line values). A make-only line ships but is never invoiced,
 * so it counts towards what has shipped and not towards the value outstanding. What a line closed
 * short never ships is not outstanding either, and has not shipped.
 */
const orderFigures = (lines: ReadonlyArray<SalesOrderLine>, prices: boolean, units: PriceUnits) => {
  const live = lines.filter((l) => l.status !== "cancelled");
  const open = live.filter((l) => l.status === "open");
  const sum = (rows: ReadonlyArray<SalesOrderLine>, f: (l: SalesOrderLine) => number) =>
    rows.reduce((s, l) => s + f(l), 0);
  const total = prices ? sum(live, (l) => l.lineValue ?? 0) : sum(live, (l) => l.quantity);
  const left = prices
    ? (l: SalesOrderLine) => valueToShip(l, units)
    : (l: SalesOrderLine) => l.outstandingQty;
  const toShip = sum(open, left);
  const outstanding = prices
    ? sum(
        open.filter((l) => l.orderType !== "works_only"),
        left,
      )
    : toShip;
  const neverShips = sum(
    live.filter(isClosedShort),
    (l) => ((prices ? (l.lineValue ?? 0) : l.quantity) * l.outstandingQty) / l.quantity,
  );
  return {
    live,
    total,
    outstanding,
    shippedPct: total > 0 ? (total - toShip - neverShips) / total : 0,
  };
};

/**
 * How much of the order has shipped, in words: a percentage, 100% only when all that was ordered
 * went. A line closed short says what shipped of what was ordered.
 */
const shippedText = (live: ReadonlyArray<SalesOrderLine>, shippedPct: number): string => {
  const short = live.filter(isClosedShort);
  const [only] = live.length === 1 ? short : [];
  if (only) return `${shippedOf(only)} shipped, closed short`;
  const notAll = short.length > 0 || live.some((l) => l.status === "open" && l.outstandingQty > 0);
  const pct = Math.min(Math.round(shippedPct * 100), notAll ? 99 : 100);
  const closed = short.map((l) => `line ${l.lineNo} closed short at ${shippedOf(l)}`);
  return [`${pct}% shipped`, ...closed].join(", ");
};

/**
 * What the value of a cancelled order comes from: no line of it counts any more, and a charge
 * still to invoice went with it. One already invoiced was billed all the same.
 */
const cancelledText = (order: SalesOrder) => {
  const lines = order.lines.length;
  const charges = (invoiced: boolean) =>
    order.charges.filter((c) => c.invoiced === invoiced).reduce((s, c) => s + (c.value ?? 0), 0);
  return [
    lines === 1 ? "1 line cancelled" : `all ${lines} lines cancelled`,
    charges(true) !== 0 && `${formatMoneyIn(charges(true), order)} charges billed`,
    charges(false) !== 0 && `${formatMoneyIn(charges(false), order)} charges not billed`,
  ]
    .filter(Boolean)
    .join(", ");
};

/** "10 not delivered", or that it came short when nobody counted by how much. */
const undeliveredText = (undelivered: SalesOrder["undelivered"]) => {
  const missing = undeliveredQty(undelivered);
  return missing > 0 ? `${formatNumber(missing)} not delivered` : "delivered short";
};

const UNDELIVERED_BOL: Partial<Record<DeliveryOutcome, string>> = {
  short: "was delivered short",
  refused: "was refused",
  not_delivered: "was not delivered",
};

/** What shipped and the customer didn't get, load by load, until someone deals with it. */
function UndeliveredNotice({ order }: { readonly order: SalesOrder }) {
  const loads = [...new Set(order.undelivered.map((u) => u.despatchNo))].map((despatchNo) => {
    const lines = order.undelivered.filter((u) => u.despatchNo === despatchNo);
    return {
      despatchNo,
      outcome: lines[0]!.outcome,
      shipped: lines.reduce((sum, l) => sum + l.shipped, 0),
      missing: lines.some((l) => l.missing === null) ? null : undeliveredQty(lines),
    };
  });
  if (loads.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Not all delivered"
      className="bg-warning-soft text-warning-ink flex gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <ul className="grid min-w-0 gap-1">
        {loads.map((load) => (
          <li key={load.despatchNo}>
            <DespatchLink despatchNo={load.despatchNo}>BOL {load.despatchNo}</DespatchLink>{" "}
            {UNDELIVERED_BOL[load.outcome]}:{" "}
            {load.missing === null
              ? `nobody counted how many of the ${formatNumber(load.shipped)} arrived.`
              : `${formatNumber(load.shipped - load.missing)} of ${formatNumber(load.shipped)} delivered, ${formatNumber(load.missing)} outstanding.`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function OrderDetail({ order }: { readonly order: SalesOrder }) {
  const { can, canCall } = useAccess();
  const prices = can("prices.view");
  const units = usePriceUnits();
  const { live, total, outstanding, shippedPct } = orderFigures(order.lines, prices, units);
  const chargesValue = order.charges.reduce((s, c) => s + (c.value ?? 0), 0);
  const hasJobs = order.lines.some((l) => l.worksOrderNo !== null);
  const openLines = order.lines.filter((l) => l.status === "open");
  const late = openLines.some(isLineLate);
  const nextDue = openLines
    .filter((l) => l.outstandingQty > 0)
    .map((l) => l.nextDueOn)
    .sort()[0];
  // The customer's standing instructions show on Notes with the order's own.
  const standing = useStandingInstructions(order.customerCode);
  const [editingPo, setEditingPo] = useState(false);
  const canEdit = canCall("updateSalesOrder") && order.status !== "cancelled";
  const [editingDelivery, setEditingDelivery] = useState(false);
  const address = useDeliveryAddresses(order.customerCode)?.find(
    (a) => a.id === order.deliveryAddressId,
  );

  const header = (
    <>
      <PageHeader
        eyebrow="Sales order"
        actions={
          <>
            <RecordNav list="pageSalesOrders" current={String(order.orderNo)} />
            {can("prices.view") && (
              <Button variant="outline" size="sm" asChild>
                <Link
                  to="/orders/$orderNo/acknowledgement"
                  params={{ orderNo: String(order.orderNo) }}
                >
                  <FileCheckIcon />
                  {order.ackSentAt ? "Acknowledgement" : "Order acknowledgement"}
                </Link>
              </Button>
            )}
            <PrintAllJobSheets order={order} />
            <RepeatOrderButton order={order} />
            <OrderActions order={order} />
          </>
        }
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {order.customerPo ? (
              <span className="min-w-0 tracking-tight sm:truncate">
                PO {order.customerPo}{" "}
                <span className="text-muted-foreground font-mono text-base font-normal">
                  {order.orderNo}
                </span>
              </span>
            ) : (
              <span className="font-mono tracking-tight">{order.orderNo}</span>
            )}
            {/* All shipped is not all there while a load was short, refused or came back. */}
            <OrderStatusBadge
              status={order.status}
              late={late}
              undelivered={order.undelivered.length > 0}
            />
            {order.prepayment?.due && <StatusBadge tone="warning">To be paid</StatusBadge>}
            {order.priceHold !== null && <StatusBadge tone="warning">Price hold</StatusBadge>}
            {live.some((l) => isCrossBorder(l.shipToCountry)) && <CrossBorderBadge />}
            {prices && openLines.some((l) => l.priceSource === "manual") && (
              <StatusBadge tone="neutral">Price typed</StatusBadge>
            )}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-1.5">
            <Link
              to="/customers/$code"
              params={{ code: order.customerCode }}
              className="text-foreground hover:text-brand font-medium underline-offset-4 hover:underline"
            >
              {order.customerName}
            </Link>
            <Code className="text-muted-foreground">{order.customerCode}</Code>
            {order.customerCashAccount && <CashAccountBadge />}
            <span aria-hidden>·</span>
            <span>Ordered {formatDate(order.orderDate)}</span>
            {order.currencyCode !== "CAD" && (
              <>
                <span aria-hidden>·</span>
                <Badge variant="outline" data-testid="order-currency">
                  In {order.currencyCode}
                </Badge>
              </>
            )}
          </span>
        }
      />
      <OrderPrepaymentNotice order={order} />
      <OrderPriceHoldNotice order={order} />
      {/* Once its address is known, so an order going elsewhere isn't judged by the account's. */}
      {order.status === "open" && (order.deliveryAddressId === null || address !== undefined) && (
        <TaxProblemNote customerCode={order.customerCode} address={address ?? null} on="order" />
      )}
      <UndeliveredNotice order={order} />
      <JobsLeftOpen orderNo={order.orderNo} customerName={order.customerName} />
      <OrderNextStep order={order} />
    </>
  );

  const details = (
    <>
      <LatePlanNotice lines={live} />
      <BoardAfterDueNotice lines={live} />
      <BoardOrderedNotice orderNo={order.orderNo} onlyUnpriced />
      <div className="bg-card shadow-card grid grid-cols-2 divide-y rounded-xl sm:divide-y-0 lg:grid-cols-4 lg:divide-x [&>*]:border-border/70">
        {prices ? (
          <Figure label="Order value" value={formatMoneyIn(total, order)}>
            {order.status === "cancelled" ? (
              cancelledText(order)
            ) : (
              <>
                {live.length} line{live.length === 1 ? "" : "s"}
                {chargesValue !== 0 && <> + {formatMoneyIn(chargesValue, order)} charges</>}
              </>
            )}
          </Figure>
        ) : (
          <Figure label="Ordered" value={formatInteger(total)}>
            {order.status === "cancelled"
              ? cancelledText(order)
              : `pieces on ${live.length} line${live.length === 1 ? "" : "s"}`}
          </Figure>
        )}
        <Figure
          label="Outstanding"
          value={prices ? formatMoneyIn(outstanding, order) : `${formatInteger(outstanding)} pcs`}
        >
          <div className="flex items-center gap-2">
            <ShippedBar shipped={shippedPct * 100} total={100} className="w-20" />
            <span>
              {shippedText(live, shippedPct)}
              {order.undelivered.length > 0 && (
                <span className="text-warning-ink">, {undeliveredText(order.undelivered)}</span>
              )}
            </span>
          </div>
        </Figure>
        <Figure
          label="Next due"
          value={
            nextDue ? (
              <span className={cn(late && "text-warning-ink")}>{formatDate(nextDue)}</span>
            ) : (
              "—"
            )
          }
        >
          {nextDue ? (
            <span className={cn(late && "text-warning-ink")}>{formatDue(nextDue)}</span>
          ) : order.undelivered.length > 0 ? (
            "all shipped, not all delivered"
          ) : (
            "nothing left to ship"
          )}
        </Figure>
        <Figure label="Open lines" value={`${openLines.length} of ${order.lines.length}`}>
          {order.lines.length - openLines.length > 0
            ? `${order.lines.filter((l) => l.status === "complete").length} complete, ${order.lines.filter((l) => l.status === "cancelled").length} cancelled`
            : "none closed yet"}
        </Figure>
      </div>

      <OrderPaymentsPanel order={order} />
      <BilledNotShippedPanel orderNo={order.orderNo} />
      <PriceChangeNotices order={order} />
      <UnbilledToolingNotice order={order} />
      {order.status === "open" && <OutdatedVersionNotices filter={{ orderNo: order.orderNo }} />}
      {order.status === "open" && <ToolingRepairNotices filter={{ salesOrderNo: order.orderNo }} />}

      <OrderLines
        order={order}
        prices={prices}
        jobs={hasJobs}
        progress={hasJobs && canCall("listOrderLineJobs")}
      />
      {order.amendments.length > 0 && (
        <AmendmentsPanel order={order} amendments={order.amendments} />
      )}
      <OrderKits orderNo={order.orderNo} />
      <OutworkPanel
        filter={{ orderNo: order.orderNo }}
        description="Items, or steps of their jobs, that suppliers do for this order"
        showJob
      />

      <CallOffsPanel order={order} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <RelatedPanel order={order} />
          <OrderPurchasesPanel orderNo={order.orderNo} />
        </div>
        <div className="space-y-6">
          <Panel title="Details">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-sm compact:gap-y-1 compact:text-[13px]">
              <Term label="Customer">
                <Link
                  to="/customers/$code"
                  params={{ code: order.customerCode }}
                  className="hover:text-brand block truncate underline-offset-4 hover:underline"
                >
                  {order.customerName}
                </Link>
              </Term>
              <Term label="Account">
                <Code>{order.customerCode}</Code>
              </Term>
              <Term label="Order date">{formatDate(order.orderDate)}</Term>
              {order.currencyCode !== "CAD" && (
                <Term label="Currency">
                  <span data-testid="order-rate">
                    {order.currencyCode}
                    {formatExchangeRate(order.currencyCode, order.exchangeRate) !== null && (
                      <span className="text-muted-foreground">
                        {" "}
                        at {formatExchangeRate(order.currencyCode, order.exchangeRate)}
                      </span>
                    )}
                  </span>
                </Term>
              )}
              <Term label="Customer PO">
                <span className="inline-flex items-center justify-end gap-1">
                  {order.customerPo ||
                    (order.customerPoRequired && order.status !== "cancelled" ? (
                      <StatusBadge tone="warning">Required, not given</StatusBadge>
                    ) : (
                      <Muted>None</Muted>
                    ))}
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground -my-1 size-6"
                      aria-label="Edit customer PO"
                      onClick={() => setEditingPo(true)}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                  )}
                </span>
              </Term>
              {canCall("listContacts") && (
                <Term label="Ordered by">{order.contactName || <Muted>Not recorded</Muted>}</Term>
              )}
              {order.quotes.length > 0 && (
                <Term label={order.quotes.length === 1 ? "Quote" : "Quotes"}>
                  <span className="inline-flex flex-wrap justify-end gap-x-2">
                    {order.quotes.map((q) =>
                      canCall("getQuote") ? (
                        <QuoteLink key={q.quoteNo} quoteNo={q.quoteNo}>
                          {q.reference}
                        </QuoteLink>
                      ) : (
                        <span key={q.quoteNo}>{q.reference}</span>
                      ),
                    )}
                  </span>
                </Term>
              )}
              <Term label="Acknowledgement">
                {order.ackSentAt ? (
                  <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
                    <span title={order.ackSentBy ? `By ${order.ackSentBy}` : undefined}>
                      Sent {dateTime(order.ackSentAt)}
                    </span>
                    {order.ackChangedSinceSent && order.status !== "complete" && (
                      <StatusBadge tone="warning">Changed since sent</StatusBadge>
                    )}
                  </span>
                ) : (
                  <Muted>Not sent</Muted>
                )}
              </Term>
              <Term label="Delivery">
                <span className="inline-flex items-center justify-end gap-1">
                  {order.deliveryAddressId === null ? (
                    <Muted>Account address</Muted>
                  ) : address ? (
                    addressLabel(address)
                  ) : (
                    "Address on file"
                  )}
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground -my-1 size-6"
                      aria-label="Edit order date, delivery and instructions"
                      onClick={() => setEditingDelivery(true)}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                  )}
                </span>
              </Term>
              <Term label="Entered">{formatDate(order.createdAt)}</Term>
              <Term label="Last change">{formatDate(order.updatedAt)}</Term>
            </dl>
          </Panel>
          {order.status !== "cancelled" && <StatusLinksPanel scope={{ orderNo: order.orderNo }} />}
          <ChargesPanel order={order} />
          <DepositsPanel order={order} />
          <KeepOpen when={canEdit} open={editingPo}>
            <EditPoDialog order={order} open={editingPo} onOpenChange={setEditingPo} />
          </KeepOpen>
          <KeepOpen when={canEdit} open={editingDelivery}>
            <EditOrderDialog
              order={order}
              open={editingDelivery}
              onOpenChange={setEditingDelivery}
            />
          </KeepOpen>
        </div>
      </div>
    </>
  );

  return (
    <Page>
      <OrderLineJobsProvider orderNo={order.orderNo}>
        {header}
        <RecordTabs
          kind="salesOrder"
          recordKey={order.orderNo}
          tabs={[{ value: "details", label: "Details", content: details }]}
          notes={{
            count: [order.specialInstructions, standing].filter((n) => n.trim() !== "").length,
            content: (
              <Panel title="Special instructions" description="For this order only">
                <div className="grid gap-3">
                  {order.specialInstructions ? (
                    <p className="text-sm leading-relaxed whitespace-pre-line">
                      {order.specialInstructions}
                    </p>
                  ) : (
                    <p className="text-muted-foreground text-sm">None for this order.</p>
                  )}
                  <CustomerStandingInstructions code={order.customerCode} />
                </div>
              </Panel>
            ),
          }}
        />
      </OrderLineJobsProvider>
    </Page>
  );
}

function Figure({
  label,
  value,
  children,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="min-w-0 px-5 py-4 compact:flex compact:flex-wrap compact:items-baseline compact:gap-x-2 compact:px-3 compact:py-1.5">
      <div className="text-muted-foreground text-[13px] font-medium compact:basis-full compact:text-xs">
        {label}
      </div>
      <div className="mt-1.5 text-xl font-semibold tracking-[-0.02em] tabular compact:mt-0 compact:text-base">
        {value}
      </div>
      <div className="text-muted-foreground mt-1 truncate text-xs compact:mt-0">{children}</div>
    </div>
  );
}

function Term({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </>
  );
}

function Muted({ children }: { readonly children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

/* ------------------------------------------------------------------------------------------ */
/* Lines                                                                                      */
/* ------------------------------------------------------------------------------------------ */

/** The order line flags that are set, as staff read them. */
const lineFlags = (line: SalesOrderLine) => [
  ...(line.rush ? ["Rush"] : []),
  ...lineInstructions(line),
];

const lineHelper = createDataTableColumns<SalesOrderLine>();

function UnitLabel({ code }: { readonly code: string }) {
  return usePriceUnits().label(code);
}

const dash = <span className="text-muted-foreground/50">—</span>;

/**
 * The delivery trip a line is planned on and its day, linked to the trips board for those who
 * may open it. A trip that has left reads "Out on".
 */
function LineTrip({ trip }: { readonly trip: OrderLineTrip }) {
  const mayOpen = useAccess().canCall("getTripBoard");
  return (
    <span data-whole="">
      <span className="text-muted-foreground">
        {trip.status === "planned" ? "Planned on" : "Out on"}
      </span>{" "}
      {mayOpen ? (
        <TripLink tripNo={trip.tripNo} tripDate={trip.tripDate} />
      ) : (
        tripLabel(trip.tripNo)
      )}
      , {formatDate(trip.tripDate)}
    </span>
  );
}

/** The next call-off is due on another day than the line itself. */
const calledOff = (line: SalesOrderLine) =>
  line.status === "open" && line.outstandingQty > 0 && line.nextDueOn !== line.dueOn;

/** A date with how far off it is beside it, in amber once it has passed. */
function DateDue({ on, late }: { readonly on: string; readonly late: boolean }) {
  return (
    <span className={cn(cellWithNote, "tabular")}>
      <span data-whole="" className={cn(late && "text-warning-ink font-medium")}>
        {formatDate(on)}
      </span>
      <span className={cn("text-xs", late ? "text-warning-ink" : "text-muted-foreground")}>
        {formatDue(on)}
      </span>
    </span>
  );
}

/** What shipped and the customer didn't get, for the line's status. */
const UndeliveredContext = createContext<SalesOrder["undelivered"]>([]);

/** A line's status; one all shipped says when some of it was not delivered. */
function LineStatus({ line }: { readonly line: SalesOrderLine }) {
  const undelivered = useContext(UndeliveredContext).filter((u) => u.salesOrderLineId === line.id);
  if (undelivered.length === 0) {
    return (
      <OrderStatusBadge
        status={line.status}
        late={isLineLate(line)}
        closedShort={isClosedShort(line)}
      />
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1">
      {line.status === "open" && <OrderStatusBadge status="open" late={isLineLate(line)} />}
      <StatusBadge tone="warning">
        {undeliveredQty(undelivered) > 0 ? undeliveredText(undelivered) : "Short"}
      </StatusBadge>
    </span>
  );
}

const lineColumns = lineHelper.columns([
  lineHelper.accessor("lineNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="#" />,
    cell: (info) => <span className="text-muted-foreground tabular">{info.getValue()}</span>,
    meta: { label: "Line" },
  }),
  lineHelper.accessor("partNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Part" />,
    cell: (info) => {
      const line = info.row.original;
      return (
        <span className="inline-flex items-center gap-2">
          {line.specNo !== null ? (
            <SpecLink specNo={line.specNo} versionNo={line.versionNo}>
              {line.partNo}
            </SpecLink>
          ) : (
            <Code>{line.partNo}</Code>
          )}
          <ItemFlags ids={line.flagIds} />
        </span>
      );
    },
    meta: { label: "Part" },
  }),
  lineHelper.accessor("description", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Description" />,
    cell: (info) => (
      <OneLine fill className={info.getValue() ? undefined : "text-muted-foreground"}>
        {info.getValue() || "No description"}
      </OneLine>
    ),
    meta: { label: "Description", cellClassName: fillColumn },
  }),
  lineHelper.accessor("customerRef", {
    id: "customerRef",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer ref" />,
    cell: (info) => <OneLine className="max-w-40">{info.getValue()}</OneLine>,
    meta: { label: "Customer ref", priority: 2 },
  }),
  lineHelper.accessor((line) => orderTypeLabel[line.orderType], {
    id: "orderType",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
    cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
    meta: { label: "Type", priority: 3 },
  }),
  lineHelper.accessor((line) => lineFlags(line).join(" · "), {
    id: "lineFlags",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Line flags" />,
    cell: (info) => (info.getValue() ? <span data-whole="">{info.getValue()}</span> : dash),
    meta: { label: "Line flags", priority: 1 },
  }),
  lineHelper.accessor("worksOrderNo", {
    id: "worksOrderNo",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job" />,
    cell: (info) => {
      const woNo = info.getValue();
      return woNo === null ? dash : <JobLink woNo={woNo} />;
    },
    meta: { label: "Job" },
  }),
  lineHelper.display({
    id: "production",
    header: () => "Production",
    cell: (info) => <LineJobCell lineId={info.row.original.id} fact="production" />,
    meta: { label: "Production", priority: 1 },
  }),
  lineHelper.display({
    id: "made",
    header: () => "Made",
    cell: (info) => <LineJobCell lineId={info.row.original.id} fact="made" />,
    meta: { label: "Made", align: "right", priority: 2 },
  }),
  lineHelper.display({
    id: "toStock",
    header: () => "To stock",
    cell: (info) => <LineJobCell lineId={info.row.original.id} fact="toStock" />,
    meta: { label: "To stock", align: "right", priority: 3 },
  }),
  lineHelper.display({
    id: "jobSheet",
    header: () => "Job sheet",
    cell: (info) => <LineJobCell lineId={info.row.original.id} fact="jobSheet" />,
    meta: { label: "Job sheet", priority: 2 },
  }),
  lineHelper.display({
    id: "board",
    header: () => "Board",
    cell: (info) => <LineJobCell lineId={info.row.original.id} fact="board" />,
    meta: { label: "Board", priority: 2 },
  }),
  lineHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ordered" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { priority: 2, label: "Ordered", align: "right" },
  }),
  lineHelper.accessor("despatchedQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Shipped" />,
    cell: (info) => {
      const line = info.row.original;
      return (
        <div className="ml-auto flex w-24 flex-col items-end gap-1 compact:w-16 compact:flex-row-reverse compact:items-center compact:gap-2">
          <span className={cn(info.getValue() === 0 && "text-muted-foreground")}>
            {formatInteger(info.getValue())}
          </span>
          <ShippedBar shipped={line.despatchedQty} total={line.quantity} />
        </div>
      );
    },
    meta: { label: "Shipped", align: "right" },
  }),
  lineHelper.accessor("billedAheadQty", {
    id: "billedAheadQty",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Invoiced ahead" />,
    cell: (info) =>
      info.getValue() > 0 ? (
        <span title="Billed on a manual invoice ahead of shipping: the shipment won't bill it again">
          {formatInteger(info.getValue())}
        </span>
      ) : (
        dash
      ),
    meta: { label: "Invoiced ahead", align: "right" },
  }),
  lineHelper.accessor("outstandingQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="To ship" />,
    cell: (info) =>
      info.getValue() > 0 && info.row.original.status === "open" ? (
        <span className="font-medium">{formatInteger(info.getValue())}</span>
      ) : (
        dash
      ),
    meta: { label: "To ship", align: "right" },
  }),
  lineHelper.accessor("price", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Price" />,
    cell: (info) => (
      <span className={cn(cellWithNote, "items-end compact:justify-end")}>
        <span>
          {info.getValue() === null ? "" : "$"}
          <LinePrice
            price={info.getValue()}
            unitCode={info.row.original.priceUnitCode}
            currency={info.row.original}
          />{" "}
          <span className="text-muted-foreground text-xs">
            <UnitLabel code={info.row.original.priceUnitCode} />
          </span>
        </span>
        <LinePriceNotes line={info.row.original} />
      </span>
    ),
    meta: { label: "Price", align: "right" },
  }),
  lineHelper.accessor("lineValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => (
      <span
        className={cn(
          "font-medium",
          info.row.original.status === "cancelled" && "text-muted-foreground line-through",
        )}
      >
        {formatMoneyIn(info.getValue(), info.row.original)}
      </span>
    ),
    meta: { priority: 1, label: "Value", align: "right" },
  }),
  lineHelper.accessor("dueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    cell: (info) => {
      const line = info.row.original;
      return line.status === "open" && line.outstandingQty > 0 && !calledOff(line) ? (
        <DateDue on={line.dueOn} late={isLineLate(line)} />
      ) : (
        <span className="tabular">{formatDate(info.getValue())}</span>
      );
    },
    meta: { label: "Due" },
  }),
  // What a line due later than promised was promised for, why, and whether the customer knows.
  lineHelper.accessor((line) => line.dateMove?.promisedOn ?? "", {
    id: "promised",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Promised" />,
    cell: (info) => {
      const move = info.row.original.dateMove;
      return move ? <PromisedDate move={move} /> : dash;
    },
    meta: { label: "Promised", priority: 1 },
  }),
  lineHelper.accessor((line) => line.dateMove?.customerToldOn ?? "", {
    id: "customerTold",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer told" />,
    cell: (info) => {
      const move = info.row.original.dateMove;
      return move ? <CustomerTold move={move} short /> : dash;
    },
    meta: { label: "Customer told" },
  }),
  lineHelper.accessor((line) => (calledOff(line) ? line.nextDueOn : ""), {
    id: "nextDueOn",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next delivery" />,
    cell: (info) =>
      info.getValue() ? (
        <DateDue on={info.getValue()} late={isLineLate(info.row.original)} />
      ) : (
        dash
      ),
    meta: { label: "Next delivery" },
  }),
  lineHelper.accessor((line) => (line.shipTo === null ? "" : shipToLabel(line.shipTo)), {
    id: "shipTo",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ships to" />,
    cell: (info) =>
      info.getValue() ? (
        <OneLine className="max-w-48">{info.getValue()}</OneLine>
      ) : (
        <span className="text-muted-foreground">With the order</span>
      ),
    meta: { label: "Ships to" },
  }),
  lineHelper.accessor((line) => line.plannedTrip?.tripDate ?? "", {
    id: "plannedTrip",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Trip" />,
    cell: (info) => {
      const trip = info.row.original.plannedTrip;
      return trip === null ? dash : <LineTrip trip={trip} />;
    },
    meta: { label: "Trip", priority: 1 },
  }),
  lineHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => <LineStatus line={info.row.original} />,
    meta: { label: "Status" },
  }),
  lineHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: (info) => <LineActions line={info.row.original} />,
    meta: { label: "Actions", align: "right", cellClassName: "w-10" },
  }),
]);

/**
 * Which line's actions menu is open. Clicking anywhere on a line opens its menu, so the
 * actions at the far end of the wide table are a click away from wherever the user is looking.
 */
const LineMenuContext = createContext<{
  readonly openId: number | null;
  readonly setOpenId: (id: number | null) => void;
  /** Lines whose new item's price awaits approval: only an approver may change their price. */
  readonly priceAwaited: ReadonlySet<number>;
  /** Where the order goes, for a line put back to following it. */
  readonly orderAddressId: number | null;
}>({ openId: null, setOpenId: () => {}, priceAwaited: new Set(), orderAddressId: null });

/** Each kit line's components and their progress (nothing when the order has no kits). */
function OrderKits({ orderNo }: { readonly orderNo: number }) {
  const result = useAtomValue(orderKitsQuery(orderNo));
  if (!AsyncResult.isSuccess(result)) return null;
  return (
    <>
      {result.value.map((kit) => (
        <KitProgressPanel key={kit.woNo} kit={kit} title={`Kit on line ${kit.lineNo}`} />
      ))}
    </>
  );
}

/** The order's lines and, under them, the lines being added: "Add line" opens those in place. */
function OrderLines({
  order,
  ...shown
}: {
  readonly order: SalesOrder;
  readonly prices: boolean;
  readonly jobs: boolean;
  readonly progress: boolean;
}) {
  const canAdd = useAccess().canCall("addSalesOrderLines") && order.status === "open";
  const { add } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [adding, setAdding] = useState(canAdd && add === true);
  // Asked for once: reloading the page, or coming back to it, doesn't open them again.
  useEffect(() => {
    if (!add) return;
    void navigate({
      search: ({ add: _, ...rest }) => rest,
      replace: true,
      resetScroll: false,
    });
  }, [add, navigate]);
  return (
    <div className="grid min-w-0 gap-2">
      <LinesPanel
        lines={order.lines}
        orderAddressId={order.deliveryAddressId}
        priceChanges={order.priceChanges}
        undelivered={order.undelivered}
        onAddLine={canAdd && !adding ? () => setAdding(true) : undefined}
        {...shown}
      />
      {adding && <AddLines order={order} onClose={() => setAdding(false)} />}
    </div>
  );
}

function LinesPanel({
  lines,
  orderAddressId,
  priceChanges,
  undelivered,
  prices,
  jobs,
  progress,
  onAddLine,
}: {
  readonly lines: ReadonlyArray<SalesOrderLine>;
  /** Where the order goes; null for the account's own address. */
  readonly orderAddressId: number | null;
  readonly priceChanges: SalesOrder["priceChanges"];
  /** What of the order's loads was not delivered. */
  readonly undelivered: SalesOrder["undelivered"];
  /** The user sees selling prices; without, the price and value columns are hidden. */
  readonly prices: boolean;
  /** A line has a job: shows the Job column. */
  readonly jobs: boolean;
  /** The user may follow the lines' jobs: shows the Production column. */
  readonly progress: boolean;
  /** Opens a line to add; none for an order that can't take one, or while it is open. */
  readonly onAddLine: (() => void) | undefined;
}) {
  const byLine = useOrderLineJobs();
  // A column with nothing in it on any of the lines only takes room from the others.
  const columns = useMemo(() => {
    const made = [...byLine.values()].flat();
    const shown: Readonly<Record<string, boolean>> = {
      customerRef: lines.some((l) => l.customerRef !== ""),
      lineFlags: lines.some((l) => lineFlags(l).length > 0),
      worksOrderNo: jobs,
      production: progress,
      made: progress,
      toStock: progress && made.some(showsToStock),
      jobSheet: progress,
      board: progress && made.some(showsBoard),
      billedAheadQty: lines.some((l) => l.billedAheadQty > 0),
      shipTo: lines.some((l) => l.shipTo !== null),
      nextDueOn: lines.some(calledOff),
      promised: lines.some((l) => l.dateMove),
      customerTold: lines.some((l) => l.dateMove),
      plannedTrip: lines.some((l) => l.plannedTrip !== null),
    };
    // By `id`, which a column that can be left out names itself.
    return lineColumns.filter((column) => shown[column.id ?? ""] ?? true);
  }, [lines, jobs, progress, byLine]);
  const table = useDataTable({
    data: lines,
    columns,
    pageSize: 200,
    getRowId: (l) => String(l.id),
    initialState: { columnVisibility: { price: prices, lineValue: prices } },
  });
  const [openId, setOpenId] = useState<number | null>(null);
  const priceAwaited = useMemo(() => new Set(priceChanges.map((c) => c.lineId)), [priceChanges]);
  return (
    <Panel
      title="Lines"
      description={`${lines.length} line${lines.length === 1 ? "" : "s"} on this order`}
    >
      <UndeliveredContext.Provider value={undelivered}>
        <LineMenuContext.Provider value={{ openId, setOpenId, priceAwaited, orderAddressId }}>
          <DataTable
            table={table}
            onRowClick={(row) => setOpenId(row.original.id)}
            subRows={(line) => componentJobRows(byLine.get(line.id) ?? [])}
            // A kit's component jobs always show: its row isn't one the user opened.
            rowProps={() => ({ className: "bg-transparent font-normal hover:bg-muted/50" })}
            emptyState={<EmptyMessage icon={FileTextIcon} title="This order has no lines" />}
          />
        </LineMenuContext.Provider>
      </UndeliveredContext.Provider>
      {onAddLine && (
        <div className="flex justify-end pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onAddLine}>
            <PlusIcon />
            Add line
          </Button>
        </div>
      )}
    </Panel>
  );
}

function LineActions({ line }: { readonly line: SalesOrderLine }) {
  const [confirming, setConfirming] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const canCancel = line.status === "open" && line.despatchedQty === 0;
  const { canCall } = useAccess();
  const mayRollBack = canCall("rollBackOrderLinePrices");
  const mayCancel = canCall("cancelOrderLine");
  const [closingShort, setClosingShort] = useState(false);
  const canCloseShort =
    canCall("closeOrderLineShort") && line.status === "open" && line.despatchedQty > 0;
  const canRollBack =
    mayRollBack &&
    line.status === "open" &&
    line.priceIncreaseId !== null &&
    line.preIncreasePrice !== null;
  const [amending, setAmending] = useState(false);
  const canAmend = line.status === "open" && canCall("amendOrderLine");
  const [describing, setDescribing] = useState(false);
  const mayDescribe = canCall("updateOrderLine");
  const [changingItem, setChangingItem] = useState(false);
  const mayChangeItem = canCall("changeOrderLineItem") && line.specNo !== null;
  const canChangeItem = mayChangeItem && line.status === "open" && line.despatchedQty === 0;
  const [buying, setBuying] = useState(false);
  const canBuy = canCall("raiseLineOrder") && line.status === "open" && line.outstandingQty > 0;
  const jobs = useLineJobs(line.id);
  const [viewingSheet, setViewingSheet] = useState<number | null>(null);
  const mayOpenJob = canCall("getWorksOrder");
  const mayPrintSheet = canCall("markJobSheetPrinted");
  const menu = useContext(LineMenuContext);
  const empty =
    line.specNo === null &&
    jobs.length === 0 &&
    !canCall("amendOrderLine") &&
    !mayDescribe &&
    !mayChangeItem &&
    !canBuy &&
    !canRollBack &&
    !mayCancel;
  if (empty) return null;
  return (
    <>
      <DropdownMenu
        open={menu.openId === line.id}
        onOpenChange={(open) => menu.setOpenId(open ? line.id : null)}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground size-7 compact:size-6"
            aria-label={`Actions for line ${line.lineNo}`}
          >
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {line.specNo !== null && (
            <DropdownMenuItem asChild>
              <Link to="/specs/$specNo" params={{ specNo: String(line.specNo) }}>
                <FileTextIcon />
                Open item {line.specNo}
              </Link>
            </DropdownMenuItem>
          )}
          {jobs.map((job) => (
            <DropdownMenuGroupForJob key={job.woNo} label={jobs.length > 1 ? jobLabel(job) : null}>
              {mayOpenJob && (
                <DropdownMenuItem asChild>
                  <Link to="/production/$woNo" params={{ woNo: String(job.woNo) }}>
                    <FactoryIcon />
                    Open job {job.woNo}
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setViewingSheet(job.woNo)}>
                <ClipboardListIcon />
                View job sheet
              </DropdownMenuItem>
              {mayPrintSheet && job.status !== "cancelled" && (
                <DropdownMenuItem asChild>
                  <Link to="/production/$woNo/print" params={{ woNo: String(job.woNo) }}>
                    <PrinterIcon />
                    {job.jobSheetPrintedAt === null ? "Print job sheet" : "Reprint job sheet"}
                  </Link>
                </DropdownMenuItem>
              )}
            </DropdownMenuGroupForJob>
          ))}
          {jobs.length > 0 &&
            (canCall("amendOrderLine") ||
              mayDescribe ||
              mayChangeItem ||
              canBuy ||
              canRollBack ||
              mayCancel) && <DropdownMenuSeparator />}
          {canCall("amendOrderLine") && (
            <DropdownMenuItem disabled={!canAmend} onSelect={() => setAmending(true)}>
              <PencilIcon />
              Amend quantity, date or price…
            </DropdownMenuItem>
          )}
          {mayDescribe && (
            <DropdownMenuItem
              disabled={line.status !== "open"}
              onSelect={() => setDescribing(true)}
            >
              <FileTextIcon />
              Edit PO, ship-to or description…
            </DropdownMenuItem>
          )}
          {mayChangeItem && (
            <DropdownMenuItem disabled={!canChangeItem} onSelect={() => setChangingItem(true)}>
              <ReplaceIcon />
              {canChangeItem || line.status !== "open"
                ? "Change item or version…"
                : "Part shipped: can't change item"}
            </DropdownMenuItem>
          )}
          {canBuy && (
            <DropdownMenuItem onSelect={() => setBuying(true)}>
              <TruckIcon />
              Buy from a supplier…
            </DropdownMenuItem>
          )}
          {canRollBack && (
            <DropdownMenuItem onSelect={() => setRollingBack(true)}>
              <Undo2Icon />
              Roll back price increase…
            </DropdownMenuItem>
          )}
          {canCloseShort && (
            <DropdownMenuItem onSelect={() => setClosingShort(true)}>
              <PackageCheckIcon />
              Close the rest short…
            </DropdownMenuItem>
          )}
          {mayCancel && !canCloseShort && (
            <DropdownMenuItem
              variant="destructive"
              disabled={!canCancel}
              onSelect={() => setConfirming(true)}
            >
              <XCircleIcon />
              {canCancel
                ? "Cancel line…"
                : line.status !== "open"
                  ? `Line is ${line.status}`
                  : "Part shipped: can't cancel"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <KeepOpen when={mayCancel && canCancel} open={confirming}>
        <CancelLineDialog line={line} open={confirming} onOpenChange={setConfirming} />
      </KeepOpen>
      <KeepOpen when={canCloseShort} open={closingShort}>
        <CloseLineShortDialog line={line} open={closingShort} onOpenChange={setClosingShort} />
      </KeepOpen>
      {canBuy && (
        <RaiseOutworkDialog
          target={
            buying
              ? {
                  kind: "line",
                  salesOrderLineId: line.id,
                  orderNo: line.orderNo,
                  lineNo: line.lineNo,
                  quantity: line.outstandingQty,
                  itemText: line.description || line.partNo,
                  hasJob: line.worksOrderNo !== null,
                }
              : null
          }
          onClose={() => setBuying(false)}
        />
      )}
      <KeepOpen when={canAmend} open={amending}>
        <AmendLineDialog
          line={line}
          priceAwaited={menu.priceAwaited.has(line.id)}
          open={amending}
          onOpenChange={setAmending}
        />
      </KeepOpen>
      <KeepOpen when={canChangeItem} open={changingItem}>
        <ChangeItemDialog line={line} open={changingItem} onOpenChange={setChangingItem} />
      </KeepOpen>
      <KeepOpen when={mayDescribe && line.status === "open"} open={describing}>
        <LineDetailsDialog
          line={line}
          orderAddressId={menu.orderAddressId}
          open={describing}
          onOpenChange={setDescribing}
        />
      </KeepOpen>
      <KeepOpen when={canRollBack} open={rollingBack}>
        <RollBackDialog lines={[line]} open={rollingBack} onOpenChange={setRollingBack} />
      </KeepOpen>
      {jobs.length > 0 && (
        <OrderJobSheetPanel
          orderNo={line.orderNo}
          woNo={viewingSheet}
          onOpenChange={(open) => !open && setViewingSheet(null)}
        />
      )}
    </>
  );
}

/** A job's items in a line's menu, under the job's number when the line has several. */
function DropdownMenuGroupForJob({
  label,
  children,
}: {
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  return (
    <>
      {label !== null && (
        <DropdownMenuLabel className="text-muted-foreground text-xs">{label}</DropdownMenuLabel>
      )}
      {children}
    </>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Line history                                                                               */
/* ------------------------------------------------------------------------------------------ */

const priceOptionLabel = { keep: "price kept", reprice: "re-priced", set: "new price" } as const;

/** Every quantity, due date and price change to the lines, newest first. */
function AmendmentsPanel({
  amendments,
  order,
}: {
  readonly order: SalesOrder;
  readonly amendments: ReadonlyArray<SalesOrderLineAmendment>;
}) {
  return (
    <Panel title="Line changes" description="Quantity, due date and price amendments, newest first">
      <ul className="divide-border/70 -my-2 divide-y" aria-label="Line changes">
        {amendments.map((a) => (
          <AmendmentRow key={a.id} amendment={a} order={order} />
        ))}
      </ul>
    </Panel>
  );
}

function AmendmentRow({
  amendment: a,
  order,
}: {
  readonly amendment: SalesOrderLineAmendment;
  readonly order: SalesOrder;
}) {
  const { unitPrice } = usePriceUnits();
  const changes: Array<string> = [];
  // Only its note says what such a change was: the item, or the line closed short.
  const noted =
    a.note !== "" &&
    a.priceOption === "keep" &&
    a.oldQuantity === a.newQuantity &&
    a.oldDueOn === a.newDueOn &&
    a.oldPrice === a.newPrice;
  if (a.oldQuantity !== a.newQuantity) {
    changes.push(`Qty ${formatInteger(a.oldQuantity)} → ${formatInteger(a.newQuantity)}`);
  }
  if (a.oldDueOn !== a.newDueOn) {
    changes.push(`Due ${formatDate(a.oldDueOn)} → ${formatDate(a.newDueOn)}`);
  }
  // Without `prices.view` the server sends no prices: say only what happened to the price.
  if (noted) {
    changes.push(a.note);
  } else if (a.oldPrice === null || a.newPrice === null) {
    changes.push(
      a.priceOption === "keep" ? "Price kept" : `Price ${priceOptionLabel[a.priceOption]}`,
    );
  } else {
    changes.push(
      a.oldPrice !== a.newPrice
        ? `Price ${unitPrice(a.oldPrice, a.priceUnitCode, order)} → ${unitPrice(a.newPrice, a.priceUnitCode, order)} (${priceOptionLabel[a.priceOption]})`
        : `Price kept at ${unitPrice(a.newPrice, a.priceUnitCode, order)}`,
    );
  }
  const job: Array<string> = [];
  if (a.jobQuantityFrom !== null && a.jobQuantityTo !== null) {
    job.push(`qty ${formatInteger(a.jobQuantityFrom)} → ${formatInteger(a.jobQuantityTo)}`);
  }
  if (a.jobDueFrom !== null && a.jobDueTo !== null) {
    job.push(`due ${formatDate(a.jobDueFrom)} → ${formatDate(a.jobDueTo)}`);
  }
  const details: Array<string> = [];
  if (a.worksOrderNo !== null && !noted) {
    details.push(
      job.length > 0
        ? `Job ${a.worksOrderNo} ${job.join(", ")}`
        : `Job ${a.worksOrderNo} left as it was`,
    );
  }
  if (a.oldCostPrice !== null && a.newCostPrice !== null && a.oldCostPrice !== a.newCostPrice) {
    details.push(`Cost $${formatEach(a.oldCostPrice)} → $${formatEach(a.newCostPrice)}`);
  }
  details.push(`${dateTime(a.amendedAt)}${a.amendedBy ? ` by ${a.amendedBy}` : ""}`);
  return (
    <li className="flex gap-4 py-2.5 text-sm compact:py-1">
      <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
        <HistoryIcon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div>
          <span className="font-medium">Line {a.lineNo}</span>
          <span className="text-muted-foreground"> · </span>
          {changes.join(" · ")}
        </div>
        <div className="text-muted-foreground mt-0.5 text-xs">{details.join(" · ")}</div>
        {a.kitChanges.length > 0 && (
          <ul
            className="text-muted-foreground mt-1 grid gap-0.5 text-xs"
            aria-label="Kit components"
          >
            {a.kitChanges.map((c) => (
              <li key={`${c.kind}/${c.partNo}/${c.worksOrderNo}`}>{kitChangeText(c)}</li>
            ))}
          </ul>
        )}
        {a.note && !noted && (
          <div className="text-muted-foreground mt-0.5 text-xs italic">{a.note}</div>
        )}
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Charges                                                                                    */
/* ------------------------------------------------------------------------------------------ */

function ChargesPanel({ order }: { readonly order: SalesOrder }) {
  const { can, canCall } = useAccess();
  // Charge values are selling prices: editing them needs `prices.view` as well.
  // Charges bill with despatches: with no line left to despatch only waiting ones can go.
  const mayEdit =
    canCall("setOrderCharges") &&
    can("prices.view") &&
    order.status !== "cancelled" &&
    (chargesBillable(order) || order.charges.some((c) => !c.invoiced));
  const pallets = palletLines(order.lines.filter((l) => l.status !== "cancelled"));
  const mayEditPallets =
    canCall("updateOrderLine") &&
    can("prices.view") &&
    can("prices.edit") &&
    order.status === "open" &&
    palletPriceLines(order).length > 0;
  const [editing, setEditing] = useState(false);
  const [editingPallets, setEditingPallets] = useState(false);
  return (
    <Panel
      title="Charges"
      description="Tooling, pallets and other extras billed beside the goods"
      action={
        (mayEdit || mayEditPallets) && (
          <div className="flex flex-wrap justify-end gap-1">
            {mayEditPallets && (
              <Button size="sm" variant="ghost" onClick={() => setEditingPallets(true)}>
                <PencilIcon />
                Edit pallet price
              </Button>
            )}
            {mayEdit && (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit charges
              </Button>
            )}
          </div>
        )
      }
    >
      <KeepOpen when={mayEditPallets} open={editingPallets}>
        <OrderPalletPricesDialog
          order={order}
          open={editingPallets}
          onOpenChange={setEditingPallets}
        />
      </KeepOpen>
      <KeepOpen when={mayEdit} open={editing}>
        <EditChargesDialog order={order} open={editing} onOpenChange={setEditing} />
      </KeepOpen>
      {order.charges.length === 0 && pallets.length === 0 ? (
        <p className="text-muted-foreground text-sm">No extra charges.</p>
      ) : (
        <ul className="divide-border/70 -my-2 divide-y">
          {pallets.map(({ line, estimate }) => (
            <li
              key={`pallets-${line.id}`}
              className="flex items-center gap-3 py-2.5 text-sm compact:py-1"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate">
                  Pallets, line {line.lineNo}
                  {estimate.total !== null && " (estimate)"}
                </div>
                <div className="text-muted-foreground mt-0.5 text-xs">
                  {estimate.pallets === null
                    ? "No quantity per pallet on the item. "
                    : `${palletSumText(estimate.pallets, estimate.price, order)}. `}
                  Each invoice bills the pallets shipped.
                </div>
              </div>
              <span className="font-medium tabular">
                {estimate.total === null
                  ? palletPriceText(estimate.price, order)
                  : formatMoneyIn(estimate.total, order)}
              </span>
            </li>
          ))}
          {order.charges.map((charge) => (
            <li key={charge.id} className="flex items-center gap-3 py-2.5 text-sm compact:py-1">
              <div className="min-w-0 flex-1">
                <div className="truncate">{charge.description}</div>
                <div className="text-muted-foreground mt-0.5 flex gap-2 text-xs">
                  <span>{charge.recurring ? "Every shipment" : "Once"}</span>
                  {charge.chargeType !== null && (
                    <>
                      <span aria-hidden>·</span>
                      <span>{charge.chargeType}</span>
                    </>
                  )}
                  {charge.invoiced && (
                    <>
                      <span aria-hidden>·</span>
                      <span className="text-success-ink">Invoiced</span>
                    </>
                  )}
                </div>
              </div>
              {charge.value !== null && (
                <span className="font-medium tabular">{formatMoneyIn(charge.value, order)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Despatches and invoices                                                                    */
/* ------------------------------------------------------------------------------------------ */

const invoiceTone: Record<InvoiceStatus, Tone> = {
  pending: "warning",
  issued: "info",
  posted: "success",
  void: "neutral",
};
const invoiceLabel: Record<InvoiceStatus, string> = {
  pending: "To issue",
  issued: "Issued",
  posted: "Posted",
  void: "Void",
};

/** Despatches and invoices of the order, for staff who may see them. */
function RelatedPanel({ order }: { readonly order: SalesOrder }) {
  const { canCall } = useAccess();
  if (!canCall("listDespatches")) return null;
  return <Related order={order} invoices={canCall("listInvoices")} />;
}

function Related({ order, invoices }: { readonly order: SalesOrder; readonly invoices: boolean }) {
  const despatches = useAtomValue(orderDespatchesQuery(order.orderNo));

  return (
    <>
      <Panel
        title="Shipments"
        description="BOLs that shipped a line of this order"
        action={
          <Button variant="ghost" size="sm" className="h-7 text-xs" asChild>
            <Link to="/despatches" search={{ order: order.orderNo }}>
              All shipments
            </Link>
          </Button>
        }
      >
        {AsyncResult.builder(despatches)
          .onInitial(() => <ListSkeleton />)
          .onFailure(() => (
            <p className="text-muted-foreground text-sm">Couldn't load shipments.</p>
          ))
          .onSuccess((rows) =>
            rows.length === 0 ? (
              <EmptyRow icon={TruckIcon}>Nothing has shipped on this order yet.</EmptyRow>
            ) : (
              <PlainTable
                rows={rows}
                columns={shipmentColumns(rows, invoices, order)}
                rowKey={(d) => d.despatchNo}
              />
            ),
          )
          .render()}
      </Panel>
      <OrderReturnsPanel orderNo={order.orderNo} />
      <ComplaintsSection
        filter={{ orderNo: order.orderNo }}
        about={{
          customerCode: order.customerCode,
          customerName: order.customerName,
          orderNo: order.orderNo,
        }}
        always
      />
      {invoices && <InvoicesPanel order={order} />}
    </>
  );
}

/**
 * Purchase orders bought for this order: board for its jobs, bought-in items for its lines and
 * sundry POs that name it, each linked to its PO. Nothing when there are none, or for staff who
 * can't see purchasing.
 */
function OrderPurchasesPanel({ orderNo }: { readonly orderNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listPurchaseOrderLines"), () => orderPurchaseLinesAtom(orderNo)),
  );
  const lines = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  if (lines.length === 0) return null;
  return (
    <Panel
      title="Purchase orders"
      description="Board, bought-in items and sundries ordered from suppliers for this order"
    >
      <div data-testid="order-purchase-lines">
        <PlainTable rows={lines} columns={purchaseColumns(lines)} rowKey={(l) => l.id} />
      </div>
    </Panel>
  );
}

const purchaseColumns = (
  lines: ReadonlyArray<PurchaseOrderBookLine>,
): ReadonlyArray<Column<PurchaseOrderBookLine>> => [
  {
    header: "PO",
    cell: (l) => <PurchaseOrderLink poNo={l.poNo}>PO {l.poNo}</PurchaseOrderLink>,
    sort: (l) => l.poNo,
  },
  { header: "PO line", cell: (l) => l.lineNo, numeric: true, priority: 3 },
  {
    header: "Supplier",
    cell: (l) => <OneLine>{l.supplierName}</OneLine>,
    sort: (l) => l.supplierName,
    priority: 2,
  },
  {
    header: "Description",
    cell: (l) => <OneLine fill>{purchaseLineText(l)}</OneLine>,
    sort: purchaseLineText,
    className: fillColumn,
  },
  {
    header: "Quantity",
    cell: (l) => formatNumber(l.quantity),
    sort: (l) => l.quantity,
    numeric: true,
  },
  ...(lines.some((l) => l.linkedOrderLineNo !== null)
    ? [
        {
          header: "For line",
          cell: (l: PurchaseOrderBookLine) => l.linkedOrderLineNo ?? dash,
          sort: (l: PurchaseOrderBookLine) => l.linkedOrderLineNo,
          numeric: true,
          priority: 3 as const,
        },
      ]
    : []),
  ...(lines.some((l) => l.worksOrderNo !== null)
    ? [
        {
          header: "Job",
          cell: (l: PurchaseOrderBookLine) =>
            l.worksOrderNo === null ? dash : <JobLink woNo={l.worksOrderNo} />,
          sort: (l: PurchaseOrderBookLine) => l.worksOrderNo,
          priority: 1 as const,
        },
      ]
    : []),
  { header: "Due", cell: (l) => (l.dueOn ? formatDate(l.dueOn) : dash), sort: (l) => l.dueOn },
  // The date the supplier last gave, when it is not the one ordered for.
  ...(lines.some((l) => l.outstandingQty > 0 && l.etaOn !== l.dueOn)
    ? [
        {
          header: "Expected",
          cell: (l: PurchaseOrderBookLine) =>
            l.outstandingQty <= 0 || l.etaOn === null ? (
              dash
            ) : (
              <span
                className={cn(
                  l.dueOn !== null && l.etaOn > l.dueOn && "text-warning-ink font-medium",
                )}
                title={
                  l.etaSet
                    ? l.etaConfirmed
                      ? "The supplier confirmed this date"
                      : "Not confirmed by the supplier"
                    : undefined
                }
              >
                {formatDate(l.etaOn)}
              </span>
            ),
          sort: (l: PurchaseOrderBookLine) => l.etaOn,
        },
      ]
    : []),
  {
    header: "Status",
    cell: (l) => <PoLineStatusBadge status={l.status} />,
    sort: (l) => l.status,
  },
];

/** One line of this order that came back, with the return it came back on. */
interface ReturnedLine {
  readonly ret: CustomerReturn;
  readonly line: CustomerReturnLine;
}

const returnColumns = (rows: ReadonlyArray<ReturnedLine>): ReadonlyArray<Column<ReturnedLine>> => [
  {
    header: "Return",
    cell: ({ ret }) => (
      <CustomerReturnLink returnNo={ret.returnNo}>Return {ret.returnNo}</CustomerReturnLink>
    ),
    sort: ({ ret }) => ret.returnNo,
  },
  {
    header: "Returned",
    cell: ({ ret }) => formatDate(ret.returnedOn),
    sort: ({ ret }) => ret.returnedOn,
  },
  {
    header: "BOL",
    cell: ({ ret }) => <DespatchLink despatchNo={ret.despatchNo} />,
    sort: ({ ret }) => ret.despatchNo,
    priority: 3,
  },
  {
    header: "Reason",
    cell: ({ ret }) => CUSTOMER_RETURN_REASON_LABELS[ret.reason],
    sort: ({ ret }) => CUSTOMER_RETURN_REASON_LABELS[ret.reason],
    priority: 1,
  },
  { header: "Line", cell: ({ line }) => line.lineNo, numeric: true },
  {
    header: "Quantity",
    cell: ({ line }) => formatNumber(line.quantity),
    sort: ({ line }) => line.quantity,
    numeric: true,
  },
  {
    header: "Goods",
    cell: ({ ret, line }) =>
      ret.cancelledAt === null
        ? CUSTOMER_RETURN_DISPOSITION_LABELS[line.disposition]
        : "Return cancelled",
    sort: ({ line }) => CUSTOMER_RETURN_DISPOSITION_LABELS[line.disposition],
    priority: 2,
  },
  ...(rows.some(({ ret }) => ret.reopenLines)
    ? [
        {
          header: "Ship again",
          cell: ({ ret }: ReturnedLine) => (ret.reopenLines ? "Yes" : dash),
          priority: 2 as const,
        },
      ]
    : []),
  { header: "Credit note", cell: ({ ret }) => <ReturnCredit ret={ret} /> },
];

/** Goods the customer sent back on this order's despatches; nothing when there are none. */
function OrderReturnsPanel({ orderNo }: { readonly orderNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listCustomerReturns"), () => customerReturnsAtom({ orderNo })),
  );
  const returns = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  if (returns.length === 0) return null;
  const rows = returns.flatMap((ret) =>
    ret.lines.filter((line) => line.orderNo === orderNo).map((line) => ({ ret, line })),
  );
  return (
    <Panel
      title="Returns"
      description="Goods the customer sent back on this order"
      action={
        <Button variant="ghost" size="sm" className="h-7 text-xs" asChild>
          <Link to="/returns">All returns</Link>
        </Button>
      }
    >
      <PlainTable
        rows={rows}
        columns={returnColumns(rows)}
        rowKey={({ ret, line }) => `${ret.returnNo}/${line.id}`}
      />
    </Panel>
  );
}

function InvoicesPanel({ order }: { readonly order: SalesOrder }) {
  const invoices = useAtomValue(orderInvoicesQuery(order.orderNo));
  const orderInvoices = AsyncResult.isSuccess(invoices) ? invoices.value : [];
  return (
    <Panel
      title="Invoices"
      description="Invoices and credit notes raised for this order"
      action={
        <Button variant="ghost" size="sm" className="h-7 text-xs" asChild>
          <Link to="/invoices" search={{ order: order.orderNo }}>
            All invoices
          </Link>
        </Button>
      }
    >
      {AsyncResult.builder(invoices)
        .onInitial(() => <ListSkeleton />)
        .onFailure(() => <p className="text-muted-foreground text-sm">Couldn't load invoices.</p>)
        .onSuccess(() =>
          orderInvoices.length === 0 ? (
            <EmptyRow icon={ReceiptTextIcon}>
              No invoices yet. One is raised with each shipment.
            </EmptyRow>
          ) : (
            <PlainTable rows={orderInvoices} columns={invoiceColumns} rowKey={(i) => i.invoiceNo} />
          ),
        )
        .render()}
    </Panel>
  );
}

/** What went wrong with a shipment's delivery, dealt with or not; undefined when nothing did. */
const outcomeOf = (d: DespatchSummary, undelivered: SalesOrder["undelivered"]) =>
  d.deliveryProblem?.outcome ?? undelivered.find((u) => u.despatchNo === d.despatchNo)?.outcome;

const shipmentColumns = (
  rows: ReadonlyArray<DespatchSummary>,
  /** The viewer may open invoices. */
  invoices: boolean,
  { currencyCode, undelivered }: SalesOrder,
): ReadonlyArray<Column<DespatchSummary>> => [
  {
    header: "BOL",
    cell: (d) => <DespatchLink despatchNo={d.despatchNo}>BOL {d.despatchNo}</DespatchLink>,
    sort: (d) => d.despatchNo,
  },
  { header: "Shipped", cell: (d) => formatDate(d.despatchDate), sort: (d) => d.despatchDate },
  {
    header: "Pieces",
    cell: (d) => formatInteger(d.totalQuantity),
    sort: (d) => d.totalQuantity,
    numeric: true,
  },
  {
    header: "Lines",
    cell: (d) => d.lineCount,
    sort: (d) => d.lineCount,
    numeric: true,
    priority: 3,
  },
  // Short, damaged, refused or came back: nothing, when every load went well.
  ...(rows.some((d) => outcomeOf(d, undelivered) !== undefined)
    ? [
        {
          header: "Delivery",
          cell: (d: DespatchSummary) => {
            const outcome = outcomeOf(d, undelivered);
            return outcome === undefined ? (
              dash
            ) : (
              <StatusBadge tone={outcome === "refused" ? "critical" : "warning"}>
                {DELIVERY_OUTCOME_LABELS[outcome]}
              </StatusBadge>
            );
          },
          sort: (d: DespatchSummary) => outcomeOf(d, undelivered),
        },
      ]
    : []),
  ...(rows.some((d) => d.haulier !== "")
    ? [
        {
          header: "Carrier",
          cell: (d: DespatchSummary) => <OneLine>{d.haulier}</OneLine>,
          sort: (d: DespatchSummary) => d.haulier,
          priority: 3 as const,
        },
      ]
    : []),
  ...(rows.some((d) => d.tripNo !== null)
    ? [
        {
          header: "Trip",
          cell: (d: DespatchSummary) =>
            d.tripNo === null ? dash : <TripLink tripNo={d.tripNo} tripDate={d.tripDate} />,
          sort: (d: DespatchSummary) => d.tripNo,
          priority: 1 as const,
        },
      ]
    : []),
  ...(invoices
    ? [
        {
          header: "Invoice",
          cell: (d: DespatchSummary) =>
            d.invoiceNo === null ? dash : <InvoiceLink invoiceNo={d.invoiceNo} />,
          sort: (d: DespatchSummary) => d.invoiceNo,
        },
      ]
    : []),
  ...(rows.some((d) => d.invoiceTotal !== null)
    ? [
        {
          header: "Total with tax",
          cell: (d: DespatchSummary) =>
            d.invoiceTotal === null
              ? dash
              : // The rate is null on a Canadian dollar invoice.
                formatMoneyIn(
                  d.invoiceTotal,
                  d.invoiceExchangeRate === null
                    ? HOME_PRICE_CURRENCY
                    : { currencyCode, exchangeRate: d.invoiceExchangeRate },
                ),
          sort: (d: DespatchSummary) => d.invoiceTotal,
          numeric: true,
        },
      ]
    : []),
  ...(rows.some((d) => d.status === "cancelled")
    ? [
        {
          header: "Status",
          cell: (d: DespatchSummary) =>
            d.status === "cancelled" ? <StatusBadge tone="neutral">Cancelled</StatusBadge> : dash,
        },
      ]
    : []),
];

const invoiceColumns: ReadonlyArray<Column<InvoiceSummary>> = [
  {
    header: "Invoice",
    cell: (i) => <InvoiceLink invoiceNo={i.invoiceNo} />,
    sort: (i) => i.invoiceNo,
  },
  {
    header: "Type",
    cell: (i) => (i.type === "credit_note" ? "Credit note" : "Invoice"),
    sort: (i) => i.type,
    priority: 1,
  },
  { header: "Date", cell: (i) => formatDate(i.invoiceDate), sort: (i) => i.invoiceDate },
  {
    header: "Total",
    cell: (i) => <span className="font-medium">{formatMoneyIn(signedTotal(i), i)}</span>,
    sort: (i) => signedTotal(i),
    numeric: true,
  },
  {
    header: "Status",
    cell: (i) => <StatusBadge tone={invoiceTone[i.status]}>{invoiceLabel[i.status]}</StatusBadge>,
    sort: (i) => invoiceLabel[i.status],
  },
];

/** What the invoice comes to: a credit note's total takes money off. */
const signedTotal = (i: InvoiceSummary) =>
  i.type === "credit_note" && i.total !== null ? -i.total : i.total;

function EmptyRow({
  icon: Icon,
  children,
}: {
  readonly icon: typeof TruckIcon;
  readonly children: ReactNode;
}) {
  return (
    <div className="text-muted-foreground flex items-center gap-3 rounded-lg border border-dashed px-4 py-3 text-sm compact:py-1.5">
      <Icon className="size-4 shrink-0" />
      {children}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-4/5" />
    </div>
  );
}

function OrderSkeleton() {
  return (
    <Page>
      <div className="space-y-6" role="status" aria-busy="true" aria-label="Loading">
        <div className="space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-[92px] w-full rounded-xl" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    </Page>
  );
}
