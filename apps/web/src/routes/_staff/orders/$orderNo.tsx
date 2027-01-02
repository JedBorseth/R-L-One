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
  type InvoiceSummary,
  isCrossBorder,
  notOnTimeText,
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
import type * as Atom from "effect/reactivity/Atom";
import {
  ArrowLeftIcon,
  ClipboardListIcon,
  FactoryIcon,
  FileCheckIcon,
  FileTextIcon,
  HistoryIcon,
  type LucideIcon,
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
import {
  type ComponentProps,
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { LinePrice } from "@/components/app/line-price";
import { Code, EmptyMessage, Page, PageHeader, Panel, StatusBadge } from "@/components/app/page";
import { RecordNav } from "@/components/app/record-nav";
import { RecordTabs } from "@/components/app/record-tabs";
import { ComplaintsSection } from "@/components/complaints/complaints";
import { CashAccountBadge } from "@/components/customers/customer-meta";
import { useDialogs } from "@/components/customers/record-dialogs";
import {
  CustomerStandingInstructions,
  useStandingInstructions,
} from "@/components/customers/standing-instructions";
import { TaxProblemNote } from "@/components/customers/tax-warning";
import { type Column, DataTable as PlainTable } from "@/components/data-table";
import { columnIf } from "@/components/data-table/column-if";
import { cellWithNote } from "@/components/data-table/condensed";
import { DataTable, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { counted } from "@/components/data-table/growing";
import { titled } from "@/components/data-table/titled";
import { ReturnCredit } from "@/components/despatch/customer-returns";
import { BilledNotShippedPanel } from "@/components/invoices/billed-not-shipped";
import { InvoiceStatusBadge, signedValue, statusMeta } from "@/components/invoices/invoice-meta";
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
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import { BoardOrderedNotice } from "@/components/orders/board-ordered-notice";
import { CallOffsPanel } from "@/components/orders/call-offs-panel";
import { CrossBorderBadge } from "@/components/orders/cross-border";
import {
  addressLabel,
  shipToLabel,
  useDeliveryAddresses,
} from "@/components/orders/delivery-address-select";
import { DepositsPanel } from "@/components/orders/deposits-panel";
import {
  OutdatedVersionNotices,
  PriceChangeNotices,
  UnbilledToolingNotice,
} from "@/components/orders/item-version-notices";
import {
  BoardAfterDueNotice,
  componentJobRows,
  isJobFact,
  jobLabel,
  LatePlanNotice,
  LineJobCell,
  lineJobFact,
  OrderJobSheetPanel,
  OrderLineJobsProvider,
  showsBoard,
  showsToStock,
  useLineJobs,
  useOrderLineJobs,
} from "@/components/orders/line-jobs";
import { CustomerTold, PromisedDate } from "@/components/orders/new-date";
import { OrderActions, OrderPriceHoldNotice } from "@/components/orders/order-actions";
import {
  billableLines,
  kitChangeText,
  orderFigures,
  shippedText,
} from "@/components/orders/order-figures";
import { OrderNextStep } from "@/components/orders/order-next-step";
import { OrderPaymentsPanel, OrderPrepaymentNotice } from "@/components/orders/order-prepayment";
import {
  isClosedShort,
  OrderStatusBadge,
  orderTypeLabel,
  ShippedBar,
} from "@/components/orders/order-status";
import { LinePriceNotes } from "@/components/orders/price-notes";
import { PrintAllJobSheets } from "@/components/orders/print-job-sheets";
import { RepeatOrderButton } from "@/components/orders/repeat-order";
import { OutworkPanel } from "@/components/outwork/outwork-panel";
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
import { usePriceUnits } from "@/hooks/use-price-units";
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
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { boolean, recordTab, searchParams } from "@/lib/search-params";
import { purchaseLineText } from "@/lib/units";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import { orderKitsQuery } from "@/rpc/kits";
import { orderDespatchesQuery, orderInvoicesQuery, salesOrderQuery } from "@/rpc/orders";
import { orderPurchaseLinesAtom } from "@/rpc/purchasing";

const AmendLineDialog = openedLater(() =>
  import("@/components/orders/amend-line-dialog").then((m) => m.AmendLineDialog),
);
const CancelLineDialog = openedLater(() =>
  import("@/components/orders/cancel-line-dialog").then((m) => m.CancelLineDialog),
);
const ChangeItemDialog = openedLater(() =>
  import("@/components/orders/change-item-dialog").then((m) => m.ChangeItemDialog),
);
const CloseLineShortDialog = openedLater(() =>
  import("@/components/orders/close-line-short-dialog").then((m) => m.CloseLineShortDialog),
);
const EditChargesDialog = openedLater(() =>
  import("@/components/orders/edit-charges-dialog").then((m) => m.EditChargesDialog),
);
const EditOrderDialog = openedLater(() =>
  import("@/components/orders/edit-order-dialog").then((m) => m.EditOrderDialog),
);
const EditPoDialog = openedLater(() =>
  import("@/components/orders/edit-po-dialog").then((m) => m.EditPoDialog),
);
const AddLines = openedLater(() =>
  import("@/components/orders/entry/add-lines").then((m) => m.AddLines),
);
const LineDetailsDialog = openedLater(() =>
  import("@/components/orders/line-details-dialog").then((m) => m.LineDetailsDialog),
);
const OrderPalletPricesDialog = openedLater(() =>
  import("@/components/orders/pallet-prices-dialog").then((m) => m.OrderPalletPricesDialog),
);
const RollBackDialog = openedLater(() =>
  import("@/components/orders/roll-back-dialog").then((m) => m.RollBackDialog),
);
const RaiseOutworkDialog = openedLater(() =>
  import("@/components/outwork/raise-outwork-dialog").then((m) => m.RaiseOutworkDialog),
);

export const Route = createFileRoute("/_staff/orders/$orderNo")({
  // `add`: opens with a line to add, from the old address of the page that added them.
  validateSearch: searchParams({ ...recordTab, add: boolean }),
  component: OrderPage,
});

function OrderPage() {
  const { orderNo } = Route.useParams();
  const parsed = recordNo(orderNo);
  // The form is then open at first: its file comes with the order, not after the page has drawn.
  const { add } = Route.useSearch();
  useEffect(() => {
    if (add) AddLines.preload().catch(() => {});
  }, [add]);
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

const isLineLate = (line: SalesOrderLine) =>
  line.status === "open" && line.outstandingQty > 0 && daysBetween(todayIso(), line.nextDueOn) < 0;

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
  const { show, opens } = useDialogs<"po" | "order">();
  const canEdit = canCall("updateSalesOrder") && order.status !== "cancelled";
  const address = useDeliveryAddresses(order.customerCode)?.find(
    (a) => a.id === order.deliveryAddressId,
  );

  const rate = formatExchangeRate(order.currencyCode, order.exchangeRate);
  const cancelled = order.status === "cancelled";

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
              closedShort={order.status === "complete" && live.some(isClosedShort)}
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
        <Figure
          label={prices ? "Order value" : "Ordered"}
          value={prices ? formatMoneyIn(total, order) : formatInteger(total)}
        >
          {cancelled
            ? cancelledText(order)
            : prices
              ? `${counted(live.length, "lines")}${chargesValue === 0 ? "" : ` + ${formatMoneyIn(chargesValue, order)} charges`}`
              : `pieces on ${counted(live.length, "lines")}`}
        </Figure>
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
            `${live.some(isClosedShort) ? "closed short" : "all shipped"}, not all delivered`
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
      {order.amendments.length > 0 && <AmendmentsPanel order={order} />}
      <OrderKits orderNo={order.orderNo} />
      <OutworkPanel
        filter={{ orderNo: order.orderNo }}
        description="Items, or steps of their jobs, that suppliers do for this order"
        showJob
      />

      <CallOffsPanel order={order} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {canCall("listDespatches") && <RelatedPanels order={order} />}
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
                    {rate !== null && <span className="text-muted-foreground"> at {rate}</span>}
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
                  {canEdit && <PencilButton label="Edit customer PO" onClick={() => show("po")} />}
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
                    <PencilButton
                      label="Edit order date, delivery and instructions"
                      onClick={() => show("order")}
                    />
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
          <KeepOpen when={canEdit} {...opens("po")}>
            <EditPoDialog order={order} {...opens("po")} />
          </KeepOpen>
          <KeepOpen when={canEdit} {...opens("order")}>
            <EditOrderDialog order={order} {...opens("order")} />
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

function PencilButton({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground -my-1 size-6"
      aria-label={label}
      onClick={onClick}
    >
      <PencilIcon className="size-3.5" />
    </Button>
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
      <span
        data-aside="note"
        className={cn("text-xs", late ? "text-warning-ink" : "text-muted-foreground")}
      >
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
  // What became of each load that came back or was refused, and when it goes again.
  const whys = [...new Set(undelivered.flatMap((u) => (u.why ? [notOnTimeText(u.why)] : [])))];
  return (
    <div className="grid gap-0.5">
      <span className="flex flex-wrap items-center gap-1">
        {line.status === "open" && <OrderStatusBadge status="open" late={isLineLate(line)} />}
        <StatusBadge tone="warning">
          {undeliveredQty(undelivered) > 0 ? undeliveredText(undelivered) : "Short"}
        </StatusBadge>
      </span>
      {whys.map((why) => (
        <span key={why} className="text-muted-foreground min-w-44 text-xs whitespace-normal">
          {why}
        </span>
      ))}
    </div>
  );
}

/** A column with one fact of each line's own job. */
const jobColumn = (
  id: ComponentProps<typeof LineJobCell>["fact"],
  label: string,
  meta: { priority: 1 | 2 | 3; manyLines?: boolean; align?: "right" },
) =>
  lineHelper.display({
    id,
    header: label,
    cell: (info) => <LineJobCell lineId={info.row.original.id} fact={id} />,
    meta: { label, ...meta },
  });

const lineColumns = lineHelper.columns([
  lineHelper.accessor("lineNo", {
    ...titled("#", { label: "Line" }),
    cell: (info) => <span className="text-muted-foreground tabular">{info.getValue()}</span>,
  }),
  lineHelper.accessor("partNo", {
    ...titled("Part"),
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
  }),
  lineHelper.accessor("description", {
    ...titled("Description", { cellClassName: fillColumn }),
    cell: (info) => (
      <OneLine fill className={info.getValue() ? undefined : "text-muted-foreground"}>
        {info.getValue() || "No description"}
      </OneLine>
    ),
  }),
  lineHelper.accessor("customerRef", {
    id: "customerRef",
    ...titled("Customer ref", { priority: 2 }),
    cell: (info) => <OneLine className="max-w-40">{info.getValue()}</OneLine>,
  }),
  lineHelper.accessor((line) => orderTypeLabel[line.orderType], {
    id: "orderType",
    ...titled("Type", { priority: 3 }),
    cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
  }),
  lineHelper.accessor((line) => lineFlags(line).join(" · "), {
    id: "lineFlags",
    ...titled("Line flags", { priority: 1 }),
    cell: (info) => (info.getValue() ? <span data-whole="">{info.getValue()}</span> : dash),
  }),
  lineHelper.accessor("worksOrderNo", {
    id: "worksOrderNo",
    ...titled("Job"),
    cell: (info) => {
      const woNo = info.getValue();
      return woNo === null ? dash : <JobLink woNo={woNo} />;
    },
  }),
  jobColumn("production", "Production", { priority: 1, manyLines: true }),
  jobColumn("made", "Made", { align: "right", priority: 2 }),
  jobColumn("toStock", "To stock", { align: "right", priority: 3 }),
  jobColumn("jobSheet", "Job sheet", { priority: 2 }),
  jobColumn("board", "Board", { priority: 2 }),
  lineHelper.accessor("quantity", {
    ...titled("Ordered", { priority: 2, align: "right" }),
    cell: (info) => formatInteger(info.getValue()),
  }),
  lineHelper.accessor("despatchedQty", {
    ...titled("Shipped", { align: "right" }),
    cell: (info) => {
      const line = info.row.original;
      return (
        <div className="ml-auto flex w-24 flex-row-reverse items-center gap-2 compact:w-16">
          <span className={cn(info.getValue() === 0 && "text-muted-foreground")}>
            {formatInteger(info.getValue())}
          </span>
          <ShippedBar shipped={line.despatchedQty} total={line.quantity} />
        </div>
      );
    },
  }),
  lineHelper.accessor("billedAheadQty", {
    id: "billedAheadQty",
    ...titled("Invoiced ahead", { align: "right" }),
    cell: (info) =>
      info.getValue() > 0 ? (
        <span title="Billed on a manual invoice ahead of shipping: the shipment won't bill it again">
          {formatInteger(info.getValue())}
        </span>
      ) : (
        dash
      ),
  }),
  lineHelper.accessor("outstandingQty", {
    ...titled("To ship", { align: "right" }),
    cell: (info) =>
      info.getValue() > 0 && info.row.original.status === "open" ? (
        <span className="font-medium">{formatInteger(info.getValue())}</span>
      ) : (
        dash
      ),
  }),
  lineHelper.accessor("price", {
    ...titled("Price", { align: "right" }),
    cell: (info) => (
      <span className={cn(cellWithNote, "justify-end")}>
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
  }),
  lineHelper.accessor("lineValue", {
    ...titled("Value", { priority: 1, align: "right" }),
    cell: (info) => (
      <span
        className={cn(
          "font-medium",
          info.row.original.status === "cancelled" && "text-muted-foreground line-through",
        )}
      >
        {moneyIn(info.getValue(), info.row.original)}
      </span>
    ),
  }),
  lineHelper.accessor("dueOn", {
    ...titled("Due"),
    cell: (info) => {
      const line = info.row.original;
      return line.status === "open" && line.outstandingQty > 0 && !calledOff(line) ? (
        <DateDue on={line.dueOn} late={isLineLate(line)} />
      ) : (
        <span className="tabular">{formatDate(info.getValue())}</span>
      );
    },
  }),
  // What a line due later than promised was promised for, why, and whether the customer knows.
  lineHelper.accessor((line) => line.dateMove?.promisedOn ?? "", {
    id: "promised",
    ...titled("Promised", { priority: 1 }),
    cell: (info) => {
      const move = info.row.original.dateMove;
      return move ? <PromisedDate move={move} /> : dash;
    },
  }),
  lineHelper.accessor((line) => line.dateMove?.customerToldOn ?? "", {
    id: "customerTold",
    ...titled("Customer told"),
    cell: (info) => {
      const move = info.row.original.dateMove;
      return move ? <CustomerTold move={move} short /> : dash;
    },
  }),
  lineHelper.accessor((line) => (calledOff(line) ? line.nextDueOn : ""), {
    id: "nextDueOn",
    ...titled("Next delivery"),
    cell: (info) =>
      info.getValue() ? (
        <DateDue on={info.getValue()} late={isLineLate(info.row.original)} />
      ) : (
        dash
      ),
  }),
  lineHelper.accessor((line) => (line.shipTo === null ? "" : shipToLabel(line.shipTo)), {
    id: "shipTo",
    ...titled("Ships to"),
    cell: (info) =>
      info.getValue() ? (
        <OneLine className="max-w-48">{info.getValue()}</OneLine>
      ) : (
        <span className="text-muted-foreground">With the order</span>
      ),
  }),
  lineHelper.accessor((line) => line.plannedTrip?.tripDate ?? "", {
    id: "plannedTrip",
    ...titled("Trip", { priority: 1 }),
    cell: (info) => {
      const trip = info.row.original.plannedTrip;
      return trip === null ? dash : <LineTrip trip={trip} />;
    },
  }),
  lineHelper.accessor("status", {
    ...titled("Status"),
    cell: (info) => <LineStatus line={info.row.original} />,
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
        order={order}
        onAddLine={canAdd && !adding ? () => setAdding(true) : undefined}
        {...shown}
      />
      {adding && <AddLines order={order} onClose={() => setAdding(false)} />}
    </div>
  );
}

function LinesPanel({
  order: { lines, deliveryAddressId: orderAddressId, priceChanges, undelivered },
  prices,
  jobs,
  progress,
  onAddLine,
}: {
  readonly order: SalesOrder;
  /** The user sees selling prices; without, the price and value columns are hidden. */
  readonly prices: boolean;
  /** A line has a job: shows the Job column. */
  readonly jobs: boolean;
  /** The user may follow the lines' jobs: shows the Production column. */
  readonly progress: boolean;
  /** None for an order that can't take one, or while the form is open. */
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
    return lineColumns
      .filter((column) => shown[column.id ?? ""] ?? true)
      .map((column) =>
        isJobFact(column.id)
          ? lineHelper.accessor(lineJobFact(byLine, column.id), { ...column, id: column.id })
          : column,
      );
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
    <Panel title="Lines" description={`${counted(lines.length, "lines")} on this order`}>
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
          <Button variant="outline" size="sm" onClick={onAddLine}>
            <PlusIcon />
            Add line
          </Button>
        </div>
      )}
    </Panel>
  );
}

type LineDialog = "amend" | "describe" | "item" | "buy" | "rollBack" | "short" | "cancel";

function LineActions({ line }: { readonly line: SalesOrderLine }) {
  const { canCall } = useAccess();
  const { show, opens } = useDialogs<LineDialog>();
  const [viewingSheet, setViewingSheet] = useState<number | null>(null);
  const jobs = useLineJobs(line.id);
  const menu = useContext(LineMenuContext);
  const open = line.status === "open";
  const unshipped = open && line.despatchedQty === 0;
  const mayAmend = canCall("amendOrderLine");
  const mayDescribe = canCall("updateOrderLine");
  const mayChangeItem = canCall("changeOrderLineItem") && line.specNo !== null;
  const canChangeItem = mayChangeItem && unshipped;
  const canBuy = canCall("raiseLineOrder") && open && line.outstandingQty > 0;
  const canRollBack =
    canCall("rollBackOrderLinePrices") &&
    open &&
    line.priceIncreaseId !== null &&
    line.preIncreasePrice !== null;
  const canCloseShort = canCall("closeOrderLineShort") && open && line.despatchedQty > 0;
  const mayCancel = canCall("cancelOrderLine");
  const mayChange = mayAmend || mayDescribe || mayChangeItem || canBuy || canRollBack || mayCancel;
  if (line.specNo === null && jobs.length === 0 && !mayChange) return null;
  const item = (
    dialog: LineDialog,
    icon: ReactNode,
    says: string,
    props?: ComponentProps<typeof DropdownMenuItem>,
  ) => (
    <DropdownMenuItem onSelect={() => show(dialog)} {...props}>
      {icon}
      {says}
    </DropdownMenuItem>
  );
  return (
    <>
      <DropdownMenu
        open={menu.openId === line.id}
        onOpenChange={(next) => menu.setOpenId(next ? line.id : null)}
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
            <Fragment key={job.woNo}>
              {jobs.length > 1 && (
                <DropdownMenuLabel className="text-muted-foreground text-xs">
                  {jobLabel(job)}
                </DropdownMenuLabel>
              )}
              {canCall("getWorksOrder") && (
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
              {canCall("markJobSheetPrinted") && job.status !== "cancelled" && (
                <DropdownMenuItem asChild>
                  <Link to="/production/$woNo/print" params={{ woNo: String(job.woNo) }}>
                    <PrinterIcon />
                    {job.jobSheetPrintedAt === null ? "Print job sheet" : "Reprint job sheet"}
                  </Link>
                </DropdownMenuItem>
              )}
            </Fragment>
          ))}
          {jobs.length > 0 && mayChange && <DropdownMenuSeparator />}
          {mayAmend &&
            item("amend", <PencilIcon />, "Amend quantity, date or price…", { disabled: !open })}
          {mayDescribe &&
            item("describe", <FileTextIcon />, "Edit PO, ship-to or description…", {
              disabled: !open,
            })}
          {mayChangeItem &&
            item(
              "item",
              <ReplaceIcon />,
              canChangeItem || !open
                ? "Change item or version…"
                : "Part shipped: can't change item",
              { disabled: !canChangeItem },
            )}
          {canBuy && item("buy", <TruckIcon />, "Buy from a supplier…")}
          {canRollBack && item("rollBack", <Undo2Icon />, "Roll back price increase…")}
          {canCloseShort && item("short", <PackageCheckIcon />, "Close the rest short…")}
          {mayCancel &&
            !canCloseShort &&
            item(
              "cancel",
              <XCircleIcon />,
              unshipped
                ? "Cancel line…"
                : open
                  ? "Part shipped: can't cancel"
                  : `Line is ${line.status}`,
              { variant: "destructive", disabled: !unshipped },
            )}
        </DropdownMenuContent>
      </DropdownMenu>
      <KeepOpen when={mayCancel && unshipped} {...opens("cancel")}>
        <CancelLineDialog line={line} {...opens("cancel")} />
      </KeepOpen>
      <KeepOpen when={canCloseShort} {...opens("short")}>
        <CloseLineShortDialog line={line} {...opens("short")} />
      </KeepOpen>
      {canBuy && (
        <RaiseOutworkDialog
          target={
            opens("buy").open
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
          onClose={() => show(null)}
        />
      )}
      <KeepOpen when={mayAmend && open} {...opens("amend")}>
        <AmendLineDialog
          line={line}
          priceAwaited={menu.priceAwaited.has(line.id)}
          {...opens("amend")}
        />
      </KeepOpen>
      <KeepOpen when={canChangeItem} {...opens("item")}>
        <ChangeItemDialog line={line} {...opens("item")} />
      </KeepOpen>
      <KeepOpen when={mayDescribe && open} {...opens("describe")}>
        <LineDetailsDialog
          line={line}
          orderAddressId={menu.orderAddressId}
          {...opens("describe")}
        />
      </KeepOpen>
      <KeepOpen when={canRollBack} {...opens("rollBack")}>
        <RollBackDialog lines={[line]} {...opens("rollBack")} />
      </KeepOpen>
      {jobs.length > 0 && (
        <OrderJobSheetPanel
          orderNo={line.orderNo}
          woNo={viewingSheet}
          onOpenChange={(next) => !next && setViewingSheet(null)}
        />
      )}
    </>
  );
}

const priceOptionLabel = { keep: "price kept", reprice: "re-priced", set: "new price" } as const;

/** Every quantity, due date and price change to the lines, newest first. */
function AmendmentsPanel({ order }: { readonly order: SalesOrder }) {
  return (
    <Panel title="Line changes" description="Quantity, due date and price amendments, newest first">
      <ul className="divide-border/70 -my-2 divide-y" aria-label="Line changes">
        {order.amendments.map((a) => (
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

function ChargesPanel({ order }: { readonly order: SalesOrder }) {
  const { can, canCall } = useAccess();
  // Charge values are selling prices: editing them needs `prices.view` as well.
  // Charges bill with despatches: with no line left to despatch only waiting ones can go.
  const mayEdit =
    canCall("setOrderCharges") &&
    can("prices.view") &&
    order.status !== "cancelled" &&
    (billableLines(order).length > 0 || order.charges.some((c) => !c.invoiced));
  const pallets = palletLines(order.lines.filter((l) => l.status !== "cancelled"));
  const mayEditPallets =
    canCall("updateOrderLine") &&
    can("prices.view") &&
    can("prices.edit") &&
    order.status === "open" &&
    billableLines(order).length > 0;
  const { show, opens } = useDialogs<"charges" | "pallets">();
  return (
    <Panel
      title="Charges"
      description="Tooling, pallets and other extras billed beside the goods"
      action={
        (mayEdit || mayEditPallets) && (
          <div className="flex flex-wrap justify-end gap-1">
            {mayEditPallets && (
              <Button size="sm" variant="ghost" onClick={() => show("pallets")}>
                <PencilIcon />
                Edit pallet price
              </Button>
            )}
            {mayEdit && (
              <Button size="sm" variant="ghost" onClick={() => show("charges")}>
                <PencilIcon />
                Edit charges
              </Button>
            )}
          </div>
        )
      }
    >
      <KeepOpen when={mayEditPallets} {...opens("pallets")}>
        <OrderPalletPricesDialog order={order} {...opens("pallets")} />
      </KeepOpen>
      <KeepOpen when={mayEdit} {...opens("charges")}>
        <EditChargesDialog order={order} {...opens("charges")} />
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

const allLink = "h-7 text-xs";

/** The order's shipments, returns, complaints and invoices. */
function RelatedPanels({ order }: { readonly order: SalesOrder }) {
  const invoices = useAccess().canCall("listInvoices");
  const { orderNo, customerCode, customerName } = order;
  return (
    <>
      <PapersPanel
        title="Shipments"
        description="BOLs that shipped a line of this order"
        action={
          <Button variant="ghost" size="sm" className={allLink} asChild>
            <Link to="/despatches" search={{ order: orderNo }}>
              All shipments
            </Link>
          </Button>
        }
        query={orderDespatchesQuery(orderNo)}
        icon={TruckIcon}
        none="Nothing has shipped on this order yet."
        columns={(rows) => shipmentColumns(rows, invoices, order)}
        rowKey={(d) => d.despatchNo}
      />
      <OrderReturnsPanel orderNo={orderNo} />
      <ComplaintsSection
        filter={{ orderNo }}
        about={{ customerCode, customerName, orderNo }}
        always
      />
      {invoices && (
        <PapersPanel
          title="Invoices"
          description="Invoices and credit notes raised for this order"
          action={
            <Button variant="ghost" size="sm" className={allLink} asChild>
              <Link to="/invoices" search={{ order: orderNo }}>
                All invoices
              </Link>
            </Button>
          }
          query={orderInvoicesQuery(orderNo)}
          icon={ReceiptTextIcon}
          none="No invoices yet. One is raised with each shipment."
          columns={() => invoiceColumns}
          rowKey={(i) => i.invoiceNo}
        />
      )}
    </>
  );
}

/** A list of the order's papers, from its own query. */
function PapersPanel<A>({
  title,
  description,
  action,
  query,
  icon: Icon,
  none,
  columns,
  rowKey,
}: {
  readonly title: string;
  readonly description: string;
  readonly action: ReactNode;
  readonly query: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>>;
  readonly icon: LucideIcon;
  /** What to say while there are none. */
  readonly none: string;
  readonly columns: (rows: ReadonlyArray<A>) => ReadonlyArray<Column<A>>;
  readonly rowKey: (row: A) => number;
}) {
  return (
    <Panel title={title} description={description} action={action}>
      {AsyncResult.builder(useAtomValue(query))
        .onInitial(() => (
          <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-4/5" />
          </div>
        ))
        .onFailure(() => (
          <p className="text-muted-foreground text-sm">Couldn't load {title.toLowerCase()}.</p>
        ))
        .onSuccess((rows) =>
          rows.length === 0 ? (
            <div className="text-muted-foreground flex items-center gap-3 rounded-lg border border-dashed px-4 py-3 text-sm compact:py-1.5">
              <Icon className="size-4 shrink-0" />
              {none}
            </div>
          ) : (
            <PlainTable rows={rows} columns={columns(rows)} rowKey={rowKey} />
          ),
        )
        .render()}
    </Panel>
  );
}

/**
 * Purchase orders bought for this order: board for its jobs, bought-in items for its lines and
 * sundry POs that name it, each linked to its PO. Nothing when there are none, or for staff who
 * can't see purchasing.
 */
function OrderPurchasesPanel({ orderNo }: { readonly orderNo: number }) {
  const mayList = useAccess().canCall("listPurchaseOrderLines");
  const result = useAtomValue(queryIf(mayList, () => orderPurchaseLinesAtom(orderNo)));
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
  ...columnIf<PurchaseOrderBookLine>(
    lines.some((l) => l.linkedOrderLineNo !== null),
    {
      header: "For line",
      cell: (l) => l.linkedOrderLineNo ?? dash,
      sort: (l) => l.linkedOrderLineNo,
      numeric: true,
      priority: 3,
    },
  ),
  ...columnIf<PurchaseOrderBookLine>(
    lines.some((l) => l.worksOrderNo !== null),
    {
      header: "Job",
      cell: (l) => (l.worksOrderNo === null ? dash : <JobLink woNo={l.worksOrderNo} />),
      sort: (l) => l.worksOrderNo,
      priority: 1,
    },
  ),
  { header: "Due", cell: (l) => (l.dueOn ? formatDate(l.dueOn) : dash), sort: (l) => l.dueOn },
  // The date the supplier last gave, when it is not the one ordered for.
  ...columnIf<PurchaseOrderBookLine>(
    lines.some((l) => l.outstandingQty > 0 && l.etaOn !== l.dueOn),
    {
      header: "Expected",
      cell: (l) =>
        l.outstandingQty <= 0 || l.etaOn === null ? (
          dash
        ) : (
          <span
            className={cn(l.dueOn !== null && l.etaOn > l.dueOn && "text-warning-ink font-medium")}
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
      sort: (l) => l.etaOn,
    },
  ),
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
  ...columnIf<ReturnedLine>(
    rows.some(({ ret }) => ret.reopenLines),
    { header: "Ship again", cell: ({ ret }) => (ret.reopenLines ? "Yes" : dash), priority: 2 },
  ),
  { header: "Credit note", cell: ({ ret }) => <ReturnCredit ret={ret} /> },
];

/** Goods the customer sent back on this order's despatches; nothing when there are none. */
function OrderReturnsPanel({ orderNo }: { readonly orderNo: number }) {
  const mayList = useAccess().canCall("listCustomerReturns");
  const result = useAtomValue(queryIf(mayList, () => customerReturnsAtom({ orderNo })));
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
        <Button variant="ghost" size="sm" className={allLink} asChild>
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
  ...columnIf<DespatchSummary>(
    rows.some((d) => outcomeOf(d, undelivered) !== undefined),
    {
      header: "Delivery",
      cell: (d) => {
        const outcome = outcomeOf(d, undelivered);
        return outcome === undefined ? (
          dash
        ) : (
          <StatusBadge tone={outcome === "refused" ? "critical" : "warning"}>
            {DELIVERY_OUTCOME_LABELS[outcome]}
          </StatusBadge>
        );
      },
      sort: (d) => outcomeOf(d, undelivered),
    },
  ),
  ...columnIf<DespatchSummary>(
    rows.some((d) => d.haulier !== ""),
    {
      header: "Carrier",
      cell: (d) => <OneLine>{d.haulier}</OneLine>,
      sort: (d) => d.haulier,
      priority: 3,
    },
  ),
  ...columnIf<DespatchSummary>(
    rows.some((d) => d.tripNo !== null),
    {
      header: "Trip",
      cell: (d) =>
        d.tripNo === null ? dash : <TripLink tripNo={d.tripNo} tripDate={d.tripDate} />,
      sort: (d) => d.tripNo,
      priority: 1,
    },
  ),
  ...columnIf<DespatchSummary>(invoices, {
    header: "Invoice",
    cell: (d) => (d.invoiceNo === null ? dash : <InvoiceLink invoiceNo={d.invoiceNo} />),
    sort: (d) => d.invoiceNo,
  }),
  ...columnIf<DespatchSummary>(
    rows.some((d) => d.invoiceTotal !== null),
    {
      header: "Total with tax",
      cell: (d) =>
        d.invoiceTotal === null
          ? dash
          : // The rate is null on a Canadian dollar invoice.
            moneyIn(
              d.invoiceTotal,
              d.invoiceExchangeRate === null
                ? HOME_PRICE_CURRENCY
                : { currencyCode, exchangeRate: d.invoiceExchangeRate },
            ),
      sort: (d) => d.invoiceTotal,
      numeric: true,
    },
  ),
  ...columnIf<DespatchSummary>(
    rows.some((d) => d.status === "cancelled"),
    {
      header: "Status",
      cell: (d) =>
        d.status === "cancelled" ? <StatusBadge tone="neutral">Cancelled</StatusBadge> : dash,
    },
  ),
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
    cell: (i) => <span className="font-medium">{moneyIn(signedValue(i, i.total), i)}</span>,
    sort: (i) => signedValue(i, i.total),
    numeric: true,
  },
  {
    header: "Status",
    cell: (i) => <InvoiceStatusBadge status={i.status} />,
    sort: (i) => statusMeta[i.status].label,
  },
];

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
