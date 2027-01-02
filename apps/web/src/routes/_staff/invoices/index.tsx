import { useAtomValue } from "@effect/atom-react";
import type { InvoiceRegisterSummary, InvoiceSummary, IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  BookCheckIcon,
  CircleAlertIcon,
  FileMinusIcon,
  FilePlusIcon,
  PrinterIcon,
  ReceiptTextIcon,
  SendIcon,
  TrendingUpIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyMessage, Page, PageHeader, Panel, StatCard } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { StackedColumnChart } from "@/components/charts/charts";
import { Sparkline } from "@/components/charts/sparkline";
import {
  DataTable,
  DataTableSkeleton,
  DataTableToolbar,
  useRowsAtATime,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { ListHead } from "@/components/data-table/frozen";
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { DateInput } from "@/components/date-input";
import { useMayEmail } from "@/components/email/email-access";
import { SetupGaps } from "@/components/finance/setup-gaps";
import { BilledNotShippedPanel } from "@/components/invoices/billed-not-shipped";

import { InvoiceBatchBar } from "@/components/invoices/invoice-batch";

import { computeInvoiceStats, type InvoiceStats } from "@/components/invoices/invoice-stats";
import { asDataTable, useInvoiceTable } from "@/components/invoices/invoice-table";

import { OrderLink, PartLink } from "@/components/links";
import { PeriodFilter } from "@/components/period-filter";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { useCompactView } from "@/lib/compact-view";
import { describeCause } from "@/lib/errors";
import {
  formatDate,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatMonthYear,
  formatPercent,
  IN_CAD_NOTE,
  monthKey,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { day, onlyParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { queryIf } from "@/rpc/allowed";
import {
  datedInvoicesQuery,
  invoiceRegisterAtom,
  invoiceSummaryAtom,
  partInvoicesQuery,
} from "@/rpc/invoices";
import { orderInvoicesQuery } from "@/rpc/orders";
import { partDetailAtom } from "@/rpc/stock";

const CreditOnAccountDialog = openedLater(() =>
  import("@/components/invoices/credit-on-account-dialog").then((m) => m.CreditOnAccountDialog),
);
const InvoiceSheet = openedLater(() =>
  import("@/components/invoices/invoice-sheet").then((m) => m.InvoiceSheet),
);
const ManualInvoiceDialog = openedLater(() =>
  import("@/components/invoices/manual-invoice-dialog").then((m) => m.ManualInvoiceDialog),
);

/**
 * The invoice register (invoice enquiry, invoices awaiting issue and invoices not yet
 * posted): headline figures, invoiced value by month, and the list with
 * the issue → QuickBooks posting hand-off. `?invoice=` opens one document in a side sheet.
 */

const views = ["all", "issue", "unsent", "post", "posted", "corrected"] as const;
type View = (typeof views)[number];

const inView: Record<View, (invoice: InvoiceSummary) => boolean> = {
  all: () => true,
  issue: (r) => r.status === "pending",
  // Issued, and nobody has marked it sent to the customer.
  unsent: (r) => r.notSent,
  post: (r) => r.status === "issued",
  posted: (r) => r.status === "posted",
  // Accounting was given these before they were amended or voided.
  corrected: (r) => r.changedSinceExport,
};

interface InvoicesSearch {
  readonly view?: View;
  readonly invoice?: number;
  /** Only this sales order's invoices and credit notes, whenever they were raised. */
  readonly order?: number;
  /** Only invoices and credit notes with a line for this part (its id), whenever raised. */
  readonly part?: number;
  /** Every invoice dated from/to these days, however long ago, in place of the last 12 months. */
  readonly from?: string;
  readonly to?: string;
}

const isDate = (v: unknown): v is string => day(v) !== undefined;

export const Route = createFileRoute("/_staff/invoices/")({
  validateSearch: onlyParams((search: Record<string, unknown>): InvoicesSearch => {
    const invoice = Number(search.invoice);
    const order = Number(search.order);
    const part = Number(search.part);
    return {
      ...(Number.isInteger(order) && order > 0 ? { order } : {}),
      // One or the other: an order's invoices win.
      ...(!(Number.isInteger(order) && order > 0) && Number.isInteger(part) && part > 0
        ? { part }
        : {}),
      ...(views.includes(search.view as View) && search.view !== "all"
        ? { view: search.view as View }
        : {}),
      ...(isDate(search.from) ? { from: search.from } : {}),
      ...(isDate(search.to) ? { to: search.to } : {}),
      ...(Number.isInteger(invoice) && invoice > 0 ? { invoice } : {}),
    };
  }),
  component: InvoicesPage,
});

function InvoicesPage() {
  const { invoice } = Route.useSearch();
  const navigate = Route.useNavigate();
  const openInvoice = (invoiceNo: number | undefined) =>
    navigate({
      search: ({ invoice: _open, ...rest }) =>
        invoiceNo === undefined ? rest : { ...rest, invoice: invoiceNo },
      // Opening one from the list is a step Back undoes; another one, or closing it, is not.
      replace: invoice !== undefined,
    });
  const [creating, setCreating] = useState<"invoice" | "credit" | null>(null);
  const { can, canCall } = useAccess();
  const canCreate = canCall("createManualInvoice");
  const canCredit = canCall("createCreditOnAccount");

  return (
    <Page>
      <PageHeader
        title="Invoices"
        description="Invoices and credit notes, and what accounting still has to issue or post to QuickBooks."
        actions={
          <div className="flex flex-wrap gap-2">
            {can("prices.view") && (
              <Button variant="outline" asChild>
                <Link to="/invoices/print">
                  <PrinterIcon />
                  Print a range
                </Link>
              </Button>
            )}
            {canCredit && (
              <Button variant="outline" onClick={() => setCreating("credit")}>
                <FileMinusIcon />
                New credit on account
              </Button>
            )}
            {canCreate && (
              <Button onClick={() => setCreating("invoice")}>
                <FilePlusIcon />
                New manual invoice
              </Button>
            )}
          </div>
        }
      />
      <ClientOnly fallback={<RegisterLoading />}>
        {canCreate && (
          <ManualInvoiceDialog
            open={creating === "invoice"}
            onOpenChange={(open) => setCreating(open ? "invoice" : null)}
            onCreated={(no) => {
              setCreating(null);
              openInvoice(no);
            }}
          />
        )}
        {canCredit && (
          <CreditOnAccountDialog
            open={creating === "credit"}
            onOpenChange={(open) => setCreating(open ? "credit" : null)}
            onCreated={(no) => {
              setCreating(null);
              openInvoice(no);
            }}
          />
        )}
        <Register />
        <InvoiceSheet
          invoiceNo={invoice}
          onOpenInvoice={openInvoice}
          onClose={() => openInvoice(undefined)}
        />
      </ClientOnly>
    </Page>
  );
}

/**
 * The figures and the list load side by side: the tiles and charts come from a small
 * summary, so they show without waiting for every row of the register.
 */
function Register() {
  const today = useToday();
  return (
    <>
      <SetupGaps show={["gst", "howToPay", "incomeAccounts", "calendar"]} />
      <PageFigures page="/invoices">
        <RegisterFigures today={today} />
      </PageFigures>
      <BilledNotShippedPanel />
      <RegisterRows today={today} />
    </>
  );
}

function RegisterFigures({ today }: { readonly today: string }) {
  const result = useAtomValue(invoiceSummaryAtom(today));
  return AsyncResult.builder(result)
    .onInitial(() => <FiguresLoading />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the invoice figures"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((summary) => <FiguresView summary={summary} today={today} />)
    .render();
}

function FiguresView({
  summary,
  today,
}: {
  readonly summary: InvoiceRegisterSummary;
  readonly today: string;
}) {
  const prices = useAccess().can("prices.view");
  const stats = useMemo(() => computeInvoiceStats(summary), [summary]);
  return (
    <>
      <StatTiles stats={stats} today={today} prices={prices} />
      {/* Every figure here is a selling value: staff without prices.view get none. */}
      {prices && (
        <div className="grid gap-6 lg:grid-cols-3">
          <MonthlyChart stats={stats} className="lg:col-span-2" />
          <MonthBreakdown byType={summary.thisMonthByType} today={today} />
        </div>
      )}
    </>
  );
}

function RegisterRows({ today }: { readonly today: string }) {
  const { order, part } = Route.useSearch();
  if (order !== undefined) return <OrderRows orderNo={order} />;
  if (part !== undefined) return <PartRows partId={part} />;
  return <AllRows today={today} />;
}

/** The invoices and credit notes with a line for one part, from "Invoices" on the part. */
function PartRows({ partId }: { readonly partId: number }) {
  const result = useAtomValue(partInvoicesQuery(partId));
  return AsyncResult.builder(result)
    .onInitial(() => <TableLoading />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load invoices"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((rows, r) => <RegisterTable rows={rows} refreshing={r.waiting} />)
    .render();
}

/** The part's number, linked to its page; "this part" until it loads or without stock.view. */
function PartName({ partId }: { readonly partId: number }) {
  const allowed = useAccess().canCall("getPart");
  const part = AsyncResult.getOrElse(
    useAtomValue(queryIf(allowed, () => partDetailAtom(partId))),
    () => null,
  );
  if (part === null) return <>this part</>;
  return (
    <PartLink partId={partId}>
      {part.partNo}
      {part.description && <span className="font-sans"> {part.description}</span>}
    </PartLink>
  );
}

/** One sales order's invoices and credit notes, from "All invoices" on the order. */
function OrderRows({ orderNo }: { readonly orderNo: number }) {
  const result = useAtomValue(orderInvoicesQuery(orderNo));
  return AsyncResult.builder(result)
    .onInitial(() => <TableLoading />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load invoices"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((rows, r) => <RegisterTable rows={rows} refreshing={r.waiting} />)
    .render();
}

/** The last 12 months and what is still open, or everything between two dates. */
function AllRows({ today }: { readonly today: string }) {
  const { from, to } = Route.useSearch();
  const dated = from !== undefined || to !== undefined;
  const result: AsyncResult.AsyncResult<ReadonlyArray<InvoiceSummary>, unknown> = useAtomValue(
    dated
      ? datedInvoicesQuery({
          ...(from === undefined ? {} : { from: from as IsoDate }),
          ...(to === undefined ? {} : { to: to as IsoDate }),
        })
      : invoiceRegisterAtom(today),
  );
  // The rows on screen stay while other dates load, so the date boxes keep the keyboard.
  const shown = useRef<ReadonlyArray<InvoiceSummary> | null>(null);
  if (AsyncResult.isSuccess(result)) shown.current = result.value;
  return AsyncResult.builder(result)
    .onInitial(() =>
      shown.current === null ? <TableLoading /> : <RegisterTable rows={shown.current} refreshing />,
    )
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load invoices"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((rows, r) => <RegisterTable rows={rows} refreshing={r.waiting} />)
    .render();
}

/* -------------------------------------------------------------------------------------------- */
/* Headline tiles                                                                               */
/* -------------------------------------------------------------------------------------------- */

const ageLabel = (days: number | null) =>
  days === null ? "" : days <= 0 ? "oldest today" : `oldest ${days} ${days === 1 ? "day" : "days"}`;

function StatTiles({
  stats,
  today,
  prices,
}: {
  readonly stats: InvoiceStats;
  readonly today: string;
  /** Without, only the counts show. */
  readonly prices: boolean;
}) {
  const month = formatMonthYear(monthKey(today)).split(" ")[0];
  const change = stats.monthToDateChange;
  if (!prices) {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard
          label="To issue"
          icon={SendIcon}
          value={formatInteger(stats.toIssue.count)}
          footer={stats.toIssue.count > 0 && ageLabel(stats.toIssue.oldestDays)}
        />
        <StatCard
          label="Awaiting QuickBooks posting"
          icon={BookCheckIcon}
          value={formatInteger(stats.awaitingPosting.count)}
          footer={stats.awaitingPosting.count > 0 && ageLabel(stats.awaitingPosting.oldestDays)}
        />
      </div>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label={`Net invoiced · ${month}`}
        icon={TrendingUpIcon}
        value={formatMoneyCompact(stats.thisMonth.net)}
        delta={
          change === null
            ? undefined
            : {
                value: formatPercent(Math.abs(change)),
                trend: Math.abs(change) < 0.005 ? "flat" : change > 0 ? "up" : "down",
              }
        }
        deltaLabel={
          change === null ? "No sales in the same days last month" : "vs same days last month"
        }
        chart={
          <Sparkline
            values={stats.months.map((m) => m.net)}
            ariaLabel="Net invoiced, last 12 months"
          />
        }
      />
      <StatCard
        label="To issue"
        icon={SendIcon}
        value={formatInteger(stats.toIssue.count)}
        footer={
          <span className="tabular">
            {formatMoney(stats.toIssue.total)}
            {stats.toIssue.count > 0 && ` · ${ageLabel(stats.toIssue.oldestDays)}`}
          </span>
        }
      />
      <StatCard
        label="Awaiting QuickBooks posting"
        icon={BookCheckIcon}
        value={formatInteger(stats.awaitingPosting.count)}
        footer={
          <span className="tabular">
            {formatMoney(stats.awaitingPosting.total)}
            {stats.awaitingPosting.count > 0 && ` · ${ageLabel(stats.awaitingPosting.oldestDays)}`}
          </span>
        }
      />
      <StatCard
        label={`Credit notes · ${month}`}
        icon={FileMinusIcon}
        value={formatMoneyCompact(stats.creditsThisMonth.goods)}
        footer={
          <span className="tabular">
            {stats.creditsThisMonth.count === 0
              ? "None raised this month"
              : `${formatInteger(stats.creditsThisMonth.count)} ${stats.creditsThisMonth.count === 1 ? "credit note" : "credit notes"}`}
            {stats.thisMonth.invoiced > 0 &&
              stats.creditsThisMonth.goods > 0 &&
              ` · ${formatPercent(stats.creditsThisMonth.goods / stats.thisMonth.invoiced)} of sales`}
          </span>
        }
      />
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Chart                                                                                        */
/* -------------------------------------------------------------------------------------------- */

const chartSeries = ["Invoiced", "Credited"] as const;

function MonthlyChart({
  stats,
  className,
}: {
  readonly stats: InvoiceStats;
  readonly className: string;
}) {
  const { compact } = useCompactView();
  const data = useMemo(
    () =>
      stats.months.flatMap((m) => [
        { label: m.label, series: "Invoiced", value: m.invoiced },
        { label: m.label, series: "Credited", value: -m.credited },
      ]),
    [stats.months],
  );
  return (
    <Panel
      className={className}
      title="Invoiced by month"
      description={`Goods before tax, last 12 months · ${formatMoney(stats.yearNet)} net · ${IN_CAD_NOTE}`}
      action={<Legend />}
    >
      <StackedColumnChart
        data={data}
        series={chartSeries}
        format={formatMoneyCompact}
        height={compact ? 150 : 248}
        ariaLabel="Goods invoiced and credited by month over the last 12 months"
      />
    </Panel>
  );
}

function Legend() {
  return (
    <div className="text-muted-foreground flex items-center gap-4 text-xs">
      {chartSeries.map((name, i) => (
        <span key={name} className="inline-flex items-center gap-1.5">
          <span
            className="size-2 rounded-[3px]"
            style={{ background: `var(--chart-${i + 1})` }}
            aria-hidden
          />
          {name === "Credited" ? "Credit notes" : "Invoices"}
        </span>
      ))}
    </div>
  );
}

/** This month by document type: what the net figure is made of. */
function MonthBreakdown({
  byType,
  today,
}: {
  readonly byType: InvoiceRegisterSummary["thisMonthByType"];
  readonly today: string;
}) {
  const current = monthKey(today);
  const parts = useMemo(() => {
    const of = (type: InvoiceSummary["type"]) => {
      const row = byType.find((t) => t.type === type);
      return { count: row?.count ?? 0, goods: row?.goods ?? 0, tax: row?.tax ?? 0 };
    };
    const invoice = of("invoice");
    const manual = of("manual_invoice");
    const credit = of("credit_note");
    return {
      invoice: { count: invoice.count, goods: invoice.goods },
      manual_invoice: { count: manual.count, goods: manual.goods },
      credit_note: { count: credit.count, goods: credit.goods },
      tax: invoice.tax + manual.tax - credit.tax,
    };
  }, [byType]);
  const net = parts.invoice.goods + parts.manual_invoice.goods - parts.credit_note.goods;
  const max = Math.max(parts.invoice.goods, parts.manual_invoice.goods, parts.credit_note.goods, 1);
  const items = [
    {
      key: "invoice",
      label: "Shipment invoices",
      ...parts.invoice,
      sign: 1,
      color: "var(--chart-1)",
    },
    {
      key: "manual",
      label: "Manual invoices",
      ...parts.manual_invoice,
      sign: 1,
      color: "var(--chart-1)",
    },
    {
      key: "credit",
      label: "Credit notes",
      ...parts.credit_note,
      sign: -1,
      color: "var(--chart-2)",
    },
  ];

  return (
    <Panel
      title={`${formatMonthYear(current)} so far`}
      description={`By document type, goods before tax · ${IN_CAD_NOTE}`}
    >
      <div className="space-y-4">
        {items.map((item) => (
          <div key={item.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>
                {item.label}
                <span className="text-muted-foreground ml-1.5 text-xs tabular">
                  {formatInteger(item.count)}
                </span>
              </span>
              <span className={item.sign < 0 ? "text-muted-foreground tabular" : "tabular"}>
                {item.sign < 0 && item.goods > 0 ? "−" : ""}
                {formatMoney(item.goods)}
              </span>
            </div>
            <div className="bg-muted mt-1.5 h-1.5 overflow-hidden rounded-full compact:mt-0.5">
              <div
                className="h-full rounded-full"
                style={{ width: `${(item.goods / max) * 100}%`, background: item.color }}
              />
            </div>
          </div>
        ))}
        <dl className="space-y-1.5 border-t pt-3 text-sm compact:space-y-0 compact:pt-1.5">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Net goods</dt>
            <dd className="font-medium tabular">{formatMoney(net)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Tax</dt>
            <dd className="tabular">{formatMoney(parts.tax)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Gross</dt>
            <dd className="tabular">{formatMoney(net + parts.tax)}</dd>
          </div>
        </dl>
      </div>
    </Panel>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Register table                                                                               */
/* -------------------------------------------------------------------------------------------- */

const viewLabels: Record<View, string> = {
  all: "All",
  issue: "To issue",
  unsent: "Not sent",
  post: "Awaiting posting",
  posted: "Posted",
  corrected: "Corrected since export",
};

function RegisterTable({
  rows,
  refreshing,
}: {
  readonly rows: ReadonlyArray<InvoiceSummary>;
  readonly refreshing: boolean;
}) {
  const search = Route.useSearch();
  const { view = "all", order, part, from, to } = search;
  const dated = from !== undefined || to !== undefined;
  const showAll = (
    <Link
      to="/invoices"
      search={view === "all" ? {} : { view }}
      className="text-primary underline-offset-4 hover:underline"
    >
      Show all invoices
    </Link>
  );
  const navigate = Route.useNavigate();
  const counts = useMemo(() => {
    const c: Record<View, number> = {
      all: 0,
      issue: 0,
      unsent: 0,
      post: 0,
      posted: 0,
      corrected: 0,
    };
    for (const r of rows) for (const v of views) if (inView[v](r)) c[v] += 1;
    return c;
  }, [rows]);
  const visible = useMemo(() => (view === "all" ? rows : rows.filter(inView[view])), [rows, view]);
  const { can, canCall } = useAccess();
  const mayEmail = useMayEmail("invoice");
  const table = useInvoiceTable(visible, {
    prices: can("prices.view"),
    selectable: canCall("issueInvoices") || canCall("markInvoicesPosted") || mayEmail,
    sendable: mayEmail || canCall("markInvoicesSent"),
  });
  const shared = asDataTable(table);
  const atATime = useRowsAtATime();

  // A batch belongs to the view it was picked in.
  useEffect(() => {
    table.resetRowSelection();
    table.setPageSize(atATime);
  }, [view]);

  // Invoices to issue show what the issue run needs (Print Invoices): despatch, where each
  // one is emailed, items, goods apart from charges; sorted by customer or despatch number.
  const issuing = view === "issue";
  const [issueSort, setIssueSort] = useState<"customer" | "despatchNo">("customer");
  useEffect(() => {
    for (const id of ["customerEmail", "itemCount", "goodsOnly", "chargesTotal"]) {
      table.getColumn(id)?.toggleVisibility(issuing);
    }
    table.setSorting(issuing ? [{ id: issueSort, desc: false }] : []);
  }, [issuing, issueSort]);

  const selected = table.getSelectedRowModel().rows.map((r) => r.original);
  const filtering =
    table.state.columnFilters.length > 0 || Boolean(table.state.globalFilter as string | undefined);

  return (
    <Panel contentClassName="space-y-4">
      <ListHead className="space-y-3 compact:space-y-1.5">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 compact:flex compact:flex-wrap compact:items-baseline compact:gap-x-2">
            <h2 className="text-sm font-semibold tracking-[-0.01em]">
              {order !== undefined ? `Order ${order}` : part !== undefined ? "By part" : "Register"}
            </h2>
            <p className="text-muted-foreground mt-0.5 text-xs compact:mt-0">
              {order !== undefined ? (
                <>
                  Every invoice and credit note raised for{" "}
                  <OrderLink orderNo={order}>order {order}</OrderLink> · {showAll}
                </>
              ) : part !== undefined ? (
                <>
                  Every invoice and credit note with a line for <PartName partId={part} /> ·{" "}
                  {showAll}
                </>
              ) : dated ? (
                <>
                  Dated {from !== undefined && `from ${formatDate(from)} `}
                  {to !== undefined && `to ${formatDate(to)} `}·{" "}
                  <Link
                    to="/invoices"
                    search={view === "all" ? {} : { view }}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    Show the last 12 months
                  </Link>
                </>
              ) : (
                "Last 12 months, plus anything older still waiting on accounting. Pick dates to go further back."
              )}
            </p>
          </div>
          <div className="max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
            <Tabs
              value={view}
              onValueChange={(v) =>
                navigate({
                  search: ({ view: _view, ...rest }) =>
                    v === "all" ? rest : { ...rest, view: v as View },
                  replace: true,
                })
              }
            >
              <TabsList className="h-8">
                {views.map((v) => (
                  <TabsTrigger key={v} value={v} className="px-2.5 text-[13px]">
                    {viewLabels[v]}
                    <span className="text-muted-foreground font-mono text-[11px] tabular">
                      {formatInteger(counts[v])}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </div>
        <DataTableToolbar table={shared} searchPlaceholder="Search number, customer, PO…">
          {order === undefined && part === undefined && (
            <div className="flex items-center gap-1.5">
              {(
                [
                  ["from", "Dated from", from],
                  ["to", "to", to],
                ] as const
              ).map(([key, text, value]) => (
                <div
                  key={key}
                  className="text-muted-foreground flex items-center gap-1.5 text-xs whitespace-nowrap"
                >
                  <span aria-hidden>{text}</span>
                  <DateInput
                    aria-label={key === "from" ? "Dated from" : "Dated to"}
                    className="h-8 w-36"
                    value={value}
                    wait={500}
                    onChange={(date) =>
                      navigate({
                        search: ({ [key]: _date, ...rest }) =>
                          date === undefined ? rest : { ...rest, [key]: date },
                        replace: true,
                      })
                    }
                  />
                </div>
              ))}
              <PeriodFilter
                compact
                label="Dated in"
                from={from}
                to={to}
                onChange={(days) =>
                  navigate({ search: (prev) => ({ ...prev, ...days }), replace: true })
                }
                onClear={() =>
                  navigate({
                    search: ({ from: _from, to: _to, ...rest }) => rest,
                    replace: true,
                  })
                }
              />
            </div>
          )}
          {issuing && (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={issueSort}
              onValueChange={(v) => v && setIssueSort(v as "customer" | "despatchNo")}
              aria-label="Sort invoices to issue by"
            >
              <ToggleGroupItem value="customer" className="px-2.5 text-xs">
                By customer
              </ToggleGroupItem>
              <ToggleGroupItem value="despatchNo" className="px-2.5 text-xs">
                By BOL no.
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {refreshing && <Skeleton className="h-2 w-10 rounded-full" />}
          <ExportCsvButton
            table={shared}
            columns={async () =>
              (await import("@/components/exports/list-columns")).invoiceCsvColumns
            }
            filename="invoices"
          />
        </DataTableToolbar>
      </ListHead>
      <DataTable
        table={shared}
        getRowLink={(row) => ({
          to: "/invoices",
          search: { ...search, invoice: row.invoiceNo },
          replace: search.invoice !== undefined,
        })}
        emptyState={
          <EmptyMessage
            icon={ReceiptTextIcon}
            title={
              rows.length === 0 && dated
                ? "No invoices in these dates"
                : rows.length === 0
                  ? "No invoices yet"
                  : filtering
                    ? "No invoices match"
                    : view === "issue"
                      ? "Nothing waiting to issue"
                      : view === "unsent"
                        ? "Everything issued is marked sent"
                        : view === "post"
                          ? "Nothing waiting for QuickBooks"
                          : view === "corrected"
                            ? "Nothing to correct in QuickBooks"
                            : "No invoices match"
            }
            description={
              rows.length === 0 && dated
                ? "Pick other dates, or clear them for the last 12 months."
                : rows.length === 0
                  ? "Invoices appear here when goods are shipped or a manual invoice is raised."
                  : filtering
                    ? "Try a different search or clear the filters."
                    : view === "issue" || view === "post"
                      ? "Accounting is all caught up."
                      : view === "unsent"
                        ? "An issued invoice or credit note shows here until it is emailed from RL One or marked sent."
                        : view === "corrected"
                          ? "An invoice or credit note shows here when it is amended or voided after accounting was given it."
                          : "Nothing in this view yet."
            }
          />
        }
      />
      <DataTableScrollRows table={shared} noun="invoices" />
      <InvoiceBatchBar selected={selected} onDone={() => table.resetRowSelection()} />
    </Panel>
  );
}

function RegisterLoading() {
  return (
    <>
      <PageFigures page="/invoices">
        <FiguresLoading />
      </PageFigures>
      <TableLoading />
    </>
  );
}

function FiguresLoading() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-card shadow-card space-y-3 rounded-xl p-5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-[330px] rounded-xl lg:col-span-2" />
        <Skeleton className="h-[330px] rounded-xl" />
      </div>
    </>
  );
}

function TableLoading() {
  return (
    <Panel>
      <DataTableSkeleton columns={8} />
    </Panel>
  );
}
