import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  CUSTOMER_RETURN_DISPOSITION_LABELS,
  CUSTOMER_RETURN_REASON_LABELS,
  type DespatchSummary,
  type InvoiceStatus,
  type InvoiceSummary,
  type OrderLineTrip,
  type SalesOrder,
  type SalesOrderLine,
  type SalesOrderLineAmendment,
  tripLabel,
} from "@rl-one/domain";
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
  PackageIcon,
  PencilIcon,
  PlusIcon,
  PrinterIcon,
  ReceiptTextIcon,
  ReplaceIcon,
  SearchXIcon,
  TruckIcon,
  Undo2Icon,
  XCircleIcon,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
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
import { RecordTabs } from "@/components/app/record-tabs";
import { CashAccountBadge } from "@/components/customers/customer-meta";
import {
  CustomerStandingInstructions,
  useStandingInstructions,
} from "@/components/customers/standing-instructions";
import { DataTable, DataTableColumnHeader, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ReturnCredit } from "@/components/despatch/customer-returns";
import { ItemFlags } from "@/components/item-flags";
import { KitProgressPanel } from "@/components/kits/kit-progress";
import {
  CustomerReturnLink,
  DespatchLink,
  InvoiceLink,
  JobLink,
  PurchaseOrderLink,
  TripLink,
} from "@/components/links";
import { AmendLineDialog, kitChangeText } from "@/components/orders/amend-line-dialog";
import { CallOffsPanel } from "@/components/orders/call-offs-panel";
import { CancelLineDialog } from "@/components/orders/cancel-line-dialog";
import { ChangeItemDialog } from "@/components/orders/change-item-dialog";
import { addressLabel, useDeliveryAddresses } from "@/components/orders/delivery-address-select";
import { chargesBillable, EditChargesDialog } from "@/components/orders/edit-charges-dialog";
import { EditOrderDialog } from "@/components/orders/edit-order-dialog";
import { EditPoDialog } from "@/components/orders/edit-po-dialog";
import {
  OutdatedVersionNotices,
  PriceChangeNotices,
} from "@/components/orders/item-version-notices";
import { LineDetailsDialog } from "@/components/orders/line-details-dialog";
import {
  jobLabel,
  LineJobProgress,
  OrderJobSheetPanel,
  OrderLineJobsProvider,
  useLineJobs,
} from "@/components/orders/line-jobs";
import { OrderNextStep } from "@/components/orders/order-next-step";
import { OrderStatusBadge, orderTypeLabel, ShippedBar } from "@/components/orders/order-status";
import { LinePriceNotes } from "@/components/orders/price-notes";
import { RollBackDialog } from "@/components/orders/roll-back-dialog";
import { OutworkPanel } from "@/components/outwork/outwork-panel";
import { RaiseOutworkDialog } from "@/components/outwork/raise-outwork-dialog";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type PriceUnits, usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import {
  dateTime,
  daysBetween,
  formatDate,
  formatDue,
  each as formatEach,
  formatExchangeRate,
  formatInteger,
  formatMoney,
  formatMoneyIn,
  formatNumber,
  todayIso,
} from "@/lib/format";
import { palletLines, palletPriceText, palletSumText } from "@/lib/pallet-charge";
import { recordTab, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import { orderKitsQuery } from "@/rpc/kits";
import { orderDespatchesQuery, orderInvoicesQuery, salesOrderQuery } from "@/rpc/orders";
import { orderPurchaseLinesAtom } from "@/rpc/purchasing";

export const Route = createFileRoute("/_staff/orders/$orderNo")({
  validateSearch: searchParams(recordTab),
  component: OrderPage,
});

function OrderPage() {
  const { orderNo } = Route.useParams();
  const parsed = Number(orderNo);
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
    .onFailure(() => (
      <Page>
        <Panel>
          <EmptyMessage
            icon={FileTextIcon}
            title="Couldn't load this order"
            description="The server did not answer. Check your connection and reload the page."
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
 * so it counts towards what has shipped and not towards the value outstanding.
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
  return {
    live,
    total,
    outstanding,
    shippedPct: total > 0 ? (total - toShip) / total : 0,
  };
};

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
            {order.status === "open" && canCall("addSalesOrderLines") && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/orders/$orderNo/add-lines" params={{ orderNo: String(order.orderNo) }}>
                  <PlusIcon />
                  Add lines
                </Link>
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <Link
                to="/orders/$orderNo/acknowledgement"
                params={{ orderNo: String(order.orderNo) }}
              >
                <FileCheckIcon />
                {order.ackSentAt ? "Acknowledgement" : "Order acknowledgement"}
              </Link>
            </Button>
          </>
        }
        title={
          <span className="flex items-center gap-3">
            {order.customerPo ? (
              <span className="tracking-tight">
                PO {order.customerPo}{" "}
                <span className="text-muted-foreground font-mono text-base font-normal">
                  {order.orderNo}
                </span>
              </span>
            ) : (
              <span className="font-mono tracking-tight">{order.orderNo}</span>
            )}
            <OrderStatusBadge status={order.status} late={late} />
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
      <OrderNextStep order={order} />
    </>
  );

  const details = (
    <>
      <div className="bg-card shadow-card grid grid-cols-2 divide-y rounded-xl sm:divide-y-0 lg:grid-cols-4 lg:divide-x [&>*]:border-border/70">
        {prices ? (
          <Figure label="Order value" value={formatMoneyIn(total, order.currencyCode)}>
            {live.length} line{live.length === 1 ? "" : "s"}
            {chargesValue !== 0 && (
              <> + {formatMoneyIn(chargesValue, order.currencyCode)} charges</>
            )}
          </Figure>
        ) : (
          <Figure label="Ordered" value={formatInteger(total)}>
            pieces on {live.length} line{live.length === 1 ? "" : "s"}
          </Figure>
        )}
        <Figure
          label="Outstanding"
          value={
            prices
              ? formatMoneyIn(outstanding, order.currencyCode)
              : `${formatInteger(outstanding)} pcs`
          }
        >
          <div className="flex items-center gap-2">
            <ShippedBar shipped={shippedPct * 100} total={100} className="w-20" />
            <span>{Math.round(shippedPct * 100)}% shipped</span>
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

      <PriceChangeNotices order={order} />
      {order.status === "open" && <OutdatedVersionNotices filter={{ orderNo: order.orderNo }} />}
      {order.status === "open" && <ToolingRepairNotices filter={{ salesOrderNo: order.orderNo }} />}

      <OrderLineJobsProvider orderNo={order.orderNo}>
        <LinesPanel
          // The table reads which columns show once: start it again when the first job is raised.
          key={hasJobs ? "jobs" : "no-jobs"}
          lines={order.lines}
          prices={prices}
          jobs={hasJobs}
          progress={hasJobs && canCall("listOrderLineJobs")}
        />
      </OrderLineJobsProvider>
      {order.amendments.length > 0 && <AmendmentsPanel amendments={order.amendments} />}
      <OrderKits orderNo={order.orderNo} />
      <OutworkPanel
        filter={{ orderNo: order.orderNo }}
        description="Items, or steps of their jobs, that suppliers do for this order"
        showJob
      />

      <CallOffsPanel order={order} />

      <div className="grid gap-6 lg:grid-cols-3">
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
                  {order.customerPo || <Muted>None</Muted>}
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
              <Term label="Acknowledgement">
                {order.ackSentAt ? (
                  <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
                    <span title={order.ackSentBy ? `By ${order.ackSentBy}` : undefined}>
                      Sent {dateTime(order.ackSentAt)}
                    </span>
                    {order.ackChangedSinceSent && order.status === "open" && (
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
                      aria-label="Edit delivery and instructions"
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
          {canEdit && (
            <>
              <EditPoDialog order={order} open={editingPo} onOpenChange={setEditingPo} />
              <EditOrderDialog
                order={order}
                open={editingDelivery}
                onOpenChange={setEditingDelivery}
              />
            </>
          )}
        </div>
      </div>
    </>
  );

  return (
    <Page>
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
const lineFlags = (line: SalesOrderLine) =>
  [
    line.exactQty && "Exact quantity",
    line.disposablePallets && "Disposable pallets",
    line.vOnFlats && "V on flats",
  ].filter((f): f is string => typeof f === "string");

const lineHelper = createDataTableColumns<SalesOrderLine>();

function UnitLabel({ code }: { readonly code: string }) {
  return usePriceUnits().label(code);
}

/**
 * The delivery trip a line is planned on and its day, linked to the trips board for those who
 * may open it. A trip that has left reads "Out on".
 */
function LineTrip({ trip }: { readonly trip: OrderLineTrip }) {
  const mayOpen = useAccess().canCall("getTripBoard");
  return (
    <span className="text-muted-foreground text-xs">
      {trip.status === "planned" ? "Planned on" : "Out on"}{" "}
      {mayOpen ? (
        <TripLink tripNo={trip.tripNo} tripDate={trip.tripDate} />
      ) : (
        tripLabel(trip.tripNo)
      )}
      , {formatDate(trip.tripDate)}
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
        <div className="flex max-w-[340px] flex-col py-1.5 leading-tight compact:flex-row compact:flex-wrap compact:gap-x-2 compact:py-0.5">
          <span className="flex flex-wrap items-center gap-x-2">
            {line.specNo !== null ? (
              <Link
                to="/specs/$specNo"
                params={{ specNo: String(line.specNo) }}
                onClick={(e) => e.stopPropagation()}
                className="hover:text-brand underline-offset-4 hover:underline"
              >
                <Code>{line.partNo}</Code>
              </Link>
            ) : (
              <Code>{line.partNo}</Code>
            )}
            <ItemFlags ids={line.flagIds} />
            <span className="text-muted-foreground text-xs">{orderTypeLabel[line.orderType]}</span>
          </span>
          <span className="text-muted-foreground mt-0.5 truncate text-[13px] compact:mt-0">
            {line.description || "No description"}
          </span>
          {line.customerRef !== "" && (
            <span className="mt-0.5 truncate text-xs compact:mt-0">
              <span className="text-muted-foreground">Customer ref</span> {line.customerRef}
            </span>
          )}
          {lineFlags(line).length > 0 && (
            <span className="text-muted-foreground mt-0.5 text-xs">
              {lineFlags(line).join(" · ")}
            </span>
          )}
        </div>
      );
    },
    meta: { label: "Part" },
  }),
  lineHelper.display({
    id: "production",
    header: () => "Production",
    cell: (info) => <LineJobProgress lineId={info.row.original.id} />,
    meta: { label: "Production" },
  }),
  lineHelper.accessor("worksOrderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job" />,
    cell: (info) => {
      const woNo = info.getValue();
      return woNo === null ? (
        <span className="text-muted-foreground/50">—</span>
      ) : (
        <JobLink woNo={woNo} />
      );
    },
    meta: { label: "Job" },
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
        <div className="ml-auto flex w-24 flex-col items-end gap-1 compact:w-20 compact:flex-row-reverse compact:items-center compact:gap-2">
          <span className={cn(info.getValue() === 0 && "text-muted-foreground")}>
            {formatInteger(info.getValue())}
          </span>
          <ShippedBar shipped={line.despatchedQty} total={line.quantity} />
          {line.billedAheadQty > 0 && (
            <span
              className="text-muted-foreground text-[11px] whitespace-nowrap"
              title="Billed on a manual invoice ahead of shipping: the shipment won't bill it again"
            >
              {formatInteger(line.billedAheadQty)} invoiced ahead
            </span>
          )}
        </div>
      );
    },
    meta: { label: "Shipped", align: "right" },
  }),
  lineHelper.accessor("outstandingQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="To ship" />,
    cell: (info) =>
      info.getValue() > 0 && info.row.original.status === "open" ? (
        <span className="font-medium">{formatInteger(info.getValue())}</span>
      ) : (
        <span className="text-muted-foreground/50">—</span>
      ),
    meta: { label: "To ship", align: "right" },
  }),
  lineHelper.accessor("price", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Price" />,
    cell: (info) => (
      <span className="inline-flex flex-col items-end leading-tight">
        <span>
          {info.getValue() === null ? "" : "$"}
          <LinePrice price={info.getValue()} unitCode={info.row.original.priceUnitCode} />
          {info.row.original.currencyCode === "CAD" ? "" : ` ${info.row.original.currencyCode}`}{" "}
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
        {formatMoneyIn(info.getValue(), info.row.original.currencyCode)}
      </span>
    ),
    meta: { priority: 1, label: "Value", align: "right" },
  }),
  lineHelper.accessor("dueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    cell: (info) => {
      const line = info.row.original;
      const late = isLineLate(line);
      return (
        <span className="inline-flex flex-col leading-tight tabular">
          <span className={cn(late && "text-warning-ink font-medium")}>
            {formatDate(info.getValue())}
          </span>
          {line.status === "open" && line.outstandingQty > 0 && (
            <span className={cn("text-xs", late ? "text-warning-ink" : "text-muted-foreground")}>
              {line.nextDueOn === line.dueOn
                ? formatDue(line.dueOn)
                : `Next delivery ${formatDate(line.nextDueOn)}, ${formatDue(line.nextDueOn)}`}
            </span>
          )}
          {line.plannedTrip !== null && <LineTrip trip={line.plannedTrip} />}
        </span>
      );
    },
    meta: { label: "Due" },
  }),
  lineHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <OrderStatusBadge status={info.getValue()} late={isLineLate(info.row.original)} />
    ),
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
}>({ openId: null, setOpenId: () => {} });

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

function LinesPanel({
  lines,
  prices,
  jobs,
  progress,
}: {
  readonly lines: ReadonlyArray<SalesOrderLine>;
  /** The user sees selling prices; without, the price and value columns are hidden. */
  readonly prices: boolean;
  /** A line has a job: shows the Job column. */
  readonly jobs: boolean;
  /** The user may follow the lines' jobs: shows the Production column. */
  readonly progress: boolean;
}) {
  const table = useDataTable({
    data: lines,
    columns: lineColumns,
    pageSize: 200,
    getRowId: (l) => String(l.id),
    initialState: {
      columnVisibility: {
        price: prices,
        lineValue: prices,
        production: progress,
        worksOrderNo: jobs,
      },
    },
  });
  const [openId, setOpenId] = useState<number | null>(null);
  return (
    <Panel
      title="Lines"
      description={`${lines.length} line${lines.length === 1 ? "" : "s"} on this order`}
    >
      <LineMenuContext.Provider value={{ openId, setOpenId }}>
        <DataTable
          table={table}
          onRowClick={(row) => setOpenId(row.original.id)}
          emptyState={<EmptyMessage icon={FileTextIcon} title="This order has no lines" />}
        />
      </LineMenuContext.Provider>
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
              Edit PO, reference or description…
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
          {mayCancel && (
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
      {mayCancel && canCancel && (
        <CancelLineDialog line={line} open={confirming} onOpenChange={setConfirming} />
      )}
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
      {canAmend && <AmendLineDialog line={line} open={amending} onOpenChange={setAmending} />}
      {canChangeItem && (
        <ChangeItemDialog line={line} open={changingItem} onOpenChange={setChangingItem} />
      )}
      {mayDescribe && line.status === "open" && (
        <LineDetailsDialog line={line} open={describing} onOpenChange={setDescribing} />
      )}
      {canRollBack && (
        <RollBackDialog lines={[line]} open={rollingBack} onOpenChange={setRollingBack} />
      )}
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
}: {
  readonly amendments: ReadonlyArray<SalesOrderLineAmendment>;
}) {
  return (
    <Panel title="Line changes" description="Quantity, due date and price amendments, newest first">
      <ul className="divide-border/70 -my-2 divide-y" aria-label="Line changes">
        {amendments.map((a) => (
          <AmendmentRow key={a.id} amendment={a} />
        ))}
      </ul>
    </Panel>
  );
}

function AmendmentRow({ amendment: a }: { readonly amendment: SalesOrderLineAmendment }) {
  const { unitPrice } = usePriceUnits();
  const changes: Array<string> = [];
  if (a.oldQuantity !== a.newQuantity) {
    changes.push(`Qty ${formatInteger(a.oldQuantity)} → ${formatInteger(a.newQuantity)}`);
  }
  if (a.oldDueOn !== a.newDueOn) {
    changes.push(`Due ${formatDate(a.oldDueOn)} → ${formatDate(a.newDueOn)}`);
  }
  // Without `prices.view` the server sends no prices: say only what happened to the price.
  if (a.oldPrice === null || a.newPrice === null) {
    changes.push(
      a.priceOption === "keep" ? "Price kept" : `Price ${priceOptionLabel[a.priceOption]}`,
    );
  } else {
    changes.push(
      a.oldPrice !== a.newPrice
        ? `Price ${unitPrice(a.oldPrice, a.priceUnitCode)} → ${unitPrice(a.newPrice, a.priceUnitCode)} (${priceOptionLabel[a.priceOption]})`
        : `Price kept at ${unitPrice(a.newPrice, a.priceUnitCode)}`,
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
  if (a.worksOrderNo !== null) {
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
        {a.note && <div className="text-muted-foreground mt-0.5 text-xs italic">{a.note}</div>}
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
  const [editing, setEditing] = useState(false);
  return (
    <Panel
      title="Charges"
      description="Tooling, pallets and other extras billed beside the goods"
      action={
        mayEdit && (
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            <PencilIcon />
            Edit charges
          </Button>
        )
      }
    >
      {mayEdit && <EditChargesDialog order={order} open={editing} onOpenChange={setEditing} />}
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
                    : `${palletSumText(estimate.pallets, estimate.price)}. `}
                  Each invoice bills the pallets shipped.
                </div>
              </div>
              <span className="font-medium tabular">
                {estimate.total === null
                  ? palletPriceText(estimate.price)
                  : formatMoney(estimate.total)}
              </span>
            </li>
          ))}
          {order.charges.map((charge) => (
            <li key={charge.id} className="flex items-center gap-3 py-2.5 text-sm compact:py-1">
              <div className="min-w-0 flex-1">
                <div className="truncate">{charge.description}</div>
                <div className="text-muted-foreground mt-0.5 flex gap-2 text-xs">
                  <span>{charge.recurring ? "Every shipment" : "Once"}</span>
                  {charge.invoiced && (
                    <>
                      <span aria-hidden>·</span>
                      <span className="text-success-ink">Invoiced</span>
                    </>
                  )}
                </div>
              </div>
              {charge.value !== null && (
                <span className="font-medium tabular">
                  {formatMoneyIn(charge.value, order.currencyCode)}
                </span>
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
              <ul className="divide-border/70 -my-2 divide-y">
                {rows.map((d) => (
                  <DespatchRow key={d.despatchNo} despatch={d} invoices={invoices} />
                ))}
              </ul>
            ),
          )
          .render()}
      </Panel>
      <OrderReturnsPanel orderNo={order.orderNo} />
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
      <ul className="divide-border/70 -my-2 divide-y" data-testid="order-purchase-lines">
        {lines.map((l) => (
          <li key={l.id} className="flex items-center gap-4 py-2.5 text-sm compact:py-1">
            <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
              <PackageIcon className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2">
                <PurchaseOrderLink poNo={l.poNo}>PO {l.poNo}</PurchaseOrderLink>
                <span className="text-muted-foreground text-xs">
                  {l.supplierName} · line {l.lineNo}
                  {l.linkedOrderLineNo !== null && ` · for line ${l.linkedOrderLineNo}`}
                  {l.worksOrderNo !== null && (
                    <>
                      {" "}
                      · Job <JobLink woNo={l.worksOrderNo} />
                    </>
                  )}
                </span>
              </div>
              <div className="text-muted-foreground mt-0.5 truncate text-xs">
                {formatNumber(l.quantity)} × {l.description || l.partNo || "—"}
                {l.dueOn && ` · due ${formatDate(l.dueOn)}`}
              </div>
            </div>
            <PoLineStatusBadge status={l.status} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Goods the customer sent back on this order's despatches; nothing when there are none. */
function OrderReturnsPanel({ orderNo }: { readonly orderNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listCustomerReturns"), () => customerReturnsAtom({ orderNo })),
  );
  const returns = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  if (returns.length === 0) return null;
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
      <ul className="divide-border/70 -my-2 divide-y">
        {returns.map((r) => {
          const own = r.lines.filter((l) => l.orderNo === orderNo);
          return (
            <li key={r.returnNo} className="flex items-center gap-4 py-2.5 text-sm compact:py-1">
              <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
                <Undo2Icon className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2">
                  <CustomerReturnLink returnNo={r.returnNo}>Return {r.returnNo}</CustomerReturnLink>
                  <span className="text-muted-foreground text-xs">
                    {formatDate(r.returnedOn)} · BOL {r.despatchNo} ·{" "}
                    {CUSTOMER_RETURN_REASON_LABELS[r.reason]}
                  </span>
                </div>
                <div className="text-muted-foreground text-xs">
                  {own
                    .map(
                      (l) =>
                        `${l.lineNo}: ${formatNumber(l.quantity)} ${CUSTOMER_RETURN_DISPOSITION_LABELS[l.disposition].toLowerCase()}`,
                    )
                    .join(" · ")}
                  {r.reopenLines ? " · to ship again" : ""}
                </div>
              </div>
              <ReturnCredit ret={r} />
            </li>
          );
        })}
      </ul>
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
            <ul className="divide-border/70 -my-2 divide-y">
              {orderInvoices.map((i) => (
                <InvoiceRow key={i.invoiceNo} invoice={i} />
              ))}
            </ul>
          ),
        )
        .render()}
    </Panel>
  );
}

function DespatchRow({
  despatch,
  invoices,
}: {
  readonly despatch: DespatchSummary;
  /** The viewer may open invoices. */
  readonly invoices: boolean;
}) {
  return (
    <li className="flex items-center gap-4 py-2.5 text-sm compact:py-1">
      <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
        <TruckIcon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <DespatchLink despatchNo={despatch.despatchNo}>BOL {despatch.despatchNo}</DespatchLink>
          {despatch.status === "cancelled" && <StatusBadge tone="neutral">Cancelled</StatusBadge>}
        </div>
        <div className="text-muted-foreground mt-0.5 truncate text-xs">
          {formatDate(despatch.despatchDate)} · {formatInteger(despatch.totalQuantity)} pcs on{" "}
          {despatch.lineCount} line{despatch.lineCount === 1 ? "" : "s"}
          {despatch.haulier && <> · {despatch.haulier}</>}
          {despatch.tripNo !== null && (
            <>
              {" "}
              · <TripLink tripNo={despatch.tripNo} tripDate={despatch.tripDate} />
            </>
          )}
          {despatch.invoiceNo !== null && invoices && (
            <>
              {" "}
              · Invoice <InvoiceLink invoiceNo={despatch.invoiceNo} />
            </>
          )}
        </div>
      </div>
      {despatch.invoiceTotal !== null && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="font-medium tabular">{formatMoney(despatch.invoiceTotal)}</span>
          </TooltipTrigger>
          <TooltipContent>Invoice {despatch.invoiceNo} total, with tax</TooltipContent>
        </Tooltip>
      )}
    </li>
  );
}

function InvoiceRow({ invoice }: { readonly invoice: InvoiceSummary }) {
  const credit = invoice.type === "credit_note";
  return (
    <li className="flex items-center gap-4 py-2.5 text-sm compact:py-1">
      <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
        <ReceiptTextIcon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <InvoiceLink invoiceNo={invoice.invoiceNo} />
          {credit && <span className="text-muted-foreground text-xs">Credit note</span>}
        </div>
        <div className="text-muted-foreground mt-0.5 text-xs">
          {formatDate(invoice.invoiceDate)}
        </div>
      </div>
      <StatusBadge tone={invoiceTone[invoice.status]}>{invoiceLabel[invoice.status]}</StatusBadge>
      <span className="w-24 text-right font-medium tabular">
        {formatMoneyIn(
          credit && invoice.total !== null ? -invoice.total : invoice.total,
          invoice.currencyCode,
        )}
      </span>
    </li>
  );
}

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
